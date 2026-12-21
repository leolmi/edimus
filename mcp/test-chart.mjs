// End-to-end check of the structure tools (get_chart, set_chart), of the sequences and of the lead sheet against a running edimus: it starts with a new montage,
// discarding the one open. `node test-chart.mjs --instance <id>`, or `--instance web` for the one connected from the browser.
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const wanted = process.argv[process.argv.indexOf('--instance') + 1];
if (!process.argv.includes('--instance') || !wanted) {
  console.error('--instance <id> needed: the montage open there is discarded');
  process.exit(1);
}
const client = new Client({ name: 'edimus-test-chart', version: '0.1.0' });
const transport = new StdioClientTransport({ command: process.execPath, args: [join(here, 'server.mjs')], stderr: 'inherit' });
await client.connect(transport);
console.log('server pid', transport.pid);

let instance;
let failures = 0;
const raw = async (name, args = {}) => {
  const result = await client.callTool({ name, arguments: { ...args, ...(instance ? { instance } : {}) } });
  return { error: !!result.isError, text: result.content.filter((c) => c.type === 'text').map((c) => c.text).join('\n') };
};
const check = (label, ok, detail) => {
  if (!ok) failures++;
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${label}${ok || detail === undefined ? '' : `\n     ${JSON.stringify(detail).slice(0, 1500)}`}`);
};
const callTool = async (name, args = {}) => {
  const { error, text } = await raw(name, args);
  if (error) check(name, false, text);
  try {
    return JSON.parse(text);
  } catch {
    return text;
  }
};
const fails = async (label, name, args) => {
  const { error, text } = await raw(name, args);
  check(`refused: ${label}${error ? ` (${text.slice(0, 140)})` : ''}`, error, text);
};
const near = (a, b) => Math.abs(a - b) < 2e-3;

for (let i = 0; i < 60 && !instance; i++) {
  const { instances } = JSON.parse((await client.callTool({ name: 'list_instances', arguments: {} })).content[0].text);
  instance = instances.find((x) => x.id === wanted || (wanted === 'web' && !x.pid))?.id;
  if (!instance) await new Promise((r) => setTimeout(r, 1000));
}
if (!instance) {
  console.error('instance not found');
  process.exit(1);
}

await callTool('new_montage', { discard: true });
check('no structure in a new montage', (await callTool('get_chart')).sections?.length === 0);

const track = await callTool('add_midi_track', { instrument: 'drums' });
const trackId = track.trackId ?? track.track?.id ?? track.id;
const drums = await callTool('set_midi_clip', { trackId, start: 0, bpm: 168, beatsPerBar: 6, beatUnit: 8, bars: 16 });
const drumsId = drums.clipId ?? drums.clip?.id ?? drums.id;
const duration = (await callTool('get_state')).duration;

const SONG = 'Bm9 | % | A13 | % | Dm7 Abdim(b13) | G13 F#7(b13) | Bm9 | %';
const bar = (6 * 60) / 168;
const made = await callTool('set_chart', { sections: [{ name: 'A', text: SONG }, { name: 'A2', text: SONG }] });
const [a, b] = made.sections ?? [];
check('two sections, on the grid of the drums', a?.bars === 8 && a?.start === 0 && near(a?.end, 8 * bar) && near(b?.start, 8 * bar) && a?.beatUnit === 8, made);
check('the text reads back', a?.text === SONG, a?.text);
const fifth = a?.chords.filter((c) => c.bar === 5);
check('two chords share a bar of 6/8 as 3+3', JSON.stringify(fifth?.map((c) => [c.beat, c.beats, c.chord])) === '[[1,3,"Dm7"],[4,3,"Abdim(b13)"]]', fifth);
check('a chord knows its second', near(fifth?.[1]?.time, 4.5 * bar), fifth);

const state = await callTool('get_state');
check('the structure is the first track, without sound settings', state.tracks[0].kind === 'chart' && !('volumeDb' in state.tracks[0]) && state.tracks[0].clips.length === 2, state.tracks[0]);
check('the duration of the montage is unchanged', state.duration === duration && near(duration, 16 * bar), [state.duration, duration]);

const changed = await callTool('set_chart', { sections: [{ clipId: b?.id, name: 'B', text: 'Em7 "solo" | A7 / / / D / | N.C.' }] });
const c = changed.sections?.[0];
check('a section rewritten: 3 bars, holds and a remark', c?.id === b?.id && c?.bars === 3 && c?.chords[2]?.beat === 5 && c?.remarks?.[0]?.text === 'solo' && c?.name === 'B', changed);
await callTool('undo');
check('one undo step', (await callTool('get_chart')).sections?.[1]?.text === SONG);
await callTool('redo');

const meter = await callTool('set_chart', { sections: [{ name: 'C', bpm: 120, beatsPerBar: 4, beatUnit: 4, start: 40, text: 'C Am F G' }] });
check('a section with a meter of its own', meter.sections?.[0]?.start === 40 && near(meter.sections[0].end, 42) && meter.sections[0].chords.length === 4, meter);
const odd = await callTool('set_chart', { sections: [{ clipId: meter.sections?.[0]?.id, text: 'Ciao | C' }] });
check('a symbol not recognized is accepted and reported', JSON.stringify(odd.sections?.[0]?.unknownSymbols) === '["Ciao"]', odd);

await fails('chords that do not fit the bar', 'set_chart', { sections: [{ text: 'C | Dm7 G7 C' }] });
await fails('% with nothing before', 'set_chart', { sections: [{ text: '% | C' }] });
await fails('not a section', 'set_chart', { sections: [{ clipId: drumsId, text: 'C' }] });
await fails('a section on a MIDI track', 'move_clip', { clipId: a?.id, trackId });
await fails('volume of the structure', 'set_track', { trackId: state.tracks[0].id, volumeDb: -3 });
await fails('effects on the structure', 'set_effects', { trackId: state.tracks[0].id, effects: [{ type: 'reverb' }] });
await fails('speed of a section', 'set_clip_timing', { clipId: a?.id, speed: 1.5 });
await fails('notes in a section', 'set_pattern', { clipId: a?.id, pattern: 'kick: x...' });

await callTool('split', { time: 4 * bar, clipIds: [a?.id] });
const split = (await callTool('get_chart')).sections;
check('split on a bar line, each part with its chords', split?.[0]?.bars === 4 && split?.[1]?.text === 'Dm7 Abdim(b13) | G13 F#7(b13) | Bm9 | %', split);
await callTool('undo');
const copies = await callTool('duplicate_clips', { clipIds: [a?.id], start: 60 });
check('duplicated', near(copies.clips?.[0]?.start, 60) && copies.clips?.[0]?.text === SONG, copies);
await callTool('set_midi_clip', { clipId: drumsId, bpm: 180 });
const again = await callTool('set_chart', { sections: [{ clipId: a?.id, gridFrom: drumsId }] });
check('the grid taken again from the drums', again.sections?.[0]?.bpm === 180 && again.sections[0].bars === 8, again);
const anew = await callTool('set_chart', { replace: true, sections: [{ name: 'A', text: SONG }] });
check('the whole structure written anew', anew.sections?.length === 1 && (await callTool('get_chart')).sections.length === 1);

// sequences: the order the sections are played in
await callTool('new_montage', { discard: true });
await fails('a sequence without a structure', 'set_route', { route: 'A' });
const beat = await callTool('add_midi_track', { instrument: 'drums' });
const beatId = beat.trackId ?? beat.track?.id ?? beat.id;
await callTool('set_midi_clip', { trackId: beatId, start: 0, bpm: 120, bars: 11 });
await callTool('set_chart', { sections: [{ name: 'A', start: 2, bpm: 120, beatsPerBar: 4, bars: 4 }, { name: 'A', bars: 2 }, { name: 'Ponte', bars: 2 }, { name: 'B', bars: 2 }] });
const line = await callTool('set_route', { route: 'AAPB | AAP | A2 B' });
// a bar is 2 s: count-in 1, then 10 + 8 + 4 bars
check('a sequence laid out in time', line.route === 'A A P B | A A P | A2 B' && line.passes === 3 && near(line.duration, 46) && line.steps?.length === 9 && near(line.steps[4].start, 22) && near(line.steps[4].from, 2), line);
await fails('a section that is not there', 'set_route', { trackId: line.id, route: 'AXB' });
await fails('volume of a sequence', 'set_track', { trackId: line.id, volumeDb: -3 });
await fails('a track that is not a sequence', 'play', { mode: beatId });
await callTool('play', { mode: line.id, pass: 2 });
// long enough for a window in the background, which moves its playhead about once a second
await new Promise((r) => setTimeout(r, 2500));
const during = await callTool('get_state');
check('played from the second pass', during.playing && during.playMode === line.id && during.pass === 2 && during.routeTime > 22 && during.playhead < 6, [during.playMode, during.pass, during.routeTime, during.playhead]);
await callTool('stop');
check('the montage keeps its length', near(during.duration, 22), during.duration);
await callTool('move_track', { trackId: line.id, index: 0 });
check('the sequence moved to the top', (await callTool('get_state')).tracks[0].id === line.id);
await callTool('set_chart', { replace: true, sections: [{ name: 'A', start: 2, bpm: 120, beatsPerBar: 4, bars: 4 }, { name: 'A', bars: 2 }, { name: 'Ponte', bars: 2 }, { name: 'B', bars: 4 }] });
const kept = (await callTool('get_state')).tracks[0];
check('a structure written anew keeps the sequence', kept.route === 'A A P B | A A P | A2 B' && near(kept.duration, 54), kept);
await callTool('play', { mode: 'normal' });
await callTool('stop');

// the lead sheet: the same pieces of structure with a theme
await callTool('new_montage', { discard: true });
await fails('a lead sheet without a structure', 'get_leadsheet', {});
await callTool('set_chart', { sections: [{ name: 'A', start: 0, bpm: 120, beatsPerBar: 4, bars: 4, text: 'Dm7 | G7 | Cmaj7 | %' }, { name: 'B', text: 'Fm7 | Ciao | Eb | C7 "solo"' }] });
const theme = await callTool('add_midi_track', { instrument: 'trumpet' });
const themeId = theme.trackId ?? theme.track?.id ?? theme.id;
const horn = await callTool('set_midi_clip', { trackId: themeId, start: 0, bpm: 120, bars: 8 });
const hornId = horn.clipId ?? horn.clip?.id ?? horn.id;
await callTool('set_pattern', { clipId: hornId, events: [{ bar: 1, beat: 1, note: 'D4', len: 2 }, { bar: 1, beat: 3.12, note: 'F4', len: 1 }, { bar: 5, beat: 1, note: 'C5', len: 4 }] });
const form = await callTool('set_route', { route: 'AABA' });
/** ABC of each lead sheet, by part. */
const textOf = (result) => Object.fromEntries((result.sheets ?? []).map((s) => [s.part, s.abc]));
const sheet = await callTool('get_leadsheet', { sheets: [{ trackId: themeId }, { trackId: themeId, part: 'C' }], routeTrackId: form.id });
const texts = textOf(sheet);
check('a track in the part of its instrument, the form written', sheet.sheets?.[0]?.part === 'Bb' && sheet.sheets[0].form === 'AABA' && sheet.guessedKey === 'C', sheet);
check('a part in C and one a tone higher', /^K:C clef/m.test(texts.C) && /^K:D clef/m.test(texts.Bb) && texts.C.includes('"Dm7"D4') && texts.Bb.includes('"Em7"E4') && sheet.sheets.length === 2, texts);
const issue = (kind) => sheet.sheets?.[0]?.issues?.find((i) => i.kind === kind);
check('a note off the grid and a symbol not recognized', issue('grid')?.section === 'A' && issue('grid').bar === 1 && issue('grid').beat === 3 && issue('chord')?.text === 'Ciao' && near(issue('chord').time, 10) && issue('chord').section === 'B', sheet.sheets);
const bassTrack = await callTool('add_midi_track', { instrument: 'bass' });
const bassId = bassTrack.trackId ?? bassTrack.track?.id ?? bassTrack.id;
const line3 = await callTool('set_midi_clip', { trackId: bassId, start: 0, bpm: 120, bars: 8 });
await callTool('set_pattern', { clipId: line3.clipId ?? line3.clip?.id ?? line3.id, events: [{ bar: 1, beat: 1, note: 'D2', len: 4 }, { bar: 2, beat: 1, note: 'G1', len: 4 }] });
const kitTrack = await callTool('add_midi_track', { instrument: 'drums' });
const kitId = kitTrack.trackId ?? kitTrack.track?.id ?? kitTrack.id;
const groove = await callTool('set_midi_clip', { trackId: kitId, start: 0, bpm: 120, bars: 8 });
await callTool('set_pattern', { clipId: groove.clipId ?? groove.clip?.id ?? groove.id, pattern: 'kick: x... x... x... x...', repeat: 8 });
const band = await callTool('get_leadsheet', { sheets: [{ trackId: themeId }, { trackId: bassId }, { trackId: kitId, part: 'slashes' }, {}] });
const [hornSheet, bassSheet, drumSheet, chordSheet] = band.sheets ?? [];
check('every player has its own notes and clef', bassSheet?.part === 'bass' && /clef=bass/.test(bassSheet.abc) && bassSheet.abc.includes('"Dm7"D,8') && !hornSheet.abc.includes('"Em7"E8'), band);
check('the drums without hits: form, chords and slashes, no signature', drumSheet?.part === 'slashes' && /^K:C clef=perc/m.test(drumSheet.abc) && drumSheet.abc.includes('"Dm7"!style=rhythm!z2'), drumSheet);
check('chords only, without a track', chordSheet?.part === 'C' && !('trackId' in chordSheet) && chordSheet.abc.includes('"Dm7"!style=rhythm!z2'), chordSheet);
const keys = await callTool('add_midi_track', { instrument: 'piano' });
const keysId = keys.trackId ?? keys.track?.id ?? keys.id;
const comping = await callTool('set_midi_clip', { trackId: keysId, start: 0, bpm: 120, bars: 8 });
await callTool('set_pattern', {
  clipId: comping.clipId ?? comping.clip?.id ?? comping.id,
  events: [
    // a chord over the two hands, one rolled, one held into the next bar, a chord held under two notes
    ...['D3', 'A3', 'C4', 'F4'].map((note) => ({ bar: 1, beat: 1, note, len: 2 })),
    ...['F3', 'B3', 'D4', 'E4'].map((note, i) => ({ bar: 2, beat: 1 + i * 0.05, note, len: 4 })),
    ...['C3', 'E4', 'G4'].map((note) => ({ bar: 3, beat: 3, note, len: 6 })),
    ...['F3', 'Ab3', 'C4', 'Eb4'].map((note) => ({ bar: 5, beat: 1, note, len: 4 })),
    { bar: 5, beat: 3, note: 'G4', len: 1 },
    { bar: 5, beat: 4, note: 'Ab4', len: 1 },
  ],
});
const [grand, treble] = (await callTool('get_leadsheet', { sheets: [{ trackId: keysId }, { trackId: keysId, part: 'C' }] })).sheets ?? [];
const hand = (n) => (grand?.abc ?? '').split('\n').filter((l) => l.startsWith(`[V:${n}] `)).join('\n');
check('the piano on two staves, divided at the middle C', grand?.part === 'piano' && grand.abc.includes('%%score {1 2}\nV:1 clef=treble\nV:2 clef=bass') && hand(1).includes('"Dm7"[CF]4 z4') && hand(2).includes('[D,A,]4 z4'), grand);
check('a rolled chord written together, one tied over the bar', hand(1).includes('"G7"[DE]8') && hand(2).includes('[F,B,]8') && hand(1).includes('[EG]4- | "Cmaj7"[EG]8') && hand(2).includes('C,4- | C,8') && !grand.issues.some((i) => i.kind !== 'chord'), grand);
check('a chord held under two notes', hand(1).includes('"Fm7"x4 G2 _A2 & [C_E]8') && hand(2).includes('[F,_A,]8'), hand(1));
check('the same track for one instrument: the highest notes', treble?.part === 'C' && !/\[[A-G_^=]/.test(treble.abc.split('K:')[1]) && treble.issues.some((i) => i.kind === 'overlap'), treble);
await fails('two staves for a trumpet', 'get_leadsheet', { sheets: [{ trackId: themeId, part: 'piano' }] });
await fails('a lead sheet of a sequence', 'get_leadsheet', { sheets: [{ trackId: form.id }] });
check('nothing to check on the drums', drumSheet?.issues.every((i) => i.kind === 'chord'), drumSheet?.issues);
// the hits: hands and feet, heads, ghost notes, open hi-hat, a bar repeated, a triplet, a swung beat, a flam
await callTool('set_pattern', {
  clipId: groove.clipId ?? groove.clip?.id ?? groove.id,
  mode: 'overwrite',
  pattern: 'kick: x... .... x.x. .... | x... .... x.x. .... | x... .... .... .... | .... .... .... ....\nsnare: .... x..g .... x... | .... x..g .... x... | .... .... .... .... | .... .... .... ....\nhh: x.x. x.x. x.x. x.o. | x.x. x.x. x.x. x.o. | .... .... .... .... | .... .... .... ....',
});
await callTool('set_pattern', {
  clipId: groove.clipId ?? groove.clip?.id ?? groove.id,
  events: [
    ...[1, 1 + 1 / 3, 1 + 2 / 3].map((beat) => ({ bar: 5, beat, note: 'snare' })),
    ...[2, 2 + 2 / 3].map((beat) => ({ bar: 5, beat, note: 'ride' })),
    { bar: 5, beat: 1 + 2 / 3, note: 'kick' },
    { bar: 5, beat: 3, note: 'cowbell' },
    { bar: 5, beat: 3.96, note: 'snare', vel: 60 },
    { bar: 5, beat: 4, note: 'snare' },
  ],
});
const [hits] = (await callTool('get_leadsheet', { sheets: [{ trackId: kitId }] })).sheets ?? [];
const drumLine = (n) => (hits?.abc ?? '').split('\n').filter((l) => l.startsWith(`[V:${n}] `)).join('\n').replace(/"@0,-?\d+\u00a0"/g, '');
check('the hits of the drums, hands and feet on one staff', hits?.part === 'drums' && hits.abc.includes('%%score (1 2)') && hits.abc.includes('%%percmap ^g 38 x') && drumLine(1).includes('"Dm7"^g^g [c^g]^g/2"@-7,-15(""@10,-15)"c/2 ^g^g [c^g]!open!^g') && drumLine(2).includes('F2 x2 FF x2'), hits);
check('a bar like the one before, one with the kick only, a silent one', drumLine(2).includes('| "@0,0[simile]"z8 | F2') && drumLine(1).includes('"Cmaj7"x2 z2 z4') && drumLine(2).includes('| z8 :|'), hits);
check('a triplet, a swung beat, the name of an unusual piece', drumLine(1).includes('(3ccc ^f^f') && drumLine(1).includes('=e2') && /"\^(Campanaccio|Cowbell)"/.test(drumLine(1)) && drumLine(2).includes('(3:2:2z2F'), hits);
check('a flam told as a hit left out', hits?.issues.some((i) => i.kind === 'close' && i.bar === 1 && i.section === 'B'), hits?.issues);
await fails('slashes for a trumpet', 'get_leadsheet', { sheets: [{ trackId: themeId, part: 'slashes' }] });
await fails('the drums in B flat', 'get_leadsheet', { sheets: [{ trackId: kitId, part: 'Bb' }] });
await fails('a key that is not one', 'get_leadsheet', { key: 'H' });

// the form on paper: endings, jumps and coda, from the sequence
await callTool('new_montage', { discard: true });
const FOUR = { bpm: 120, beatsPerBar: 4, beatUnit: 4 };
await callTool('set_chart', {
  sections: [
    { name: 'I', start: 0, ...FOUR, text: 'G7 | %' },
    { name: 'A', text: 'Dm7 | G7 | Cmaj7 | A7' },
    { name: 'A2', text: 'Dm7 | G7 | Cmaj7 | C6' },
    { name: 'B', text: 'Fm7 | Bb7 | Ebmaj7 | G7' },
    { name: 'C', text: 'Db7 | C6' },
  ],
});
/** The music of the lead sheet of a form, chords only. */
const written = async (route, trackId) => {
  const made = await callTool('set_route', { route, ...(trackId ? { trackId } : {}) });
  const [first] = (await callTool('get_leadsheet', { sheets: [{}], routeTrackId: made.id })).sheets ?? [];
  return { id: made.id, line: first?.form, text: (first?.abc ?? '').replace(/!style=rhythm!z2/g, '/').replace(/^[A-Z]:.*\n/gm, '') };
};
const song = await written('I A A2 B A2');
check('two versions as endings, with D.S. al Fine', song.line === 'I A A2 B A2' && song.text.includes('|: [P:A, A2] !segno!"Dm7"') && song.text.includes('|1 "A7"/ / / / :|2 "C6"/ / / / !fine!||') && song.text.includes('!D.S.alfine!|]'), song);
const chorus = await written('I | A A2 B A2 | A A2 B A2 | A A2 B A2 | C', song.id);
check('choruses in the form, D.S. al Coda', chorus.line === 'I | A A2 B A2 ×3 | C' && chorus.text.includes('!segno!') && chorus.text.includes('/ / / / !coda!||') && chorus.text.includes('!D.S.alcoda!||') && chorus.text.includes('[P:C] !coda!"Db7"'), chorus);
const twice = await written('I | A A2 B | A A2 B | C', song.id);
check('two passes with their repeats, told by the jump', twice.line === 'I | A A2 B ×2 | C' && twice.text.includes('D.S. al Coda con ripetizione') && twice.text.includes('!coda!!D.S.alcoda!||'), twice);
const turn = await written('A B A C', song.id);
check('ABAC: two endings with their names', turn.text.includes('|: [P:A]') && turn.text.includes('[1 [P:B]') && turn.text.includes(':|') && turn.text.includes('[2 [P:C]') && !/D\.[CS]\./.test(turn.text), turn);
const pair = await written('A B A B C', song.id);
check('a repeat of two sections', pair.text.includes('|: [P:A]') && pair.text.includes(':|') && (pair.text.match(/:\|/g) ?? []).length === 1 && !/D\.[CS]\./.test(pair.text), pair);
const free = await written('A B C B A C', song.id);
check('a form no jump tells: every section once, no jumps', ['A', 'B', 'C'].every((n) => free.text.split(`[P:${n}]`).length === 2) && !/D\.[CS]\.|!coda!|!fine!|:\|/.test(free.text), free);

// the names of the notes, from the chord under them
await callTool('new_montage', { discard: true });
await callTool('set_chart', { sections: [{ name: 'A', start: 0, ...FOUR, text: 'C | E7 | Ab7 | B7 | C | G7 | Fm6 | C' }] });
const line2 = await callTool('add_midi_track', { instrument: 'trumpet' });
const line2Id = line2.trackId ?? line2.track?.id ?? line2.id;
const tune = await callTool('set_midi_clip', { trackId: line2Id, start: 0, bpm: 120, bars: 8 });
await callTool('set_pattern', {
  clipId: tune.clipId ?? tune.clip?.id ?? tune.id,
  events: [
    // a chromatic step up and one down
    ...['G4', 'G#4', 'A4', 'Ab4'].map((note, i) => ({ bar: 1, beat: i + 1, note, len: 1 })),
    // the third of E7, the root of Ab7, the third of B7
    { bar: 2, beat: 1, note: 'G4', len: 2 },
    { bar: 2, beat: 3, note: 'G#4', len: 2 },
    { bar: 3, beat: 1, note: 'G#4', len: 4 },
    { bar: 4, beat: 1, note: 'D#5', len: 4 },
    { bar: 5, beat: 1, note: 'G4', len: 3 },
    { bar: 6, beat: 1, note: 'B4', len: 4 },
    { bar: 7, beat: 1, note: 'G#4', len: 4 },
    { bar: 8, beat: 1, note: 'G4', len: 4 },
  ],
});
const names = { abc: textOf(await callTool('get_leadsheet', { sheets: ['C', 'Bb', 'bass'].map((part) => ({ trackId: line2Id, part })) })) };
check('G# to A, Ab to G, G# on E7, Ab on Ab7, D# on B7, Ab on Fm6', ['"C"G2 ^G2 A2 _A2', '"E7"G4 ^G4', '"Ab7"_A8', '"B7"^d8', '"Fm6"_A8'].every((t) => names.abc?.C.includes(t)), names.abc?.C);
check('the same names a tone higher', ['"F#7"A4 ^A4', '"Bb7"_B8', '"C#7"^e8'].every((t) => names.abc?.Bb.includes(t)), names.abc?.Bb);
check('the bass part in bass clef', /^K:C clef=bass/m.test(names.abc?.bass), names.abc?.bass);
const own = await callTool('get_leadsheet');
check('the first horn, when none is chosen', own.sheets?.length === 1 && own.sheets[0].trackId === line2Id && own.sheets[0].part === 'Bb', own.sheets);
if (wanted !== 'web') {
  const folder = mkdtempSync(join(tmpdir(), 'edimus-leadsheet-'));
  try {
    const done = await callTool('export_leadsheet', { path: folder, sheets: [{ trackId: line2Id }, {}], composer: 'Test', key: 'Dm' });
    check('two PDFs, named after the tracks', done.exported?.length === 2 && done.exported[0].endsWith(' - Tromba (Sib).pdf') && done.settings.sheets.length === 2 && done.exported.every((f) => existsSync(f) && readFileSync(f).subarray(0, 5).toString() === '%PDF-'), done);
    const kept = await callTool('get_leadsheet');
    check('the choices stay in the montage', kept.settings?.composer === 'Test' && kept.settings.key === 'Dm' && kept.sheets.map((s) => s.part).join() === 'Bb,C', kept.settings);
    await fails('files already there', 'export_leadsheet', { path: folder });
    await fails('a folder that is not there', 'export_leadsheet', { path: join(folder, 'no') });
    const one = await callTool('export_leadsheet', { path: join(folder, 'mine.pdf'), sheets: [{ trackId: line2Id, part: 'Eb' }], key: '' });
    check('one part in a file of its own, the key taken away', one.exported?.length === 1 && existsSync(join(folder, 'mine.pdf')) && !('key' in one.settings), one);
    await callTool('undo');
    check('one undo step for the choices', (await callTool('get_leadsheet')).settings?.key === 'Dm');
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
}

console.log(`\n${failures ? `${failures} FAILURE(S)` : 'all checks passed'}`);
await client.close();
process.exit(failures ? 1 : 0);
