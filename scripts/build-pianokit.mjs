// Builds the piano of the app (public/instruments/piano/steinway/) from the notes of the Steinway B of the Versilian
// Community Sample Library (VCSL, CC0): 42 notes, one per whole tone from A#0 to G#7, with three dynamics. The samples
// were recorded at about the same level whatever the dynamics: here each layer gets the volume of its velocity,
// half of the unevenness between the notes is taken away, and the sounds are trimmed and encoded in Ogg Opus with a
// kit.json of a pitched, polyphonic instrument (the notes in between play the nearest one at another speed).
//
//   node scripts/build-pianokit.mjs <folder> [--max 10] [--bitrate 96] [--ffmpeg path]
//
// The library is not in the repository: https://github.com/sgossner/VCSL. <folder> is a copy of it or just a folder
// with its LICENSE and the files of "Chordophones/Zithers/Grand Piano, Steinway B/NoSus" (515 MB), where the "#" of
// the names may be an "s".
import { spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const RATE = 48000;
const CHANNELS = 2;
const STEPS = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };
const NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
const noteName = (note) => `${NAMES[note % 12]}${Math.floor(note / 12) - 1}`;

const ID = 'steinway';
const SAMPLES = 'Chordophones/Zithers/Grand Piano, Steinway B/NoSus';
const FILE = /^JHPiano_NoSus_Close_([A-G])([#s]?)(\d)_vl([234])_rr1\.wav$/;
/** Highest velocity of each layer (vl2, vl3, vl4). */
const VELOCITIES = [58, 90, 127];
/** Volume of a velocity compared to 127 (dB): the gain grows with its power of 1.6. */
const velocityDb = (vel) => 32 * Math.log10(vel / 127);
/** Seconds after the attack the volume of a note is measured over. */
const BODY = 0.4;
/** Volume of the median note at velocity 127 (dBFS): a chord of five loud notes stays under 0 dBFS, next to the basses of the app. */
const LEVEL = -20;
/** How much of the difference in volume between the notes is evened out. */
const EVENNESS = 0.5;
/** Notes played: the 88 keys. */
const RANGE = { lo: 21, hi: 108 };
/** Fade (s) of a note when its key is released: the damper on the strings. */
const RELEASE = 0.25;

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2);
const option = (name, fallback) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 ? args[i + 1] : fallback;
};
const [folder] = args.filter((a, i) => !a.startsWith('--') && !args[i - 1]?.startsWith('--'));
const samples = folder && (existsSync(join(folder, SAMPLES)) ? join(folder, SAMPLES) : folder);
if (!samples || !existsSync(join(folder, 'LICENSE')) || !readdirSync(samples).some((f) => FILE.test(f))) {
  console.error('usage: node scripts/build-pianokit.mjs <VCSL folder> [--max 10] [--bitrate 96] [--ffmpeg path]');
  process.exit(1);
}
const ffmpeg = option('ffmpeg', existsSync(join(root, 'tools/ffmpeg/bin/ffmpeg.exe')) ? join(root, 'tools/ffmpeg/bin/ffmpeg.exe') : 'ffmpeg');
const maxLength = Number(option('max', '10'));
const bitrate = Number(option('bitrate', '96'));
const out = join(root, 'public/instruments/piano', ID);

// --- audio (interleaved stereo) ----------------------------------------------------------------

const median = (values) => [...values].sort((a, b) => a - b)[Math.floor((values.length - 1) / 2)];
const mean = (values) => values.reduce((a, b) => a + b, 0) / values.length;
const peakOf = (data) => data.reduce((peak, v) => Math.max(peak, Math.abs(v)), 0);

/** Stereo float samples of a file at RATE, without the rumble under the lowest note. */
function decode(path) {
  const r = spawnSync(ffmpeg, ['-v', 'error', '-i', path, '-af', 'highpass=f=20', '-f', 'f32le', '-ac', String(CHANNELS), '-ar', String(RATE), '-'], { maxBuffer: 1 << 30 });
  if (r.status !== 0) throw new Error(`ffmpeg failed on ${path}: ${r.stderr}`);
  return new Float32Array(new Uint8Array(r.stdout).buffer);
}

/** A note without the silence before the attack, trimmed where it falls 55 dB below its peak (at most `max` s) with a fade. */
function trim(data, max) {
  const peak = peakOf(data);
  const frame = (i) => Math.floor(i / CHANNELS);
  const lead = Math.round(0.001 * RATE);
  const start = Math.max(0, frame(data.findIndex((v) => Math.abs(v) >= peak * 10 ** (-32 / 20))) - lead);
  const floor = peak * 10 ** (-55 / 20);
  let last = data.length;
  while (last > 0 && Math.abs(data[last - 1]) < floor) last--;
  const end = frame(last);
  const cut = Math.min(end + Math.round(0.02 * RATE), start + Math.round(max * RATE), data.length / CHANNELS);
  const sound = data.slice(start * CHANNELS, cut * CHANNELS);
  const length = cut - start;
  // a note cut while it still sounds fades slowly, as if it decayed a little sooner
  const fade = Math.min(length, Math.round((cut < end ? 2 : 0.03) * RATE));
  for (let i = 0; i < length; i++) {
    const left = length - 1 - i;
    const gain = Math.min(start && i < lead ? i / lead : 1, left < fade ? left / fade : 1);
    for (let c = 0; c < CHANNELS; c++) sound[i * CHANNELS + c] *= gain;
  }
  return sound;
}

/** RMS in dBFS of the first `seconds` of a sound. */
function rmsDb(data, seconds) {
  const n = Math.min(data.length, Math.round(seconds * RATE) * CHANNELS);
  let sum = 0;
  for (let i = 0; i < n; i++) sum += data[i] * data[i];
  return 10 * Math.log10(sum / Math.max(1, n) + 1e-12);
}

function amplify(data, db) {
  const gain = 10 ** (db / 20);
  for (let i = 0; i < data.length; i++) data[i] *= gain;
}

function encode(data, path) {
  const r = spawnSync(ffmpeg, ['-v', 'error', '-y', '-f', 'f32le', '-ar', String(RATE), '-ac', String(CHANNELS), '-i', '-', '-c:a', 'libopus', '-b:a', `${bitrate}k`, path], {
    input: Buffer.from(data.buffer, data.byteOffset, data.byteLength),
    maxBuffer: 1 << 26,
  });
  if (r.status !== 0) throw new Error(`ffmpeg failed encoding ${path}: ${r.stderr}`);
}

// --- build -------------------------------------------------------------------------------------

/** Sampled note → its layers, from the softest. */
const roots = new Map();
for (const file of readdirSync(samples).sort()) {
  const m = FILE.exec(file);
  if (!m) continue;
  const note = STEPS[m[1]] + (m[2] ? 1 : 0) + 12 * (Number(m[3]) + 1);
  if (!roots.has(note)) roots.set(note, []);
  roots.get(note)[Number(m[4]) - 2] = trim(decode(join(samples, file)), maxLength);
}
const built = [...roots.entries()].sort((a, b) => a[0] - b[0]).map(([note, layers]) => {
  if (VELOCITIES.some((_, i) => !layers[i])) throw new Error(`${noteName(note)}: a dynamics is missing in ${samples}`);
  return { note, layers, levels: layers.map((s) => rmsDb(s, BODY)) };
});

// each layer at the volume of its velocity, the same steps for every note; the natural differences between the notes halved
const usual = VELOCITIES.map((_, i) => median(built.map(({ levels }) => levels[i])));
for (const item of built) {
  const own = mean(item.levels.map((level, i) => level - usual[i])) * (1 - EVENNESS);
  item.db = VELOCITIES.map((vel) => LEVEL + velocityDb(vel) + own);
  item.layers.forEach((s, i) => amplify(s, item.db[i] - item.levels[i]));
  const seconds = item.layers.map((s) => (s.length / CHANNELS / RATE).toFixed(1));
  console.log(`${noteName(item.note)} (${item.note}): recorded at ${item.levels.map((l) => l.toFixed(1)).join('/')} dB, now ${item.db.map((l) => l.toFixed(1)).join('/')}, ${seconds.join('/')} s`);
}
console.log(`highest peak ${(20 * Math.log10(Math.max(...built.flatMap(({ layers }) => layers.map(peakOf))))).toFixed(1)} dBFS`);

rmSync(out, { recursive: true, force: true });
mkdirSync(out, { recursive: true });
const notes = {};
let files = 0;
let seconds = 0;
for (const { note, layers, db } of built) {
  const name = noteName(note);
  notes[note] = {
    name,
    layers: layers.map((sound, i) => {
      const file = `${name.replace('#', 's')}-${i + 1}.ogg`;
      encode(sound, join(out, file));
      files++;
      seconds += sound.length / CHANNELS / RATE;
      return { lo: i === 0 ? 1 : VELOCITIES[i - 1] + 1, hi: VELOCITIES[i], db: Math.round(db[i] * 10) / 10, samples: [file] };
    }),
  };
}

const kit = {
  format: 1,
  id: ID,
  version: '1.0.0',
  instrument: 'piano',
  name: 'Steinway B (VCSL)',
  label: { it: 'Pianoforte a coda · Steinway B', en: 'Grand piano · Steinway B' },
  summary: { it: 'Pianoforte a coda: chiaro ma caldo, ricco di armonici', en: 'Grand piano: clear but warm, rich in harmonics' },
  description: 'Grand piano: clear but warm, rich in harmonics',
  source: 'Versilian Community Sample Library (VCSL), Grand Piano, Steinway B',
  url: 'https://github.com/sgossner/VCSL',
  license: 'CC0-1.0',
  mix: `notes without pedal, volume set by the velocity and evened out between the notes; Ogg Opus stereo ${bitrate} kbps`,
  sampleRate: RATE,
  pitched: true,
  polyphonic: true,
  range: RANGE,
  release: RELEASE,
  notes,
};
writeFileSync(join(out, 'kit.json'), JSON.stringify(kit, null, 1));
copyFileSync(join(folder, 'LICENSE'), join(out, 'LICENSE'));
console.log(`instrument written to ${out} (${files} files, ${Math.round(seconds)} s)`);
