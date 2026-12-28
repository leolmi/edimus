// End-to-end check of the MIDI tools against a running edimus: `node test-midi.mjs [--instance id]`.
// Composes a short drum part, a bass line, piano chords, a trumpet melody and trombone and sax lines in words, reads them back and plays them.
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
// output in the temp folder: samples/ is not in the repository
const samples = join(tmpdir(), 'edimus-test').replaceAll('\\', '/');
mkdirSync(samples, { recursive: true });
const client = new Client({ name: 'edimus-test-midi', version: '0.1.0' });
await client.connect(new StdioClientTransport({ command: process.execPath, args: [join(here, 'server.mjs')], stderr: 'inherit' }));

let failures = 0;
const callTool = async (name, args = {}, expectError = false) => {
  const result = await client.callTool({ name, arguments: args });
  const text = result.content.filter((c) => c.type === 'text').map((c) => c.text).join('\n');
  const bad = !!result.isError !== expectError;
  if (bad) failures++;
  console.log(`\n### ${name}${result.isError ? ' (ERROR)' : ''}${bad ? ' <-- UNEXPECTED' : ''}\n${text.length > 2000 ? text.slice(0, 2000) + ' â€¦' : text}`);
  try {
    return JSON.parse(text);
  } catch {
    return text;
  }
};
const check = (label, ok) => {
  if (!ok) failures++;
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${label}`);
};

let instances;
const wanted = process.argv.includes('--instance') ? process.argv[process.argv.indexOf('--instance') + 1] : undefined;
for (let i = 0; i < 20; i++) {
  instances = JSON.parse((await client.callTool({ name: 'list_instances', arguments: {} })).content[0].text);
  if (wanted ? instances.instances.some((x) => x.id === wanted) : instances.instances.length) break;
  await new Promise((r) => setTimeout(r, 1000));
}
console.log('instances:', JSON.stringify(instances));
if (process.argv.includes('--instance')) await callTool('select_instance', { instance: process.argv[process.argv.indexOf('--instance') + 1] });

await callTool('new_montage', { discard: true });
const instruments = await callTool('list_instruments');
const track = await callTool('add_midi_track', {});
const trackId = track.trackId ?? track.track?.id ?? track.id;
check('add_midi_track returns the track id', typeof trackId === 'string');

const clip = await callTool('set_midi_clip', { trackId, bpm: 100, bars: 4 });
const clipId = clip.clipId ?? clip.clip?.id ?? clip.id;
check('set_midi_clip returns the clip id', typeof clipId === 'string');

// basic rock beat, repeated over 4 bars
const beat = await callTool('set_pattern', {
  clipId,
  pattern: ['kick:  x... .... x.x. ....', 'snare: .... x... .... x..g', 'hh:    x.x. x.x. x.x. x.xO'].join('\n'),
  repeat: 4,
});
check('set_pattern returns the grid read back', JSON.stringify(beat).includes('kick'));

// crash on the first downbeat, fill in the last bar by events
await callTool('set_pattern', { clipId, events: [{ bar: 1, beat: 1, note: 'crash', vel: 120 }], mode: 'merge' });
await callTool('set_pattern', {
  clipId,
  events: [3, 3.25, 3.5, 3.75, 4, 4.25, 4.5].map((b, i) => ({ bar: 4, beat: b, note: i < 4 ? 'snare' : 'tomhi', vel: 70 + i * 8 })),
  fromBar: 4,
  toBar: 4,
});
const grid = await callTool('get_pattern', { clipId });
check('crash in bar 1', String(grid.grid ?? grid).includes('crash'));
await callTool('get_pattern', { clipId, fromBar: 4, format: 'events' });

// swing and triplets
await callTool('set_midi_clip', { clipId, swing: 0.5, humanize: 0.3 });
await callTool('get_pattern', { clipId, fromBar: 1, toBar: 1, resolution: 12 });

// grow by repeat past the end, then shrink
await callTool('set_pattern', { clipId, pattern: 'kick: x... x... x... x...', fromBar: 5, repeat: 2 });
let state = await callTool('get_state');
const midiTrack = state.tracks?.find((t) => t.id === trackId);
check('clip grew to 6 bars', JSON.stringify(midiTrack ?? {}).includes('"bars":6'));
await callTool('set_midi_clip', { clipId, bars: 4 });

// 6/8: the beat is an eighth, bpm counts eighths, two steps per beat at resolution 16
const six = await callTool('set_midi_clip', { trackId, bpm: 180, beatsPerBar: 6, beatUnit: 8, bars: 2 });
const sixId = six.clipId ?? six.clip?.id ?? six.id;
check('6/8 clip: 2 bars of 6 eighths at 180 last 4 s', Math.abs((six.length ?? six.clip?.length ?? 0) - 4) < 1e-3);
const sixGrid = await callTool('set_pattern', { clipId: sixId, pattern: ['kick:  x. .. .. x. .. ..', 'snare: .. .. .. .. .. ..', 'hh:    x. x. x. x. x. x.'].join('\n'), repeat: 2 });
check('6/8 grid read back as 6/8', String(sixGrid).includes('6/8'));
await callTool('get_pattern', { clipId: sixId, resolution: 12 }, true);
await callTool('set_midi_clip', { clipId: sixId, beatUnit: 5 }, true);

// errors
await callTool('set_pattern', { clipId, pattern: 'cowbellz: x...' }, true);
await callTool('set_midi_clip', { clipId: 'nope', bars: 2 }, true);

// cut on a bar line and undo
await callTool('split', { time: 2 * (60 / 100) * 4 + 0.3, clipIds: [clipId] });
await callTool('undo');

// copies one after the other, right after the original (4 bars at 100 = 9.6 s)
const before = (await callTool('get_state')).tracks.find((t) => t.id === trackId).clips.find((c) => c.id === clipId);
const dup = await callTool('duplicate_clips', { clipIds: [clipId], count: 2 });
const starts = (dup.clips ?? []).map((c) => c.start);
check('duplicate_clips: two copies after the original', starts.length === 2 && Math.abs(starts[0] - before.end) < 1e-3 && Math.abs(starts[1] - before.end - 9.6) < 1e-3);
await callTool('undo');
await callTool('duplicate_clips', { clipIds: ['nope'] }, true);

// MIDI file: export the track, import it again and compare the notes
await callTool('export_midi', { path: `${samples}/mcp-midi-test.mid`, trackIds: [trackId], overwrite: true });
await callTool('export_midi', { path: `${samples}/mcp-midi-test.mid`, trackIds: [trackId] }, true);
const notesOf = (s, id) => s.tracks.find((t) => t.id === id).clips.map((c) => [c.start, c.bpm, c.beatsPerBar, c.beatUnit, c.bars, c.notes]);
const exported = notesOf(await callTool('get_state'), trackId);
const imported = await callTool('import_midi', { path: `${samples}/mcp-midi-test.mid` });
const importedId = imported.tracks?.[0]?.id;
check('import_midi: one clip for each clip exported', imported.clipIds?.length === exported.length);
check('import_midi: same tempo, meter, bars and notes', JSON.stringify(notesOf(await callTool('get_state'), importedId)) === JSON.stringify(exported));
await callTool('undo');
await callTool('import_midi', { path: `${samples}/nope.mid` }, true);

// bass: a line under the drums, rows of notes with = holding them
const bass = await callTool('add_midi_track', { instrument: 'bass' });
const bassTrackId = bass.trackId ?? bass.track?.id ?? bass.id;
check('add_midi_track: a bass track', JSON.stringify(bass).includes('bass'));
const bassClip = await callTool('set_midi_clip', { trackId: bassTrackId, start: 0, bpm: 100, bars: 2 });
const bassId = bassClip.clipId ?? bassClip.clip?.id ?? bassClip.id;
const line = await callTool('set_pattern', {
  clipId: bassId,
  pattern: ['A1: .... .... .... ..x.', 'G1: .... .... x=.. ....', 'E1: x=== ..x= .... ....'].join('\n'),
  repeat: 2,
});
check('bass grid read back with holds', String(line).includes('E1:') && String(line).includes('x==='));
const bassEvents = await callTool('get_pattern', { clipId: bassId, fromBar: 1, toBar: 1, format: 'events' });
const first = bassEvents.events?.[0];
check('bass events: E1 = 28 held a beat', first?.name === 'E1' && first?.note === 28 && first?.len === 1);
await callTool('set_pattern', { clipId: bassId, events: [{ bar: 2, beat: 1, note: 'F#1', len: 2 }], fromBar: 2, toBar: 2 });
const bar2 = await callTool('get_pattern', { clipId: bassId, fromBar: 2, toBar: 2 });
check('bass replace: bar 2 holds only F#1', String(bar2).includes('F#1:') && !String(bar2).includes('E1:'));
// another bass on the same track: the notes stay
// only the default bass ships with the app: another one only when installed
const otherBass = instruments?.bass?.find((k) => k.kit !== 'meatbass')?.kit;
if (otherBass) {
  const upright = await callTool('set_track', { trackId: bassTrackId, kit: otherBass });
  check('set_track: another bass kit', JSON.stringify(upright).includes(otherBass));
  await callTool('set_track', { trackId: bassTrackId, kit: 'meatbass' });
} else console.log('skipped set_track with another bass kit: none installed');
await callTool('set_track', { trackId: bassTrackId, kit: 'virtuosity' }, true);
// drums and bass through a .mid: back on a drum track and a bass track
await callTool('export_midi', { path: `${samples}/mcp-midi-bass.mid`, trackIds: [trackId, bassTrackId], overwrite: true });
const bassExported = notesOf(await callTool('get_state'), bassTrackId);
const both = await callTool('import_midi', { path: `${samples}/mcp-midi-bass.mid` });
check('import_midi: a drum track and a bass track', both.tracks?.length === 2 && JSON.stringify(both.tracks[1]).includes('bass'));
check('import_midi: same bass notes', JSON.stringify(notesOf(await callTool('get_state'), both.tracks?.[1]?.id)) === JSON.stringify(bassExported));
await callTool('undo');
await callTool('set_pattern', { clipId: bassId, pattern: 'E1: =... .... .... ....' }, true);
await callTool('set_pattern', { clipId: bassId, pattern: 'C9: x...' }, true);
await callTool('undo');

// piano: chords, rows struck together; a note held while others start; the same note again ends the one before
const piano = await callTool('add_midi_track', { instrument: 'piano' });
const pianoTrackId = piano.trackId ?? piano.track?.id ?? piano.id;
check('add_midi_track: a piano track', JSON.stringify(piano).includes('steinway'));
const pianoClip = await callTool('set_midi_clip', { trackId: pianoTrackId, start: 0, bpm: 100, bars: 2 });
const pianoId = pianoClip.clipId ?? pianoClip.clip?.id ?? pianoClip.id;
const chordRows = ['C5: .... .... x=== ==== | .... .... .... ....', 'A3: x=== ==== ==== ==== | .... .... .... ....', 'F3: x=== ==== .... .... | x=== ==== ==== ====', 'D3: x=== ==== .... .... | .... .... .... ....'];
const chords = await callTool('set_pattern', { clipId: pianoId, pattern: chordRows.join('\n') });
check('piano grid read back with the chord', chordRows.every((row) => String(chords).replace(/ +/g, ' ').includes(row)));
const low = [{ bar: 2, beat: 1, note: 'A0', len: 4 }, { bar: 2, beat: 1, note: 'C8', len: 1 }, { bar: 2, beat: 3, note: 'F3', len: 2 }];
const struck = await callTool('set_pattern', { clipId: pianoId, events: low, mode: 'merge' });
check('piano: the same note struck again while held', String(struck).replace(/ +/g, ' ').includes('F3: x=== ==== x=== ====') && !String(struck).includes('not on the grid'));
await callTool('set_pattern', { clipId: pianoId, events: [{ bar: 1, beat: 1, note: 'G#0' }] }, true);
// the pedal: its own row, alone or with the notes
const squeezed = (grid) => String(grid).replace(/ +/g, ' ');
const pedalRow = 'pedal: x=== ==== x=== ==.. | x=== ==== ==== ====';
const pedalled = await callTool('set_pattern', { clipId: pianoId, pattern: pedalRow });
check('pedal: the row read back, the notes stay', squeezed(pedalled).includes(pedalRow) && squeezed(pedalled).includes('F3: x=== ==== .... .... | x=== ==== x=== ===='));
const presses = async (id) => (await callTool('get_pattern', { clipId: id, format: 'events' })).pedal;
const expected = [{ bar: 1, beat: 1, len: 2 }, { bar: 1, beat: 3, len: 1.5 }, { bar: 2, beat: 1, len: 4 }];
check('pedal: three presses, one a change', JSON.stringify(await presses(pianoId)) === JSON.stringify(expected));
await callTool('set_pattern', { clipId: pianoId, pedal: [{ bar: 2, beat: 2, len: 2 }], mode: 'merge' });
check('pedal: merge presses it over the one there', JSON.stringify((await presses(pianoId)).slice(2)) === '[{"bar":2,"beat":1,"len":1},{"bar":2,"beat":2,"len":2},{"bar":2,"beat":4,"len":1}]');
await callTool('undo');
await callTool('split', { time: 2.4, clipIds: [pianoId] });
check('pedal: cut with the clip', JSON.stringify(await presses(pianoId)) === JSON.stringify(expected.slice(0, 2)));
await callTool('undo');
await callTool('set_pattern', { clipId: pianoId, pattern: 'pedal: .=== .... .... ....' }, true);
await callTool('set_pattern', { clipId: bassId, pedal: [{ bar: 1 }] }, true);
await callTool('export_midi', { path: `${samples}/mcp-midi-piano.mid`, trackIds: [bassTrackId, pianoTrackId], overwrite: true });
const pianoNotes = async (id) => (await callTool('get_pattern', { clipId: id, format: 'events' })).events?.map((n) => [n.bar, n.beat, n.note, n.vel]);
const back = await callTool('import_midi', { path: `${samples}/mcp-midi-piano.mid` });
check('import_midi: a bass track and a piano track', JSON.stringify(back.tracks?.map((t) => t.instrument?.type)) === '["bass","piano"]');
const played = await pianoNotes(pianoId);
check('import_midi: same piano notes', played?.length === 8 && JSON.stringify(await pianoNotes(back.clipIds?.[1])) === JSON.stringify(played));
check('import_midi: same pedal', JSON.stringify(await presses(back.clipIds?.[1])) === JSON.stringify(expected));
await callTool('undo');

// trumpet: a melody, one note at a time, through a .mid with its program
const trumpet = await callTool('add_midi_track', { instrument: 'trumpet' });
const trumpetTrackId = trumpet.trackId ?? trumpet.track?.id ?? trumpet.id;
check('add_midi_track: a trumpet track', JSON.stringify(trumpet).includes('vsco'));
const trumpetClip = await callTool('set_midi_clip', { trackId: trumpetTrackId, start: 0, bpm: 100, bars: 2 });
const trumpetId = trumpetClip.clipId ?? trumpetClip.clip?.id ?? trumpetClip.id;
const empty = String(await callTool('get_pattern', { clipId: trumpetId }));
check('trumpet: an empty clip shows A4 and D4', empty.includes('A4:') && empty.includes('D4:'));
const melody = ['A4: .... .... .... .... | ..x= ==== ==== ....', 'F4: .... ..x= .... .... | x=.. .... .... ....', 'D4: x=== =... .... .... | .... .... .... ....'];
const sung = squeezed(await callTool('set_pattern', { clipId: trumpetId, pattern: melody.join('\n') }));
check('trumpet grid read back', melody.every((row) => sung.includes(row)));
await callTool('set_pattern', { clipId: trumpetId, events: [{ bar: 1, beat: 1, note: 'D#3' }] }, true);
await callTool('set_pattern', { clipId: trumpetId, pedal: [{ bar: 1 }] }, true);
await callTool('export_midi', { path: `${samples}/mcp-midi-trumpet.mid`, trackIds: [trumpetTrackId], overwrite: true });
const trumpetBack = await callTool('import_midi', { path: `${samples}/mcp-midi-trumpet.mid` });
check('import_midi: a trumpet track', JSON.stringify(trumpetBack.tracks?.map((t) => t.instrument?.type)) === '["trumpet"]');
check('import_midi: same trumpet notes', JSON.stringify(await pianoNotes(trumpetBack.clipIds?.[0])) === JSON.stringify(await pianoNotes(trumpetId)));
await callTool('undo');

// trombone and sax: the rest of a horn section, each through a .mid with its program
for (const [type, kit, usual, line] of [
  ['trombone', 'olds', ['F3:', 'A#2:'], ['F3: x=.. .... x=.. .... | .... .... .... ....', 'C3: .... x=.. .... .... | x=== ==== .... ....']],
  ['sax', 'vcsl-tenor', ['D4:', 'G3:'], ['C4: x=.. .... x=.. .... | .... .... .... ....', 'G3: .... x=.. .... .... | x=== ==== .... ....']],
]) {
  const added = await callTool('add_midi_track', { instrument: type });
  const trackId = added.trackId ?? added.track?.id ?? added.id;
  check(`add_midi_track: a ${type} track`, JSON.stringify(added).includes(kit));
  const made = await callTool('set_midi_clip', { trackId, start: 0, bpm: 100, bars: 2 });
  const id = made.clipId ?? made.clip?.id ?? made.id;
  const blank = String(await callTool('get_pattern', { clipId: id }));
  check(`${type}: an empty clip shows ${usual.join(' and ')}`, usual.every((row) => blank.includes(row)));
  const read = squeezed(await callTool('set_pattern', { clipId: id, pattern: line.join('\n') }));
  check(`${type} grid read back`, line.every((row) => read.includes(row)));
  await callTool('export_midi', { path: `${samples}/mcp-midi-${type}.mid`, trackIds: [trackId], overwrite: true });
  const back = await callTool('import_midi', { path: `${samples}/mcp-midi-${type}.mid` });
  check(`import_midi: a ${type} track`, JSON.stringify(back.tracks?.map((t) => t.instrument?.type)) === `["${type}"]`);
  check(`import_midi: same ${type} notes`, JSON.stringify(await pianoNotes(back.clipIds?.[0])) === JSON.stringify(await pianoNotes(id)));
  await callTool('undo');
}

// a track passed to another instrument: octaves, one voice, copy
{
  const added = await callTool('add_midi_track', { instrument: 'piano' });
  const source = added.id;
  const clip = await callTool('set_midi_clip', { trackId: source, start: 0, bpm: 120, bars: 1 });
  const id = clip.clipId ?? clip.clip?.id ?? clip.id;
  const note = (beat, name, len) => ({ bar: 1, beat, note: name, len });
  // a chord, then a melody note with a low one struck under it, then a legato step down
  await callTool('set_pattern', { clipId: id, events: [note(1, 'C3', 1), note(1, 'E3', 1), note(1, 'G3', 1), note(2, 'A3', 1.05), note(2.5, 'D3', 0.5), note(3, 'F3', 1)] });
  const horn = await callTool('transform_track', { trackId: source, kit: 'vsco' });
  check('transform_track: a copy when notes are left out', horn.transformed?.copy === true && horn.id !== source && horn.instrument?.type === 'trumpet');
  check('transform_track: the top voice, legato kept', horn.transformed?.dropped === 3 && horn.transformed?.notes === 3);
  const names = async (clipId) => (await callTool('get_pattern', { clipId, format: 'events' })).events.map((n) => n.name).join(' ');
  check('transform_track: no needless octave', horn.transformed?.octaves === 0 && (await names(horn.clips[0].id)) === 'G3 A3 F3');
  const low = await callTool('transform_track', { trackId: horn.id, kit: 'meatbass', octaves: -2 });
  check('transform_track: in place, by the octaves given', low.id === horn.id && low.transformed?.copy === false && (await names(low.clips[0].id)) === 'G1 A1 F1');
  const back = await callTool('transform_track', { trackId: low.id, kit: 'vcsl-tenor' });
  check('transform_track: up into the range', back.transformed?.octaves === 2 && back.transformed?.folded === 0);
  await callTool('transform_track', { trackId: source, kit: 'virtuosity' }, true);
  await callTool('transform_track', { trackId, kit: 'vsco' }, true);
  await callTool('transform_track', { trackId: source, kit: 'steinway' }, true);
  await callTool('delete_track', { trackId: horn.id });
  await callTool('delete_track', { trackId: source });
}

// sound of a track: only what differs from the kit is kept
{
  const added = await callTool('add_midi_track', { instrument: 'bass' });
  const bassId = added.trackId ?? added.track?.id ?? added.id;
  const shaped = await callTool('set_track', { trackId: bassId, attack: -30, release: 0.4, dynamics: 70 });
  check('set_track: sound of the instrument', JSON.stringify(shaped.sound) === '{"attack":-30,"release":0.4,"dynamics":70}');
  const plain = await callTool('set_track', { trackId: bassId, attack: 0, release: null, dynamics: 100 });
  check('set_track: back to the sound of the kit', plain.sound === undefined && plain.instrument?.kit === 'meatbass');
  await callTool('set_track', { trackId, attack: 20 }, true);
  const drums = await callTool('set_track', { trackId, dynamics: 120 });
  check('set_track: the drums have the dynamics', drums.sound?.dynamics === 120);
  await callTool('delete_track', { trackId: bassId });
}

// the note editor open on the clip, in the snapshot
await callTool('show_note_editor', { clipId });
await new Promise((r) => setTimeout(r, 500));
const snap = await client.callTool({ name: 'snapshot', arguments: {} });
const image = snap.content.find((c) => c.type === 'image');
check('snapshot with the editor', !!image);
if (image) writeFileSync(join(samples, 'mcp-midi-snapshot.png'), Buffer.from(image.data, 'base64'));
await callTool('save', { path: `${samples}/mcp-midi-test.edimus`, overwrite: true });
await callTool('export', { path: `${samples}/mcp-midi-test.mp3`, format: 'mp3', overwrite: true });
await callTool('play', { from: 0, to: 4 });

console.log(`\n${failures ? `${failures} FAILURE(S)` : 'all checks passed'}`);
await client.close();
process.exit(failures ? 1 : 0);
