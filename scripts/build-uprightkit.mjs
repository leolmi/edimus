// Builds a bass of the app (public/instruments/bass/<id>/ or kits/bass/<id>/) from the plucked notes of an SFZ library by
// Karoryfer Samples (CC0): the same 1958 Otto Rubner bass, played at normal volume with four dynamics (Meatbass)
// or very softly (Sneakybass), or an electric bass with flatwound strings (Swagbass, Pastabass) or without
// frets (from the wav files of extract-fretless.mjs). The samples are tuned, evened out in volume from note to note, trimmed and encoded
// in Ogg Opus with a kit.json of a pitched instrument (the notes between the sampled ones are played by changing
// the speed of the nearest one).
//
//   node scripts/build-uprightkit.mjs <id of LIBRARIES> <library folder> [--max 5] [--bitrate 64] [--out folder] [--ffmpeg path]
//
// The libraries are not in the repository; only the folder of the plucked samples and the LICENSE are needed:
//   https://github.com/sfzinstruments/karoryfer.meatbass    Samples/pizz  (122 MB)
//   https://github.com/sfzinstruments/karoryfer.sneakybass  Samples/pluck (143 MB)
//   https://github.com/sfzinstruments/karoryfer.swagbass    notes (161 MB)
//   https://github.com/sfzinstruments/karoryfer.pastabass   samples/fetuccine (131 MB)
import { spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const RATE = 48000;
const STEPS = { c: 0, db: 1, d: 2, eb: 3, e: 4, f: 5, gb: 6, g: 7, ab: 8, a: 9, bb: 10, b: 11 };
const NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
const noteName = (note) => `${NAMES[note % 12]}${Math.floor(note / 12) - 1}`;

/**
 * Libraries: files of the notes (name, octave, then the velocity layer when there is one), highest velocity of each
 * layer (`layers`: their names in the files, else numbers), peak of the kit (dBFS: with it the basses of the app sound equally loud on the same line).
 */
const LIBRARIES = {
  meatbass: {
    folder: 'Samples/pizz',
    // two of the four round robins are enough
    file: /^([a-g]b?)(\d)_vl(\d)_rr[12]\.wav$/,
    octave: 0,
    velocities: [32, 64, 96, 127],
    peak: -3.7,
    info: {
      name: 'Meatbass',
      label: { it: 'Contrabbasso caldo · Meatbass', en: 'Warm double bass · Meatbass' },
      summary: { it: 'Contrabbasso pizzicato: caldo, con un attacco chiaro', en: 'Double bass, plucked: warm, with a clear attack' },
      description: 'Double bass, plucked: warm, with a clear attack',
      source: 'Meatbass 1.001 by Karoryfer Samples (Karoryfer Lecolds)',
      url: 'https://github.com/sfzinstruments/karoryfer.meatbass',
    },
  },
  sneakybass: {
    folder: 'Samples/pluck',
    file: /^sneakybass_([a-g]b?)(\d)_pluck_rr\d\.wav$/,
    // the names are an octave up, as written for the bass
    octave: -1,
    velocities: [127],
    peak: -3.4,
    info: {
      name: 'Sneakybass',
      label: { it: 'Contrabbasso morbido · Sneakybass', en: 'Mellow double bass · Sneakybass' },
      summary: { it: 'Contrabbasso pizzicato piano: scuro e morbido, attacco più lento', en: 'Double bass, plucked very softly: dark and mellow, slower attack' },
      description: 'Double bass, plucked very softly: dark and mellow, slower attack',
      source: 'Sneakybass 1.000 by Karoryfer Samples (Karoryfer Lecolds)',
      url: 'https://github.com/sfzinstruments/karoryfer.sneakybass',
    },
  },
  swagbass: {
    folder: 'notes',
    file: /^([a-g]b?)(\d)_(p|f|fff)_rr[12]\.wav$/,
    // the names are an octave up, as written for the bass
    octave: -1,
    layers: ['p', 'f', 'fff'],
    velocities: [60, 100, 127],
    peak: 1.5,
    info: {
      name: 'Swagbass',
      label: { it: 'Basso elettrico morbido · Swagbass', en: 'Mellow electric bass · Swagbass' },
      summary: { it: 'Basso elettrico con corde lisce consumate: pieno e rotondo, pochi acuti', en: 'Electric bass with worn flatwound strings: full and round, little treble' },
      description: 'Electric bass with worn flatwound strings: full and round, little treble',
      source: 'Swagbass by Karoryfer Samples (Karoryfer Lecolds)',
      url: 'https://github.com/sfzinstruments/karoryfer.swagbass',
    },
  },
  pastabass: {
    folder: 'samples/fetuccine',
    file: /^([a-g]b?)(\d)_vl(\d)_rr[12]\.wav$/,
    // the names are an octave up, as written for the bass
    octave: -1,
    velocities: [47, 95, 120, 127],
    peak: -2.6,
    info: {
      name: 'Pastabass',
      label: { it: 'Basso elettrico a dita · Pastabass', en: 'Fingered electric bass · Pastabass' },
      summary: { it: 'Squier Bass VI con corde lisce, suonato con le dita: morbido ma definito', en: 'Squier Bass VI with flatwound strings, fingered: soft but defined' },
      description: 'Squier Bass VI with flatwound strings, fingered: soft but defined',
      source: 'Pastabass (fetuccine) by Karoryfer Samples, recorded by spacecoyote',
      url: 'https://github.com/sfzinstruments/karoryfer.pastabass',
    },
  },
  'fretless': {
    folder: 'notes',
    // written by extract-fretless.mjs
    file: /^([a-g]b?)(\d)_vl(\d)\.wav$/,
    octave: 0,
    velocities: [75, 108, 127],
    peak: -13.4,
    info: {
      name: 'Otto Fretless',
      label: { it: 'Basso fretless · Otto', en: 'Fretless bass · Otto' },
      summary: { it: 'Basso elettrico senza tasti: cantabile, attacco corposo che cresce con la forza', en: 'Fretless electric bass: singing, with a full attack that grows with the force' },
      description: 'Fretless electric bass: singing, with a full attack that grows with the force',
      source: "Otto's Fretlessbass SoundFont by C.W. Budde & Otto's Bass (1999)",
      url: 'https://musical-artifacts.com/artifacts/361',
      license: 'Public domain',
    },
  },
  'fretless-soft': {
    folder: 'notes',
    // written by extract-fretless.mjs
    file: /^([a-g]b?)(\d)_vl(\d)\.wav$/,
    octave: 0,
    velocities: [127],
    peak: -7,
    info: {
      name: 'LightCool Fretless',
      label: { it: 'Basso fretless morbido · LightCool', en: 'Soft fretless bass · LightCool' },
      summary: { it: 'Basso elettrico senza tasti, morbido e semplice', en: 'Fretless electric bass, soft and simple' },
      description: 'Fretless electric bass, soft and simple',
      source: "GM LightCool Fretless Bass by Mr Forfs, adapted by Mike77154",
      url: 'https://musical-artifacts.com/artifacts/5323',
      license: 'Public domain',
    },
  },
};
/** Notes played (sounding pitch), the same as the electric bass: changing bass never loses a note. */
const RANGE = { lo: 21, hi: 67 };
/** Highest peak of a sample (dBFS). */
const CEILING = -1;
/** Fade (s) of a note when it is released. */
const RELEASE = 0.08;
/** How much of the difference in volume between the notes is evened out, and its limits (dB). */
const EVENNESS = 0.7;
const MAX_CUT = 8;
const MAX_BOOST = 12;

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2);
const option = (name, fallback) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 ? args[i + 1] : fallback;
};
const [id, folder] = args.filter((a, i) => !a.startsWith('--') && !args[i - 1]?.startsWith('--'));
const library = LIBRARIES[id];
if (!library || !folder || !existsSync(join(folder, library.folder))) {
  console.error(`usage: node scripts/build-uprightkit.mjs ${Object.keys(LIBRARIES).join('|')} <library folder> [--max 5] [--bitrate 64] [--out folder] [--ffmpeg path]`);
  process.exit(1);
}
const ffmpeg = option('ffmpeg', existsSync(join(root, 'tools/ffmpeg/bin/ffmpeg.exe')) ? join(root, 'tools/ffmpeg/bin/ffmpeg.exe') : 'ffmpeg');
const maxLength = Number(option('max', '5'));
const bitrate = Number(option('bitrate', '64'));
// meatbass is shipped with the app, the others are downloaded from the catalog
const out = join(resolve(root, option('out', id === 'meatbass' ? 'public/instruments/bass' : 'kits/bass')), id);

// --- audio -------------------------------------------------------------------------------------

const median = (values) => [...values].sort((a, b) => a - b)[Math.floor((values.length - 1) / 2)];
const peakOf = (data) => data.reduce((peak, v) => Math.max(peak, Math.abs(v)), 0);

/** Mono float samples of a file at RATE, without the rumble under the lowest note. */
function decode(path) {
  const r = spawnSync(ffmpeg, ['-v', 'error', '-i', path, '-af', 'highpass=f=22', '-f', 'f32le', '-ac', '1', '-ar', String(RATE), '-'], { maxBuffer: 1 << 30 });
  if (r.status !== 0) throw new Error(`ffmpeg failed on ${path}: ${r.stderr}`);
  return new Float32Array(new Uint8Array(r.stdout).buffer);
}

/** Cents a sample is off its note: where the first harmonics are the strongest, in the second after the attack. */
function detune(data, note) {
  const peak = peakOf(data);
  const start = data.findIndex((v) => Math.abs(v) === peak) + Math.round(0.08 * RATE);
  const step = 12;
  const rate = RATE / step;
  const length = Math.min(Math.floor((data.length - start) / step), rate);
  const x = new Float64Array(length);
  for (let i = 0; i < length; i++) {
    let sum = 0;
    for (let j = 0; j < step; j++) sum += data[start + i * step + j];
    x[i] = (sum / step) * (0.5 - 0.5 * Math.cos((2 * Math.PI * i) / length));
  }
  const pitch = 440 * 2 ** ((note - 69) / 12);
  let best = { level: 0, cents: 0 };
  for (let cents = -90; cents <= 90; cents += 2) {
    let level = 0;
    for (let harmonic = 1; harmonic <= 6; harmonic++) {
      const w = (2 * Math.PI * harmonic * pitch * 2 ** (cents / 1200)) / rate;
      let re = 0;
      let im = 0;
      for (let i = 0; i < length; i++) {
        re += x[i] * Math.cos(w * i);
        im += x[i] * Math.sin(w * i);
      }
      level += Math.hypot(re, im);
    }
    if (level > best.level) best = { level, cents };
  }
  return best.cents;
}

/** The sample played at the speed that corrects `cents` (cubic interpolation). */
function retune(data, cents) {
  if (Math.abs(cents) < 1) return data;
  const speed = 2 ** (-cents / 1200);
  const sound = new Float32Array(Math.floor((data.length - 2) / speed));
  for (let i = 0; i < sound.length; i++) {
    const at = i * speed;
    const n = Math.floor(at);
    const f = at - n;
    const [a, b, c, d] = [data[n - 1] ?? 0, data[n], data[n + 1], data[n + 2] ?? 0];
    sound[i] = b + 0.5 * f * (c - a + f * (2 * a - 5 * b + 4 * c - d + f * (3 * (b - c) + d - a)));
  }
  return sound;
}

/** A note without the silence before the attack, trimmed where it falls 55 dB below its peak (at most `max` s) with a fade. */
function trim(data, max) {
  const peak = peakOf(data);
  // -32 dB: the fingers on the strings before the pluck would delay the note
  const threshold = peak * 10 ** (-32 / 20);
  const lead = Math.round(0.003 * RATE);
  const start = Math.max(0, data.findIndex((v) => Math.abs(v) >= threshold) - lead);
  const floor = peak * 10 ** (-55 / 20);
  let end = data.length;
  while (end > start && Math.abs(data[end - 1]) < floor) end--;
  const cut = Math.min(end + Math.round(0.02 * RATE), start + Math.round(max * RATE), data.length);
  const sound = data.slice(start, cut);
  for (let i = 0; i < lead && i < sound.length; i++) sound[i] *= i / lead;
  const fade = Math.min(sound.length, Math.round((cut < end ? 0.4 : 0.03) * RATE));
  for (let i = 0; i < fade; i++) sound[sound.length - 1 - i] *= i / fade;
  return sound;
}

/** RMS in dBFS of the first `seconds` of a sound. */
function rmsDb(data, seconds) {
  const n = Math.min(data.length, Math.round(seconds * RATE));
  let sum = 0;
  for (let i = 0; i < n; i++) sum += data[i] * data[i];
  return 10 * Math.log10(sum / Math.max(1, n) + 1e-12);
}

/** The peaks of an attack over the ceiling held back, the body as it is. */
function limit(data) {
  if (peakOf(data) <= 10 ** (CEILING / 20)) return data;
  const filter = `alimiter=limit=${10 ** ((CEILING - 0.3) / 20)}:attack=1:release=60:level=disabled:latency=1`;
  const r = spawnSync(ffmpeg, ['-v', 'error', '-f', 'f32le', '-ar', String(RATE), '-ac', '1', '-i', '-', '-af', filter, '-f', 'f32le', '-'], {
    input: Buffer.from(data.buffer, data.byteOffset, data.byteLength),
    maxBuffer: 1 << 26,
  });
  if (r.status !== 0) throw new Error(`ffmpeg failed limiting: ${r.stderr}`);
  return new Float32Array(new Uint8Array(r.stdout).buffer);
}

function amplify(data, db) {
  const gain = 10 ** (db / 20);
  for (let i = 0; i < data.length; i++) data[i] *= gain;
}

function encode(data, path) {
  const r = spawnSync(ffmpeg, ['-v', 'error', '-y', '-f', 'f32le', '-ar', String(RATE), '-ac', '1', '-i', '-', '-c:a', 'libopus', '-b:a', `${bitrate}k`, path], {
    input: Buffer.from(data.buffer, data.byteOffset, data.byteLength),
    maxBuffer: 1 << 26,
  });
  if (r.status !== 0) throw new Error(`ffmpeg failed encoding ${path}: ${r.stderr}`);
}

// --- build -------------------------------------------------------------------------------------

/** Sampled note (sounding) → velocity layers, from the softest → variants. */
const roots = new Map();
for (const file of readdirSync(join(folder, library.folder)).sort()) {
  const m = library.file.exec(file);
  if (!m) continue;
  const note = STEPS[m[1]] + 12 * (Number(m[2]) + 1 + library.octave);
  if (!roots.has(note)) roots.set(note, library.velocities.map(() => []));
  roots.get(note)[library.layers ? library.layers.indexOf(m[3]) : Number(m[3] ?? 1) - 1].push(decode(join(folder, library.folder, file)));
}
const built = [...roots.entries()].sort((a, b) => a[0] - b[0]).map(([note, layers]) => {
  const tuned = layers.map((sounds) => {
    // one correction for the variants: a single measure may be fooled by another string ringing
    const cents = median(sounds.map((s) => detune(s, note)));
    return { cents, sounds: sounds.map((s) => trim(retune(s, cents), maxLength)) };
  });
  return { note, cents: tuned.map((l) => l.cents), layers: tuned.map((l) => l.sounds) };
});

// the notes evened out on the loudest layer, towards the ones a bass line uses the most (E1-C3)
const bodyDb = ({ layers }) => median(layers.at(-1).map((s) => rmsDb(s, 0.4)));
const target = median(built.filter(({ note }) => note >= 28 && note <= 48).map(bodyDb));
for (const item of built) {
  const gain = Math.max(-MAX_CUT, Math.min(MAX_BOOST, EVENNESS * (target - bodyDb(item))));
  item.layers.flat().forEach((s) => amplify(s, gain));
  console.log(`${noteName(item.note)} (${item.note}): ${item.layers.length} layers × ${item.layers[0].length} variants, tuned by ${item.cents.map((c) => -c).join('/')} cents, ${gain.toFixed(1)} dB`);
}
// then one gain for the whole instrument
const peak = built.reduce((max, { layers }) => Math.max(max, ...layers.flat().map(peakOf)), 0);
built.forEach(({ layers }) => layers.flat().forEach((s) => amplify(s, library.peak - 20 * Math.log10(peak))));

rmSync(out, { recursive: true, force: true });
mkdirSync(out, { recursive: true });
const notes = {};
let files = 0;
for (const { note, layers } of built) {
  const name = noteName(note);
  notes[note] = {
    name,
    layers: layers.map((sounds, li) => ({
      lo: li === 0 ? 1 : library.velocities[li - 1] + 1,
      hi: library.velocities[li],
      db: Math.round((sounds.reduce((sum, s) => sum + rmsDb(s, 0.1), 0) / sounds.length) * 10) / 10,
      samples: sounds.map((sound, vi) => {
        const file = `${name.replace('#', 's')}-${li + 1}-${vi + 1}.ogg`;
        encode(limit(sound), join(out, file));
        files++;
        return file;
      }),
    })),
  };
}

const kit = {
  format: 1,
  id,
  version: '1.0.0',
  instrument: 'bass',
  license: 'CC0-1.0',
  ...library.info,
  mix: `plucked notes, tuned and evened out in volume; Ogg Opus mono ${bitrate} kbps`,
  sampleRate: RATE,
  pitched: true,
  range: RANGE,
  release: RELEASE,
  notes,
};
writeFileSync(join(out, 'kit.json'), JSON.stringify(kit, null, 1));
copyFileSync(join(folder, 'LICENSE'), join(out, 'LICENSE'));
console.log(`instrument written to ${out} (${files} files)`);
