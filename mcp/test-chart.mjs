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
const sheet = await callTool('get_leadsheet', { parts: ['C', 'Bb'], routeTrackId: form.id });
check('the theme is found by itself, the form written', sheet.settings?.melodyTrackId === themeId && sheet.form === 'AABA' && sheet.guessedKey === 'C', sheet);
check('a part in C and one a tone higher', /^K:C clef/m.test(sheet.abc?.C) && /^K:D clef/m.test(sheet.abc?.Bb) && sheet.abc.C.includes('"Dm7"D4') && sheet.abc.Bb.includes('"Em7"E4') && Object.keys(sheet.abc).length === 2, sheet.abc);
const issue = (kind) => sheet.issues?.find((i) => i.kind === kind);
check('a note off the grid and a symbol not recognized', issue('grid')?.section === 'A' && issue('grid').bar === 1 && issue('grid').beat === 3 && issue('chord')?.text === 'Ciao' && near(issue('chord').time, 10) && issue('chord').section === 'B', sheet.issues);
await fails('the melody on the drums or nowhere', 'get_leadsheet', { melodyTrackId: form.id });
await fails('a key that is not one', 'get_leadsheet', { key: 'H' });
if (wanted !== 'web') {
  const folder = mkdtempSync(join(tmpdir(), 'edimus-leadsheet-'));
  try {
    const done = await callTool('export_leadsheet', { path: folder, parts: ['bass', 'C'], composer: 'Test', key: 'Dm' });
    check('two PDFs, in the order of the parts', done.exported?.length === 2 && done.settings.parts.join() === 'C,bass' && done.exported.every((f) => existsSync(f) && readFileSync(f).subarray(0, 5).toString() === '%PDF-'), done);
    const kept = await callTool('get_leadsheet');
    check('the choices stay in the montage', kept.settings?.composer === 'Test' && kept.settings.key === 'Dm' && Object.keys(kept.abc).join() === 'C,bass', kept.settings);
    await fails('files already there', 'export_leadsheet', { path: folder });
    await fails('a folder that is not there', 'export_leadsheet', { path: join(folder, 'no') });
    const one = await callTool('export_leadsheet', { path: join(folder, 'mine.pdf'), parts: ['Eb'], key: '' });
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
