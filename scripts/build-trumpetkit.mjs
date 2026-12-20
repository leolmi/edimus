// Builds the Iowa trumpet kit (kits/trumpet/iowa/, downloadable from the catalog) from the Bb trumpet of the University of Iowa
// Musical Instrument Samples: a Bach Stradivarius played with vibrato in an anechoic chamber, every semitone from
// E3 to D6 at three dynamics, each file a chromatic scale. The notes are cut out of the scales, tuned, warmed with an
// equalizer (recorded dry and close to the bell, the low and middle notes have a weak fundamental), brought to the
// volume of their velocity and encoded in Ogg Opus with a kit.json of a pitched instrument (one note at a time).
//
//   node scripts/build-trumpetkit.mjs <folder> [--bitrate 80] [--ffmpeg path]
//
// The samples are not in the repository: <folder> holds the 12 files Trumpet.vib.{pp,mf,ff}.{E3B3,C4B4,C5B5,C6D6}.aiff
// (83 MB) of https://theremin.music.uiowa.edu/MISBbtrumpet.html.
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const RATE = 48000;
const NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
const noteName = (note) => `${NAMES[note % 12]}${Math.floor(note / 12) - 1}`;

const ID = 'iowa';
const DYNAMICS = ['pp', 'mf', 'ff'];
/** Highest velocity of each dynamics. */
const VELOCITIES = [50, 80, 127];
/** The scales of the files, first and last note. */
const SCALES = { E3B3: [52, 59], C4B4: [60, 71], C5B5: [72, 83], C6D6: [84, 86] };
const file = (dynamics, scale) => `Trumpet.vib.${dynamics}.${scale}.aiff`;
/** The sound chosen by ear: body in the low middle, a little less brilliance. */
const EQ = 'highpass=f=90,bass=g=9:f=520:w=0.7:t=q,treble=g=-3:f=3000:w=0.7:t=q';
/** Volume of a velocity compared to 127 (dB), as for the piano: the gain grows with its power of 1.6. */
const velocityDb = (vel) => 32 * Math.log10(vel / 127);
/** Stretch of a note its volume is measured over (s): past the attack, where it speaks. */
const BODY = { from: 0.1, to: 1.1 };
/** Volume of the median note at velocity 127 (dBFS): in front of the piano and the basses of the app. */
const LEVEL = -17;
/** How much of the difference in volume between the notes is evened out (the high ones are much louder). */
const EVENNESS = 0.7;
/** Fade (s) of a note when it ends: also the join with the next one. */
const RELEASE = 0.07;

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2);
const option = (name, fallback) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 ? args[i + 1] : fallback;
};
const [folder] = args.filter((a, i) => !a.startsWith('--') && !args[i - 1]?.startsWith('--'));
const missing = folder ? DYNAMICS.flatMap((d) => Object.keys(SCALES).map((s) => file(d, s))).filter((f) => !existsSync(join(folder, f))) : [];
if (!folder || missing.length) {
  if (missing.length) console.error(`missing in ${folder}: ${missing.join(', ')}`);
  console.error('usage: node scripts/build-trumpetkit.mjs <folder of the Iowa files> [--bitrate 80] [--ffmpeg path]');
  process.exit(1);
}
const ffmpeg = option('ffmpeg', existsSync(join(root, 'tools/ffmpeg/bin/ffmpeg.exe')) ? join(root, 'tools/ffmpeg/bin/ffmpeg.exe') : 'ffmpeg');
const bitrate = Number(option('bitrate', '80'));
const out = join(root, 'kits/trumpet', ID);

// --- audio (mono) ------------------------------------------------------------------------------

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
const decode = (path) => run(undefined, ['-i', path, '-f', 'f32le', '-ac', '1', '-ar', String(RATE), '-']);

/** RMS in dBFS of `data[from, to)`. */
function rmsDb(data, from = 0, to = data.length) {
  const end = Math.min(to, data.length);
  let sum = 0;
  for (let i = Math.max(0, from); i < end; i++) sum += data[i] * data[i];
  return 10 * Math.log10(sum / Math.max(1, end - from) + 1e-12);
}

/** The notes of a scale: the stretches of at least 1.5 s standing out of the silence between them. */
function cutScale(data) {
  const hop = RATE / 100;
  const frames = Array.from({ length: Math.floor(data.length / hop) }, (_, i) => rmsDb(data, (i - 1) * hop, (i + 2) * hop));
  const floor = Math.max(...frames) - 38;
  const notes = [];
  let first = -1;
  let last = -1;
  const close = () => {
    if (first >= 0 && last - first > 150) notes.push(data.slice(Math.max(0, first - 4) * hop, (last + 12) * hop));
    first = -1;
  };
  frames.forEach((level, i) => {
    if (level > floor) {
      if (first < 0) first = i;
      last = i;
    } else if (first >= 0 && i - last > 25) close();
  });
  close();
  return notes;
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

/** Pitch of a note: the middle of the vibrato, over 1.6 s after the attack. */
function pitchOf(data) {
  const values = Array.from({ length: 24 }, (_, i) => pitchAt(data, Math.round((0.3 + (1.6 * i) / 24) * RATE))).filter((v) => v !== undefined);
  return values.length > 8 ? median(values) : undefined;
}

/** A note from just before its attack to where it fades out, with short fades at the ends. */
function trim(data) {
  const peak = peakOf(data);
  const start = Math.max(0, data.findIndex((v) => Math.abs(v) >= peak * 10 ** (-30 / 20)) - Math.round(0.002 * RATE));
  const floor = peak * 10 ** (-40 / 20);
  let end = data.length;
  while (end > 0 && Math.abs(data[end - 1]) < floor) end--;
  const sound = data.slice(start, Math.min(data.length, end + Math.round(0.02 * RATE)));
  const attack = Math.round(0.002 * RATE);
  const fade = Math.round(0.08 * RATE);
  for (let i = 0; i < attack; i++) sound[i] *= i / attack;
  for (let i = 0; i < fade; i++) sound[sound.length - 1 - i] *= i / fade;
  return sound;
}

// --- build -------------------------------------------------------------------------------------

/** Note → its layers, from the softest. */
const sampled = new Map();
DYNAMICS.forEach((dynamics, layer) => {
  for (const [scale, [lowest, highest]] of Object.entries(SCALES)) {
    const cuts = cutScale(decode(join(folder, file(dynamics, scale))));
    if (cuts.length !== highest - lowest + 1) throw new Error(`${file(dynamics, scale)}: ${cuts.length} notes found, ${highest - lowest + 1} expected`);
    cuts.forEach((cut, i) => {
      const note = lowest + i;
      const pitch = pitchOf(cut);
      if (pitch === undefined || Math.abs(pitch - note) > 0.6) throw new Error(`${file(dynamics, scale)}: ${noteName(note)} expected, pitch ${pitch?.toFixed(2)}`);
      // in tune: read at a slightly different rate
      const rate = Math.round(RATE * 2 ** ((note - pitch) / 12));
      const sound = trim(run(bytes(cut), ['-f', 'f32le', '-ar', String(rate), '-ac', '1', '-i', '-', '-af', EQ, '-ar', String(RATE), '-f', 'f32le', '-']));
      if (!sampled.has(note)) sampled.set(note, []);
      sampled.get(note)[layer] = { sound, cents: Math.round((pitch - note) * 100), level: rmsDb(sound, BODY.from * RATE, BODY.to * RATE) };
    });
  }
});
const built = [...sampled.entries()].sort((a, b) => a[0] - b[0]).map(([note, layers]) => ({ note, layers }));

// each layer at the volume of its velocity, the same steps for every note; the natural differences between the notes reduced
const usual = VELOCITIES.map((_, i) => median(built.map(({ layers }) => layers[i].level)));
for (const item of built) {
  const own = mean(item.layers.map(({ level }, i) => level - usual[i])) * (1 - EVENNESS);
  item.layers.forEach((layer, i) => {
    layer.db = LEVEL + velocityDb(VELOCITIES[i]) + own;
    const gain = 10 ** ((layer.db - layer.level) / 20);
    for (let k = 0; k < layer.sound.length; k++) layer.sound[k] *= gain;
  });
  const all = (f) => item.layers.map(f).join('/');
  console.log(`${noteName(item.note)} (${item.note}): ${all((l) => l.cents)} cents, recorded at ${all((l) => l.level.toFixed(1))} dB, now ${all((l) => l.db.toFixed(1))}, ${all((l) => (l.sound.length / RATE).toFixed(1))} s`);
}
const peak = Math.max(...built.flatMap(({ layers }) => layers.map((l) => peakOf(l.sound))));
console.log(`highest peak ${(20 * Math.log10(peak)).toFixed(1)} dBFS`);

rmSync(out, { recursive: true, force: true });
mkdirSync(out, { recursive: true });
const notes = {};
let files = 0;
let seconds = 0;
for (const { note, layers } of built) {
  const name = noteName(note);
  notes[note] = {
    name,
    layers: layers.map(({ sound, db }, i) => {
      const sample = `${name.replace('#', 's')}-${i + 1}.ogg`;
      run(bytes(sound), ['-y', '-f', 'f32le', '-ar', String(RATE), '-ac', '1', '-i', '-', '-c:a', 'libopus', '-b:a', `${bitrate}k`, join(out, sample)]);
      files++;
      seconds += sound.length / RATE;
      return { lo: i === 0 ? 1 : VELOCITIES[i - 1] + 1, hi: VELOCITIES[i], db: Math.round(db * 10) / 10, samples: [sample] };
    }),
  };
}

const kit = {
  format: 1,
  id: ID,
  version: '1.0.0',
  instrument: 'trumpet',
  name: 'Bb Trumpet (University of Iowa)',
  label: { it: 'Tromba calda con vibrato · Bach Stradivarius', en: 'Warm trumpet with vibrato · Bach Stradivarius' },
  summary: { it: 'Tromba solista (Bach Stradivarius) con un leggero vibrato: scura e calda', en: 'Solo trumpet (Bach Stradivarius) with a light vibrato: dark and warm' },
  description: 'Solo trumpet (Bach Stradivarius) with a light vibrato: dark, warm, full in the low and middle notes',
  source: 'University of Iowa Musical Instrument Samples, Bb Trumpet with vibrato (Aren Van Houzen, 2003)',
  url: 'https://theremin.music.uiowa.edu/MISBbtrumpet.html',
  license: 'Free use without restrictions',
  mix: `notes tuned, warmed with an equalizer, volume set by the velocity and evened out between the notes; Ogg Opus mono ${bitrate} kbps`,
  sampleRate: RATE,
  pitched: true,
  range: { lo: built[0].note, hi: built.at(-1).note },
  release: RELEASE,
  notes,
};
writeFileSync(join(out, 'kit.json'), JSON.stringify(kit, null, 1));
// the library has no license file: the terms are on its page
writeFileSync(
  join(out, 'LICENSE'),
  [
    'University of Iowa Musical Instrument Samples (MIS)',
    'Created by Lawrence Fritts, Electronic Music Studios, University of Iowa.',
    'Bb Trumpet (Bach 180S37 Stradivarius): Aren Van Houzen, recorded on May 16, 2003.',
    '',
    'Terms, from https://theremin.music.uiowa.edu/MIS.html: the recordings are freely available',
    'and "may be downloaded and used for any projects, without restrictions".',
    '',
    'Changed for edimus: cut into notes, tuned, equalized, brought to even volumes, encoded in Ogg Opus.',
    '',
  ].join('\n'),
);
console.log(`instrument written to ${out} (${files} files, ${Math.round(seconds)} s)`);
