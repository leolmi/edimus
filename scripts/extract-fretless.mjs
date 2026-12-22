// Writes the notes of a fretless bass SoundFont as wav files that build-uprightkit.mjs turns into a kit. The samples are
// short and end in a loop of one or a few cycles: each note is prolonged with it, dying away and getting darker like a string.
//
//   node scripts/extract-fretless.mjs otto|forfs <file.sf2> <output folder>
//
//   https://musical-artifacts.com/artifacts/361   Otto's Fretlessbass (C.W. Budde & Otto's Bass, 1999), public domain
//   https://musical-artifacts.com/artifacts/5323  GM LightCool Fretless Bass (Mr Forfs, Mike77154), public domain
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

/** Samples of each sounding note, from the softest: one missing dynamics repeats the nearest. */
const NOTES = {
  otto: {
    e1: ['01E-p', '02E-mp', '03E-f'], a1: ['04A-p', '05A-mp', '06A-f'], d2: ['07D-p', '08D-mf', '09D-f'], g2: ['10G-p', '11G-mp', '13G-f'],
    b2: ['14H-p', '15H-mp', '17H-f'], d3: ['18D-p', '19D-mp', '20D-f'], f3: ['21F-p', '22F-mf', '22F-mf'], a3: ['23A-p', '24A-mf', '24A-mf'],
    c4: ['25C', '25C', '25C'],
  },
  forfs: { b0: ['Forfs Fbass 023'], e1: ['Forfs Fbass 028'], a1: ['Forfs Fbass 033'], d2: ['Forfs Fbass 038'], g2: ['Forfs Fbass 043'] },
};
/** Length of the notes (s), how fast the looped part dies away (dB/s) and its treble: from, to (Hz) in how long (s). */
const LENGTH = 5;
const DECAY = 6.5;
const TREBLE = { from: 4000, to: 500, time: 3 };

const [id, file, out] = process.argv.slice(2);
if (!NOTES[id] || !out) {
  console.error('usage: node scripts/extract-fretless.mjs otto|forfs <file.sf2> <output folder>');
  process.exit(1);
}
const data = readFileSync(file);
const chunks = {};
(function walk(at, end) {
  while (at + 8 <= end) {
    const name = data.toString('latin1', at, at + 4);
    const size = data.readUInt32LE(at + 4);
    if (name === 'RIFF' || name === 'LIST') walk(at + 12, at + 8 + size);
    else chunks[name] = { at: at + 8, size };
    at += 8 + size + (size & 1);
  }
})(0, data.length);

const samples = [];
for (let o = chunks.shdr.at; o < chunks.shdr.at + chunks.shdr.size - 46; o += 46) {
  const field = (n) => data.readUInt32LE(o + n);
  samples.push({ name: data.toString('latin1', o, o + 20).replace(/\0.*$/s, ''), start: field(20), end: field(24), loopStart: field(28), loopEnd: field(32), rate: field(36) });
}
// the instrument moves the loop points of the samples (generators 2, 45: start; 3, 50: end)
const moves = new Map();
const bags = chunks.ibag.size / 4;
for (let z = 0; z < bags - 1; z++) {
  const gens = {};
  for (let g = data.readUInt16LE(chunks.ibag.at + z * 4); g < data.readUInt16LE(chunks.ibag.at + z * 4 + 4); g++)
    gens[data.readUInt16LE(chunks.igen.at + g * 4)] = data.readInt16LE(chunks.igen.at + g * 4 + 2);
  if (gens[53] === undefined) continue;
  moves.set(samples[gens[53]].name, { start: (gens[2] ?? 0) + 32768 * (gens[45] ?? 0), end: (gens[3] ?? 0) + 32768 * (gens[50] ?? 0) });
}

function prolong(name) {
  const s = samples.find((x) => x.name === name);
  if (!s) throw new Error(`${name}: not in ${file}`);
  const move = moves.get(name) ?? { start: 0, end: 0 };
  const loopStart = s.loopStart - s.start + move.start;
  const loopEnd = s.loopEnd - s.start + move.end;
  const period = loopEnd - loopStart;
  if (period <= 0 || loopStart < 0) throw new Error(`${name}: loop ${loopStart}-${loopEnd}`);
  const read = (at) => data.readInt16LE(chunks.smpl.at + 2 * (s.start + at)) / 32768;
  // the end of the loop fades into what comes before its start: some of them tick at every pass
  const join = Math.min(Math.round(0.008 * s.rate), Math.floor(period / 2), loopStart);
  const joined = (at) => {
    const t = (at - (loopEnd - join) + 1) / join;
    return t > 0 ? (1 - t) * read(at) + t * read(at - period) : read(at);
  };
  const sound = new Float32Array(LENGTH * s.rate);
  let dark = 0;
  for (let i = 0; i < sound.length; i++) {
    const at = i < loopEnd ? i : loopStart + ((i - loopStart) % period);
    const x = joined(at);
    const t = Math.max(0, i - loopStart) / s.rate;
    const cutoff = TREBLE.from * (TREBLE.to / TREBLE.from) ** Math.min(1, t / TREBLE.time);
    dark += (1 - Math.exp((-2 * Math.PI * cutoff) / s.rate)) * (x - dark);
    // from the plain sample to the darkening one, without a step
    const mix = Math.min(1, t / 0.2);
    sound[i] = ((1 - mix) * x + mix * dark) * 10 ** ((-DECAY * t) / 20);
  }
  return { sound, rate: s.rate, period: s.rate / period };
}

function writeWav(path, { sound, rate }) {
  const wav = Buffer.alloc(44 + sound.length * 4);
  wav.write('RIFF', 0); wav.writeUInt32LE(wav.length - 8, 4); wav.write('WAVEfmt ', 8); wav.writeUInt32LE(16, 16);
  wav.writeUInt16LE(3, 20); wav.writeUInt16LE(1, 22); wav.writeUInt32LE(rate, 24); wav.writeUInt32LE(rate * 4, 28); wav.writeUInt16LE(4, 32); wav.writeUInt16LE(32, 34);
  wav.write('data', 36); wav.writeUInt32LE(sound.length * 4, 40);
  sound.forEach((v, i) => wav.writeFloatLE(v, 44 + i * 4));
  writeFileSync(path, wav);
}

mkdirSync(join(out, 'notes'), { recursive: true });
for (const [note, names] of Object.entries(NOTES[id])) {
  names.forEach((name, i) => {
    const made = prolong(name);
    writeWav(join(out, 'notes', `${note}_vl${i + 1}.wav`), made);
    console.log(`${note} ${i + 1}: ${name}, loop ${made.period.toFixed(1)} Hz`);
  });
}
writeFileSync(join(out, 'LICENSE'), `Public domain.\n${id === 'otto' ? "Otto's Fretlessbass SoundFont, C.W. Budde & Otto's Bass, 1999 (copyright field of the file: \"Public Domain\")\nhttps://musical-artifacts.com/artifacts/361" : 'GM LightCool Fretless Bass, Mr Forfs, adaptation by Mike77154 (published as public domain)\nhttps://musical-artifacts.com/artifacts/5323'}\n`);
