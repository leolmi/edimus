// Builds the electric bass kit (kits/bass/growly/, downloadable from the catalog) from the SFZ release of Growlybass
// (CC0, Karoryfer Samples): the sustained notes of the "clean" mapping (a Squier Jazz Bass recorded
// direct, sampled every three semitones) with fewer velocity layers and round robins, the tails trimmed,
// encoded in Ogg Opus with a kit.json of a pitched instrument (the notes between the sampled ones are
// played by changing the speed of the nearest one).
//
//   node scripts/build-basskit.mjs <Growlybass folder> [--layers 4] [--rr 2] [--max 5] [--bitrate 64] [--ffmpeg path]
//
// The source library is not in the repository (160 MB): download it from
// https://github.com/sfzinstruments/karoryfer.growlybass/releases and extract it anywhere.
import { spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2);
const option = (name, fallback) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 ? args[i + 1] : fallback;
};
const library = args.find((a, i) => !a.startsWith('--') && !args[i - 1]?.startsWith('--'));
if (!library || !existsSync(join(library, 'growlybass_clean.sfz'))) {
  console.error('usage: node scripts/build-basskit.mjs <Growlybass folder> [--layers 4] [--rr 2] [--max 5] [--bitrate 64] [--ffmpeg path]');
  process.exit(1);
}
const ffmpeg = option('ffmpeg', existsSync(join(root, 'tools/ffmpeg/bin/ffmpeg.exe')) ? join(root, 'tools/ffmpeg/bin/ffmpeg.exe') : 'ffmpeg');
const layerCount = Number(option('layers', '4'));
const rrCount = Number(option('rr', '2'));
const maxLength = Number(option('max', '5'));
const bitrate = Number(option('bitrate', '64'));
const out = join(root, 'kits/bass/growly');
const RATE = 48000;
/** The SFZ maps the bass an octave up (as written for bass): the samples sound 12 semitones lower. */
const OCTAVE_UP = 12;
/** Notes played (sounding pitch): from A0, below the low C# of the detuned E string, to G4. */
const RANGE = { lo: 21, hi: 67 };
/** Fade (s) of a note when it is released. */
const RELEASE = 0.06;

const NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
const noteName = (note) => `${NAMES[note % 12]}${Math.floor(note / 12) - 1}`;

// --- SFZ ---------------------------------------------------------------------------------------

/** Regions of the clean mapping with the opcodes of their group. */
function readRegions(file) {
  const regions = [];
  let group = {};
  let region = null;
  const flush = () => {
    if (region) regions.push({ ...group, ...region });
    region = null;
  };
  for (const raw of readFileSync(join(library, file), 'utf8').split(/\r?\n/)) {
    const line = raw.replace(/\/\/.*$/, '').trim();
    if (!line) continue;
    if (line === '<group>') {
      flush();
      group = {};
      continue;
    }
    if (line === '<region>') {
      flush();
      region = {};
      continue;
    }
    const m = /^(\w+)=(.+)$/.exec(line);
    if (m) (region ?? group)[m[1]] = m[2].trim();
  }
  flush();
  return regions;
}

/** Sampled note (sounding) → velocity layers → round robins (file paths). */
const roots = new Map();
for (const r of readRegions('growlybass_clean.sfz')) {
  if (!r.sample?.startsWith('sustain')) continue;
  // the group of C4 lacks pitch_keycenter: the middle of its keys
  const center = Number(r.pitch_keycenter ?? Math.round((Number(r.lokey) + Number(r.hikey)) / 2));
  const note = center - OCTAVE_UP;
  const hi = Number(r.hivel ?? 127);
  const rr = Math.round(Number(r.lorand ?? 0) * 4);
  if (!roots.has(note)) roots.set(note, new Map());
  const layers = roots.get(note);
  if (!layers.has(hi)) layers.set(hi, []);
  layers.get(hi)[rr] = join(library, r.sample.replace(/\\/g, '/'));
}

/** Evenly spread choice of n items, the first and the last included. */
const spread = (items, n) =>
  items.length <= n ? items : Array.from({ length: n }, (_, i) => items[Math.round((i * (items.length - 1)) / Math.max(1, n - 1))]);

// --- audio -------------------------------------------------------------------------------------

/** Mono float samples of a file at RATE. */
function decode(path) {
  const r = spawnSync(ffmpeg, ['-v', 'error', '-i', path, '-f', 'f32le', '-ac', '1', '-ar', String(RATE), '-'], { maxBuffer: 1 << 30 });
  if (r.status !== 0) throw new Error(`ffmpeg failed on ${path}: ${r.stderr}`);
  return new Float32Array(new Uint8Array(r.stdout).buffer);
}

/** A note without the silence before the attack, trimmed where it falls 60 dB below its peak (at most `max` s) with a fade. */
function trim(data, max) {
  let peak = 0;
  for (const v of data) peak = Math.max(peak, Math.abs(v));
  // the attack: the first sample above -40 dB of the peak, a millisecond before it
  const threshold = peak * 10 ** (-40 / 20);
  let start = 0;
  while (start < data.length && Math.abs(data[start]) < threshold) start++;
  start = Math.max(0, start - Math.round(0.001 * RATE));
  const floor = peak * 10 ** (-60 / 20);
  let end = data.length;
  while (end > start && Math.abs(data[end - 1]) < floor) end--;
  const cut = Math.min(end + Math.round(0.02 * RATE), start + Math.round(max * RATE), data.length);
  const sound = data.slice(start, cut);
  const fade = Math.min(sound.length, Math.round((cut < end ? 0.4 : 0.02) * RATE));
  for (let f = 0; f < fade; f++) sound[sound.length - 1 - f] *= f / fade;
  return sound;
}

/** RMS in dBFS of the first 100 ms: how loud the note sounds. */
function attackDb(data) {
  const n = Math.min(data.length, Math.round(0.1 * RATE));
  let sum = 0;
  for (let i = 0; i < n; i++) sum += data[i] * data[i];
  return 10 * Math.log10(sum / Math.max(1, n) + 1e-12);
}

function encode(data, path) {
  const r = spawnSync(ffmpeg, ['-v', 'error', '-y', '-f', 'f32le', '-ar', String(RATE), '-ac', '1', '-i', '-', '-c:a', 'libopus', '-b:a', `${bitrate}k`, path], {
    input: Buffer.from(data.buffer, data.byteOffset, data.byteLength),
    maxBuffer: 1 << 26,
  });
  if (r.status !== 0) throw new Error(`ffmpeg failed encoding ${path}: ${r.stderr}`);
}

// --- build -------------------------------------------------------------------------------------

const built = [];
for (const note of [...roots.keys()].sort((a, b) => a - b)) {
  const all = [...roots.get(note).entries()].sort((a, b) => a[0] - b[0]);
  const kept = spread(all, layerCount);
  const layers = kept.map(([hi, files], i) => ({
    lo: i === 0 ? 1 : kept[i - 1][0] + 1,
    hi: i === kept.length - 1 ? 127 : hi,
    sounds: files.filter(Boolean).slice(0, rrCount).map((f) => trim(decode(f), maxLength)),
  }));
  built.push({ note, layers });
  console.log(`${noteName(note)} (${note}): ${layers.length} layers × ${layers[0].sounds.length} variants`);
}

// one gain for the whole instrument: the loudest note peaks at -1 dBFS
let peak = 0;
for (const { layers } of built) for (const l of layers) for (const s of l.sounds) for (const v of s) peak = Math.max(peak, Math.abs(v));
const gain = 10 ** (-1 / 20) / peak;

rmSync(out, { recursive: true, force: true });
mkdirSync(out, { recursive: true });
const notes = {};
for (const { note, layers } of built) {
  const name = noteName(note);
  notes[note] = {
    name,
    layers: layers.map((layer, li) => {
      const samples = layer.sounds.map((sound, vi) => {
        for (let i = 0; i < sound.length; i++) sound[i] *= gain;
        const file = `${name.replace('#', 's')}-${li + 1}-${vi + 1}.ogg`;
        encode(sound, join(out, file));
        return file;
      });
      const db = layer.sounds.reduce((sum, s) => sum + attackDb(s), 0) / layer.sounds.length;
      return { lo: layer.lo, hi: layer.hi, db: Math.round(db * 10) / 10, samples };
    }),
  };
}

const kit = {
  format: 1,
  id: 'growly',
  version: '1.0.0',
  instrument: 'bass',
  name: 'Growlybass',
  label: { it: 'Basso elettrico · Growlybass', en: 'Electric bass · Growlybass' },
  summary: { it: 'Squier Jazz Bass suonato con le dita, in presa diretta', en: 'Squier Jazz Bass, fingered, recorded direct' },
  description: 'Squier Jazz Bass, fingered, recorded direct',
  source: 'Growlybass 1.002 by Karoryfer Samples (Karoryfer Lecolds)',
  url: 'https://github.com/sfzinstruments/karoryfer.growlybass',
  license: 'CC0-1.0',
  mix: `sustained notes of the clean mapping; Ogg Opus mono ${bitrate} kbps`,
  sampleRate: RATE,
  pitched: true,
  range: RANGE,
  release: RELEASE,
  notes,
};
writeFileSync(join(out, 'kit.json'), JSON.stringify(kit, null, 1));
copyFileSync(join(library, 'LICENSE'), join(out, 'LICENSE'));

const size = spawnSync('du', ['-sh', out], { encoding: 'utf8' }).stdout?.split('\t')[0];
console.log(`instrument written to ${out}${size ? ` (${size})` : ''}`);
