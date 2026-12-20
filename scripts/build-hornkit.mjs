// Builds the trombone (public/instruments/trombone/olds/) or the tenor sax (public/instruments/sax/vcsl-tenor/) of the app, the
// rest of a horn section with the VSCO trumpet. Both libraries are CC0 and recorded in a room, without vibrato:
//   trombone  VSCO 2 CE (Versilian Studios Chamber Orchestra, Community Edition), Brass/OldTrombone/Sustain: a 1950s Olds
//             Super, 16 notes from F2 to G4, five dynamics (v1..v5) of which three are used, some with two takes;
//   sax       VCSL (Versilian Community Sample Library), Tenor Saxophone/Non-Vibrato: 23 notes a whole tone apart from
//             Ab2 to E6, two dynamics (vl2, vl3).
// The file names of both are an octave low (C3 is the middle C). The notes are tuned, cut from just before the breath of the
// attack, brought to the volume of their velocity and encoded in Ogg Opus (stereo) with a kit.json of a pitched
// instrument (one note at a time).
//
//   node scripts/build-hornkit.mjs trombone <VSCO-2-CE folder> [--max 10] [--bitrate 96] [--ffmpeg path]
//   node scripts/build-hornkit.mjs sax <VCSL folder> [--max 10] [--bitrate 96] [--ffmpeg path]
//
// The libraries are not in the repository: the folder is a copy of https://github.com/sgossner/VSCO-2-CE or
// https://github.com/sgossner/VCSL (or a folder with its LICENSE and the folder of the samples).
import { spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const RATE = 48000;
const NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
const noteName = (note) => `${NAMES[note % 12]}${Math.floor(note / 12) - 1}`;
const noteNumber = (name) => {
  const [, letter, octave] = /^([A-G]#?)(-?\d)$/.exec(name);
  return NAMES.indexOf(letter) + 12 * (Number(octave) + 1);
};

/**
 * The two instruments. `file` reads note name, layer and take from a file name; `layers` are the dynamics used, from the
 * softest, with the highest velocity of each and the dynamics that stand in for it where a note lacks it (`alt`); `takes`
 * how many takes of a layer to alternate.
 */
const INSTRUMENTS = {
  trombone: {
    id: 'olds',
    folder: 'Brass/OldTrombone/Sustain',
    file: /^Trombone_Sustain_([A-G]#?\d)_(v\d)_(\d+)\.wav$/,
    // v1 soft and round, v3 full, v5 loud and brassy (short: 3-4 s); v2 and v4 only where a note lacks those (G4)
    layers: [
      { tag: 'v1', hi: 70, alt: ['v2'] },
      { tag: 'v3', hi: 105, alt: ['v2', 'v4'] },
      { tag: 'v5', hi: 127, alt: ['v4'] },
    ],
    takes: 1,
    // E2 to Bb4: a semitone under the lowest sample, a minor third over the highest
    range: { lo: 40, hi: 70 },
    kit: {
      name: 'Trombone (VSCO 2 CE)',
      label: { it: 'Trombone tenore · VSCO', en: 'Tenor trombone · VSCO' },
      summary: { it: 'Trombone tenore (Olds Super anni ’50) ripreso in sala: rotondo nel piano, squillante nel forte', en: 'Tenor trombone (1950s Olds Super) recorded in a room: round when soft, brassy when loud' },
      description: 'Tenor trombone (1950s Olds Super) recorded in a room: round when soft, brassy when loud',
      source: 'VS Chamber Orchestra: Community Edition (Versilian Studios), Old Trombone (Olds Super) sustain',
      url: 'https://github.com/sgossner/VSCO-2-CE',
    },
  },
  sax: {
    id: 'vcsl-tenor',
    folder: 'Aerophones/Reed Aerophones/Tenor Saxophone/Non-Vibrato',
    file: /^BrettTenor_NV_Main_([A-G]#?\d)_(vl\d)_rr(\d+)\.wav$/,
    layers: [
      { tag: 'vl2', hi: 100 },
      { tag: 'vl3', hi: 127 },
    ],
    takes: 1,
    // Ab2 to E6: the samples, the top ones altissimo
    range: { lo: 44, hi: 88 },
    kit: {
      name: 'Tenor sax (VCSL)',
      label: { it: 'Sax tenore senza vibrato · VCSL', en: 'Tenor sax without vibrato · VCSL' },
      summary: { it: 'Sax tenore senza vibrato, ripreso in sala: caldo e un po’ soffiato, più aspro nel forte', en: 'Tenor sax without vibrato, recorded in a room: warm and a little breathy, edgier when played loud' },
      description: 'Tenor sax without vibrato, recorded in a room: warm and a little breathy, edgier when played loud',
      source: 'Versilian Community Sample Library (VCSL), Tenor Saxophone, non-vibrato',
      url: 'https://github.com/sgossner/VCSL',
    },
  },
};

/** Volume of a velocity compared to 127 (dB), as for the piano: the gain grows with its power of 1.6. */
const velocityDb = (vel) => 32 * Math.log10(vel / 127);
/** Stretch of a note its volume is measured over (s): past the attack, where it speaks. */
const BODY = { from: 0.1, to: 1.1 };
/** Volume of the median note at velocity 127 (dBFS): as the trumpets, so the section is balanced. */
const LEVEL = -17;
/** How much of the difference in volume between the notes is evened out. */
const EVENNESS = 0.7;
/** Highest peak of a note (dBFS): the loud low trombone notes start with a blast well over it, a limiter takes it off. */
const CEILING = -1;
/** Fade (s) of a note when it ends: as the VSCO trumpet, the room rings. */
const RELEASE = 0.1;

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2);
const option = (name, fallback) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 ? args[i + 1] : fallback;
};
const [type, folder] = args.filter((a, i) => !a.startsWith('--') && !args[i - 1]?.startsWith('--'));
const spec = INSTRUMENTS[type];
const samples = spec && folder && join(folder, spec.folder);
if (!spec || !existsSync(samples) || !existsSync(join(folder, 'LICENSE'))) {
  console.error('usage: node scripts/build-hornkit.mjs trombone|sax <folder of VSCO-2-CE or VCSL, with LICENSE and the samples> [--max 10] [--bitrate 96] [--ffmpeg path]');
  process.exit(1);
}
const ffmpeg = option('ffmpeg', existsSync(join(root, 'tools/ffmpeg/bin/ffmpeg.exe')) ? join(root, 'tools/ffmpeg/bin/ffmpeg.exe') : 'ffmpeg');
const bitrate = Number(option('bitrate', '96'));
/** Longest note (s): the soft notes last up to 14 s, the end fades out over the last 1.5 s. */
const MAX = Number(option('max', '10'));
const out = join(root, 'public/instruments', type, spec.id);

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

/**
 * Pitch at a sample near `note` (within a semitone), as a MIDI note with decimals; undefined when not clear. The search
 * stays around the note of the file name: some low notes have a weak fundamental and a free search finds an octave above.
 */
function pitchAt(data, at, note) {
  const window = 2048;
  const lagOf = (n) => RATE / (440 * 2 ** ((n - 69) / 12));
  const [lo, hi] = [Math.floor(lagOf(note + 1)), Math.ceil(lagOf(note - 1))];
  const diff = (lag) => {
    let sum = 0;
    let energy = 0;
    for (let i = 0; i < window; i++) {
      sum += (data[at + i] - data[at + i + lag]) ** 2;
      energy += data[at + i] ** 2 + data[at + i + lag] ** 2;
    }
    return sum / (energy || 1);
  };
  let best = lo;
  const values = new Map();
  for (let lag = lo - 1; lag <= hi + 1; lag++) values.set(lag, diff(lag));
  for (let lag = lo; lag <= hi; lag++) if (values.get(lag) < values.get(best)) best = lag;
  if (values.get(best) > 0.1) return undefined;
  const [a, b, c] = [values.get(best - 1), values.get(best), values.get(best + 1)];
  const period = best + (a - c) / (2 * (a - 2 * b + c) || 1);
  return 69 + 12 * Math.log2(RATE / period / 440);
}

/** Pitch of a note: the median over 1.2 s after the attack. */
function pitchOf(data, note) {
  const start = data.findIndex((v) => Math.abs(v) >= peakOf(data) * 0.01);
  const values = Array.from({ length: 24 }, (_, i) => pitchAt(data, start + Math.round((0.3 + (1.2 * i) / 24) * RATE), note)).filter((v) => v !== undefined);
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

/** Note → dynamic (tag) → its takes. */
const sampled = new Map();
const wanted = new Set(spec.layers.flatMap((l) => [l.tag, ...(l.alt ?? [])]));
for (const f of readdirSync(samples).sort()) {
  const match = spec.file.exec(f);
  if (!match) continue;
  const [, name, tag, take] = match;
  if (!wanted.has(tag) || Number(take) > spec.takes) continue;
  // the file names are an octave low
  const note = noteNumber(name) + 12;
  const stereo = run(undefined, ['-i', join(samples, f), '-f', 'f32le', '-ac', '2', '-ar', String(RATE), '-']);
  const pitch = pitchOf(mono(stereo), note);
  if (pitch === undefined) throw new Error(`${f}: no clear pitch near ${noteName(note)}`);
  // in tune: read at a slightly different rate
  const rate = Math.round(RATE * 2 ** ((note - pitch) / 12));
  const sound = trim(run(bytes(stereo), ['-f', 'f32le', '-ar', String(rate), '-ac', '2', '-i', '-', '-ar', String(RATE), '-f', 'f32le', '-']));
  if (!sampled.has(note)) sampled.set(note, new Map());
  const tags = sampled.get(note);
  if (!tags.has(tag)) tags.set(tag, []);
  tags.get(tag).push({ sound, cents: Math.round((pitch - note) * 100), level: rmsDb(sound, 2 * BODY.from * RATE, 2 * BODY.to * RATE) });
}

// a note without a layer takes the first of its stand-ins it has; the levels of the usual steps come from the real ones
const built = [...sampled.entries()]
  .sort((a, b) => a[0] - b[0])
  .map(([note, tags]) => {
    const layers = spec.layers.map((l) => tags.get(l.tag) ?? l.alt?.map((t) => tags.get(t)).find(Boolean));
    const missing = spec.layers.filter((_, i) => !layers[i]).map((l) => l.tag);
    if (missing.length) throw new Error(`${noteName(note)}: no ${missing.join(', ')} nor a stand-in`);
    // a stand-in used by two layers: each its own copy, set to its own volume
    return { note, layers: layers.map((takes) => takes.map((t) => ({ ...t, sound: t.sound.slice() }))), borrowed: spec.layers.map((l) => !tags.has(l.tag)) };
  });
if (!built.length) throw new Error(`no samples in ${samples}`);

// each layer at the volume of its velocity, the same steps for every note; the natural differences between the notes reduced
const levelOf = (takes) => mean(takes.map((t) => t.level));
const usual = spec.layers.map((_, i) => median(built.filter((b) => !b.borrowed[i]).map(({ layers }) => levelOf(layers[i]))));
for (const item of built) {
  const own = mean(item.layers.flatMap((takes, i) => (item.borrowed[i] ? [] : [levelOf(takes) - usual[i]]))) * (1 - EVENNESS);
  item.layers.forEach((takes, i) => {
    const db = LEVEL + velocityDb(spec.layers[i].hi) + own;
    for (const take of takes) {
      const gain = 10 ** ((db - take.level) / 20);
      for (let k = 0; k < take.sound.length; k++) take.sound[k] *= gain;
      // only the peaks of the attack go: the body, that sets the volume, stays as it is
      if (peakOf(take.sound) > 10 ** (CEILING / 20)) {
        const limit = `alimiter=limit=${10 ** ((CEILING - 0.3) / 20)}:attack=1:release=60:level=disabled:latency=1`;
        take.sound = run(bytes(take.sound), ['-f', 'f32le', '-ar', String(RATE), '-ac', '2', '-i', '-', '-af', limit, '-f', 'f32le', '-']);
        take.limited = true;
      }
    }
    takes.db = db;
  });
  const all = (f) => item.layers.map(f).join('/');
  console.log(
    `${noteName(item.note)} (${item.note}): ${all((t) => t.map((x) => x.cents).join(','))} cents, recorded at ${all((t) => t.map((x) => x.level.toFixed(1)).join(','))} dB, now ${all((t) => t.db.toFixed(1))}, ${all((t) => t.map((x) => (x.sound.length / 2 / RATE).toFixed(1)).join(','))} s${item.borrowed.some(Boolean) ? ' (a layer borrowed)' : ''}${item.layers.some((t) => t.some((x) => x.limited)) ? ' (peaks limited)' : ''}`,
  );
}
const peak = Math.max(...built.flatMap(({ layers }) => layers.flatMap((takes) => takes.map((t) => peakOf(t.sound)))));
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
    layers: layers.map((takes, i) => ({
      lo: i === 0 ? 1 : spec.layers[i - 1].hi + 1,
      hi: spec.layers[i].hi,
      db: Math.round(takes.db * 10) / 10,
      samples: takes.map(({ sound }, k) => {
        const sample = `${name.replace('#', 's')}-${i + 1}${takes.length > 1 ? String.fromCharCode(97 + k) : ''}.ogg`;
        run(bytes(sound), ['-y', '-f', 'f32le', '-ar', String(RATE), '-ac', '2', '-i', '-', '-c:a', 'libopus', '-b:a', `${bitrate}k`, join(out, sample)]);
        count++;
        seconds += sound.length / 2 / RATE;
        return sample;
      }),
    })),
  };
}

const kit = {
  format: 1,
  id: spec.id,
  version: '1.0.0',
  instrument: type,
  ...spec.kit,
  license: 'CC0-1.0',
  mix: `notes tuned, cut before the breath of the attack, at most ${MAX} s, volume set by the velocity and evened out between the notes, peaks of the attack limited to ${CEILING} dBFS; Ogg Opus stereo ${bitrate} kbps`,
  sampleRate: RATE,
  pitched: true,
  range: spec.range,
  release: RELEASE,
  notes,
};
writeFileSync(join(out, 'kit.json'), JSON.stringify(kit, null, 1));
copyFileSync(join(folder, 'LICENSE'), join(out, 'LICENSE'));
console.log(`instrument written to ${out} (${count} files, ${Math.round(seconds)} s)`);
