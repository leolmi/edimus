// Builds the second trumpet of the app (public/instruments/trumpet/vsco/) from the trumpet of VSCO 2 CE (Versilian
// Studios Chamber Orchestra, Community Edition, CC0): an open trumpet without vibrato, recorded in a room, 10 notes a
// minor third apart at two dynamics. The notes are tuned, cut from just before the breath of the attack, brought to the
// volume of their velocity and encoded in Ogg Opus (stereo) with a kit.json of a pitched instrument (one note at a time).
//
//   node scripts/build-vscotrumpet.mjs <folder> [--max 10] [--bitrate 96] [--ffmpeg path]
//
// The library is not in the repository: <folder> is a copy of https://github.com/sgossner/VSCO-2-CE (or a folder with
// its LICENSE and Brass/Trumpet/sus, 39 MB).
import { spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const RATE = 48000;
const NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
const noteName = (note) => `${NAMES[note % 12]}${Math.floor(note / 12) - 1}`;

const ID = 'vsco';
/** The layers of the files (v1 soft, v3 loud) and the highest velocity of each: the soft one, breathy and round, plays most notes. */
const LAYERS = [
  { tag: 'v1', hi: 110 },
  { tag: 'v3', hi: 127 },
];
/** Notes the kit plays: those of the Iowa trumpet, so changing kit loses none. */
const RANGE = { lo: 52, hi: 86 };
/** Volume of a velocity compared to 127 (dB), as for the piano: the gain grows with its power of 1.6. */
const velocityDb = (vel) => 32 * Math.log10(vel / 127);
/** Stretch of a note its volume is measured over (s): past the attack, where it speaks. */
const BODY = { from: 0.1, to: 1.1 };
/** Volume of the median note at velocity 127 (dBFS): as the Iowa trumpet. */
const LEVEL = -17;
/** How much of the difference in volume between the notes is evened out. */
const EVENNESS = 0.7;
/** Fade (s) of a note when it ends: a little longer than the Iowa one, the room rings. */
const RELEASE = 0.1;

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2);
const option = (name, fallback) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 ? args[i + 1] : fallback;
};
const [folder] = args.filter((a, i) => !a.startsWith('--') && !args[i - 1]?.startsWith('--'));
const samples = folder && join(folder, 'Brass/Trumpet/sus');
if (!folder || !existsSync(samples) || !existsSync(join(folder, 'LICENSE'))) {
  console.error('usage: node scripts/build-vscotrumpet.mjs <folder of VSCO-2-CE, with LICENSE and Brass/Trumpet/sus> [--max 10] [--bitrate 96] [--ffmpeg path]');
  process.exit(1);
}
const ffmpeg = option('ffmpeg', existsSync(join(root, 'tools/ffmpeg/bin/ffmpeg.exe')) ? join(root, 'tools/ffmpeg/bin/ffmpeg.exe') : 'ffmpeg');
const bitrate = Number(option('bitrate', '96'));
/** Longest note (s): the soft notes last up to 19 s, the end fades out over the last 1.5 s. */
const MAX = Number(option('max', '10'));
const out = join(root, 'public/instruments/trumpet', ID);

// --- audio (stereo, interleaved) -------------------------------------------------------------------

const median = (values) => [...values].sort((a, b) => a - b)[Math.floor((values.length - 1) / 2)];
const mean = (values) => values.reduce((a, b) => a + b, 0) / values.length;
const peakOf = (data) => data.reduce((peak, v) => Math.max(peak, Math.abs(v)), 0);

/** Runs ffmpeg with float samples in and out. */
function run(input, ffargs) {
  const r = spawnSync(ffmpeg, ['-v', 'error', ...ffargs], { input, maxBuffer: 1 << 30 });
  if (r.status !== 0) throw new Error(`ffmpeg failed: ${r.stderr}`);
  return new Float32Array(new Uint8Array(r.stdout).buffer);
}
const bytes = (data) => Buffer.from(data.buffer, data.byteOffset, data.byteLength);
const mono = (stereo) => Float32Array.from({ length: stereo.length / 2 }, (_, i) => (stereo[2 * i] + stereo[2 * i + 1]) / 2);

/** RMS in dBFS of `data[from, to)`. */
function rmsDb(data, from = 0, to = data.length) {
  const end = Math.min(to, data.length);
  let sum = 0;
  for (let i = Math.max(0, from); i < end; i++) sum += data[i] * data[i];
  return 10 * Math.log10(sum / Math.max(1, end - from) + 1e-12);
}

/** Pitch at a sample (YIN), as a MIDI note with decimals; undefined when not clear. */
function pitchAt(data, at) {
  const window = 2048;
  const longest = Math.round(RATE / 140);
  const normal = new Float64Array(longest + 2).fill(1);
  let total = 0;
  for (let lag = 1; lag <= longest + 1; lag++) {
    let sum = 0;
    for (let i = 0; i < window; i++) sum += (data[at + i] - data[at + i + lag]) ** 2;
    total += sum;
    normal[lag] = (sum * lag) / total;
  }
  for (let lag = Math.round(RATE / 1300); lag <= longest; lag++) {
    if (normal[lag] >= 0.12) continue;
    while (lag < longest && normal[lag + 1] < normal[lag]) lag++;
    const [a, b, c] = [normal[lag - 1], normal[lag], normal[lag + 1]];
    const period = lag + (a - c) / (2 * (a - 2 * b + c) || 1);
    return 69 + 12 * Math.log2(RATE / period / 440);
  }
  return undefined;
}

/** Pitch of a note: the median over 1.2 s after the attack. */
function pitchOf(data) {
  const values = Array.from({ length: 24 }, (_, i) => pitchAt(data, Math.round((0.3 + (1.2 * i) / 24) * RATE))).filter((v) => v !== undefined);
  return values.length > 8 ? median(values) : undefined;
}

/**
 * A stereo note from just before its breath (−40 dB from the peak, so the air of the attack stays) to where it fades out
 * or to MAX seconds, with a short fade in and a long fade out.
 */
function trim(stereo) {
  const m = mono(stereo);
  const peak = peakOf(m);
  const start = Math.max(0, m.findIndex((v) => Math.abs(v) >= peak * 10 ** (-40 / 20)) - Math.round(0.005 * RATE));
  const floor = peak * 10 ** (-50 / 20);
  let end = m.length;
  while (end > 0 && Math.abs(m[end - 1]) < floor) end--;
  end = Math.min(end + Math.round(0.02 * RATE), start + MAX * RATE, m.length);
  const sound = stereo.slice(2 * start, 2 * end);
  const frames = end - start;
  const attack = Math.round(0.003 * RATE);
  const fade = Math.min(Math.round(1.5 * RATE), Math.floor(frames / 3));
  for (let i = 0; i < frames; i++) {
    const g = i < attack ? i / attack : i >= frames - fade ? (frames - i) / fade : 1;
    sound[2 * i] *= g;
    sound[2 * i + 1] *= g;
  }
  return sound;
}

// --- build -------------------------------------------------------------------------------------

/** Note → its layers, from the softest. */
const sampled = new Map();
const files = readdirSync(samples).filter((f) => f.endsWith('.wav'));
LAYERS.forEach(({ tag }, layer) => {
  for (const f of files.filter((f) => f.includes(`_${tag}_`))) {
    const stereo = run(undefined, ['-i', join(samples, f), '-f', 'f32le', '-ac', '2', '-ar', String(RATE), '-']);
    const pitch = pitchOf(mono(stereo));
    if (pitch === undefined) throw new Error(`${f}: no clear pitch`);
    // the file names are an octave low (C3 is the middle C): the note is the one measured
    const note = Math.round(pitch);
    // in tune: read at a slightly different rate
    const rate = Math.round(RATE * 2 ** ((note - pitch) / 12));
    const sound = trim(run(bytes(stereo), ['-f', 'f32le', '-ar', String(rate), '-ac', '2', '-i', '-', '-ar', String(RATE), '-f', 'f32le', '-']));
    if (!sampled.has(note)) sampled.set(note, []);
    sampled.get(note)[layer] = { sound, cents: Math.round((pitch - note) * 100), level: rmsDb(sound, 2 * BODY.from * RATE, 2 * BODY.to * RATE) };
  }
});
const built = [...sampled.entries()].sort((a, b) => a[0] - b[0]).map(([note, layers]) => ({ note, layers }));
const incomplete = built.filter(({ layers }) => LAYERS.some((_, i) => !layers[i]));
if (incomplete.length) throw new Error(`notes without every layer: ${incomplete.map(({ note }) => noteName(note)).join(', ')}`);

// each layer at the volume of its velocity, the same steps for every note; the natural differences between the notes reduced
const usual = LAYERS.map((_, i) => median(built.map(({ layers }) => layers[i].level)));
for (const item of built) {
  const own = mean(item.layers.map(({ level }, i) => level - usual[i])) * (1 - EVENNESS);
  item.layers.forEach((layer, i) => {
    layer.db = LEVEL + velocityDb(LAYERS[i].hi) + own;
    const gain = 10 ** ((layer.db - layer.level) / 20);
    for (let k = 0; k < layer.sound.length; k++) layer.sound[k] *= gain;
  });
  const all = (f) => item.layers.map(f).join('/');
  console.log(`${noteName(item.note)} (${item.note}): ${all((l) => l.cents)} cents, recorded at ${all((l) => l.level.toFixed(1))} dB, now ${all((l) => l.db.toFixed(1))}, ${all((l) => (l.sound.length / 2 / RATE).toFixed(1))} s`);
}
const peak = Math.max(...built.flatMap(({ layers }) => layers.map((l) => peakOf(l.sound))));
console.log(`highest peak ${(20 * Math.log10(peak)).toFixed(1)} dBFS`);

rmSync(out, { recursive: true, force: true });
mkdirSync(out, { recursive: true });
const notes = {};
let count = 0;
let seconds = 0;
for (const { note, layers } of built) {
  const name = noteName(note);
  notes[note] = {
    name,
    layers: layers.map(({ sound, db }, i) => {
      const sample = `${name.replace('#', 's')}-${i + 1}.ogg`;
      run(bytes(sound), ['-y', '-f', 'f32le', '-ar', String(RATE), '-ac', '2', '-i', '-', '-c:a', 'libopus', '-b:a', `${bitrate}k`, join(out, sample)]);
      count++;
      seconds += sound.length / 2 / RATE;
      return { lo: i === 0 ? 1 : LAYERS[i - 1].hi + 1, hi: LAYERS[i].hi, db: Math.round(db * 10) / 10, samples: [sample] };
    }),
  };
}

const kit = {
  format: 1,
  id: ID,
  version: '1.0.0',
  instrument: 'trumpet',
  name: 'Trumpet (VSCO 2 CE)',
  label: { it: 'Tromba aperta senza vibrato · VSCO', en: 'Open trumpet without vibrato · VSCO' },
  summary: { it: 'Tromba aperta senza vibrato, ripresa in sala: morbida, più piena nel forte', en: 'Open trumpet without vibrato, recorded in a room: soft and breathy, fuller when played loud' },
  description: 'Open trumpet without vibrato, recorded in a room: soft and breathy, fuller when played loud',
  source: 'VS Chamber Orchestra: Community Edition (Versilian Studios), Trumpet sustain without vibrato',
  url: 'https://github.com/sgossner/VSCO-2-CE',
  license: 'CC0-1.0',
  mix: `notes tuned, cut before the breath of the attack, at most ${MAX} s, volume set by the velocity and evened out between the notes; Ogg Opus stereo ${bitrate} kbps`,
  sampleRate: RATE,
  pitched: true,
  range: RANGE,
  release: RELEASE,
  notes,
};
writeFileSync(join(out, 'kit.json'), JSON.stringify(kit, null, 1));
copyFileSync(join(folder, 'LICENSE'), join(out, 'LICENSE'));
console.log(`instrument written to ${out} (${count} files, ${Math.round(seconds)} s)`);
