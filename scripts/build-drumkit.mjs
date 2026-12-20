// Builds the drum kit of the app (public/instruments/drums/<id>/) from the SFZ release of
// Virtuosity Drums (CC0, Versilian Studios / Karoryfer Samples): the microphones of the default
// "full kit" program are mixed down to one stereo sample per hit, the velocity layers and round
// robins are thinned out, the tails trimmed, and everything is encoded in Ogg Opus with a kit.json
// describing notes (General MIDI), layers and choke groups.
//
//   node scripts/build-drumkit.mjs <Virtuosity_Drums folder> [--room 0.3] [--bitrate 128] [--ffmpeg path]
//
// The source library is not in the repository (1.1 GB): download it from
// https://versilian-studios.com/?p=694 and extract it anywhere.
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
if (!library || !existsSync(join(library, 'Programs'))) {
  console.error('usage: node scripts/build-drumkit.mjs <Virtuosity_Drums folder> [--room 0.3] [--bitrate 128] [--ffmpeg path]');
  process.exit(1);
}
const programs = join(library, 'Programs');
const ffmpeg = option('ffmpeg', existsSync(join(root, 'tools/ffmpeg/bin/ffmpeg.exe')) ? join(root, 'tools/ffmpeg/bin/ffmpeg.exe') : 'ffmpeg');
const roomGain = Number(option('room', '0'));
const bitrate = Number(option('bitrate', '128'));
const out = join(root, 'public/instruments/drums/virtuosity');
const RATE = 48000;

/**
 * Pieces of the kit: General MIDI note, short name (as in the MCP grid), key of the library
 * keymap, how many velocity layers and variants to keep, longest sample. `group`: voices that a
 * note of `chokes` silences (the closed hi-hat stops the open one).
 */
const PIECES = [
  { note: 36, name: 'kick', key: 'KICK_SNRIGHT_KEY', layers: 4, rr: 3, max: 2.5 },
  { note: 38, name: 'snare', key: 'SNARE_CENTER_KEY', layers: 7, rr: 2, max: 2.5 },
  { note: 40, name: 'rimshot', key: 'SNARE_RIMSHOT_KEY', layers: 4, rr: 2, max: 2.5 },
  { note: 37, name: 'rim', key: 'SNARE_CROSSSTICK_KEY', layers: 4, rr: 2, max: 1.5 },
  { note: 43, name: 'tomlo', key: 'LTOM_CENTER_KEY', layers: 5, rr: 2, max: 3.5 },
  { note: 48, name: 'tomhi', key: 'HTOM_CENTER_KEY', layers: 5, rr: 2, max: 3 },
  { note: 42, name: 'hh', key: 'HH_CLOSED_KEY', layers: 4, rr: 3, max: 1.5, chokes: ['hh'] },
  { note: 44, name: 'hhpedal', key: 'HH_PEDAL_KEY', layers: 3, rr: 2, max: 1.5, chokes: ['hh'] },
  { note: 46, name: 'hhopen', key: 'HH_OPEN_KEY', layers: 4, rr: 2, max: 5, group: 'hh' },
  { note: 51, name: 'ride', key: 'RIDE_RIDE_KEY', layers: 4, rr: 3, max: 6 },
  { note: 53, name: 'bell', key: 'RIDE_BELL_KEY', layers: 3, rr: 2, max: 6 },
  { note: 59, name: 'flatride', key: 'FLATRIDE_RIDE_KEY', layers: 3, rr: 2, max: 5 },
  { note: 55, name: 'splash', key: 'FLATRIDE_CRASH_KEY', layers: 3, rr: 1, max: 5 },
  { note: 49, name: 'crash', key: 'CRASH_CRASH_KEY', layers: 3, rr: 2, max: 6 },
  { note: 57, name: 'sizzle', key: 'CRASH_SIZZLE_KEY', layers: 3, rr: 2, max: 6 },
  { note: 54, name: 'tambourine', key: 'PERC_TAMB_KEY', layers: 3, rr: 2, max: 2 },
  { note: 56, name: 'cowbell', key: 'PERC_COWBELL_KEY', layers: 3, rr: 1, max: 2 },
  { note: 60, name: 'bongohi', key: 'PERC_BONGOH_KEY', layers: 3, rr: 2, max: 1.5 },
  { note: 61, name: 'bongolo', key: 'PERC_BONGOL_KEY', layers: 3, rr: 2, max: 1.5 },
  { note: 62, name: 'congamute', key: 'PERC_CONGAHM_KEY', layers: 3, rr: 2, max: 1.5, chokes: ['conga'] },
  { note: 63, name: 'conga', key: 'PERC_CONGAHO_KEY', layers: 3, rr: 2, max: 2, group: 'conga' },
  { note: 64, name: 'tumba', key: 'PERC_CONGAL_KEY', layers: 3, rr: 2, max: 2 },
  { note: 69, name: 'cabasa', key: 'PERC_CABASA_KEY', layers: 3, rr: 2, max: 1.5 },
  { note: 70, name: 'shakerup', key: 'PERC_MARACAS_KEY', layers: 3, rr: 2, max: 1.5 },
  { note: 82, name: 'shaker', key: 'PERC_SHAKER_KEY', layers: 3, rr: 2, max: 1.5 },
  { note: 75, name: 'claves', key: 'PERC_CLAVES_KEY', layers: 3, rr: 1, max: 1.5 },
  { note: 80, name: 'trianglemute', key: 'PERC_TRIANGLEM_KEY', layers: 2, rr: 2, max: 1.5, chokes: ['triangle'] },
  { note: 81, name: 'triangle', key: 'PERC_TRIANGLEO_KEY', layers: 3, rr: 2, max: 5, group: 'triangle' },
];
/** Other General MIDI notes played by a piece of the kit (a set with two toms). */
const ALIASES = { 35: 36, 41: 43, 45: 43, 47: 48, 50: 48 };

/** Microphones of the default full kit (kick, snare and overheads at full level), plus the room if asked. */
const MICS = [
  { name: 'kick', files: ['mappings/kickmic_all.sfz'], gain: 1 },
  { name: 'snare', files: ['mappings/snaremic_all.sfz', 'mappings/closemic_perc.sfz'], gain: 1 },
  { name: 'oh', files: ['mappings/oh_all.sfz', 'mappings/oh_perc.sfz'], gain: 1 },
  { name: 'room', files: ['mappings/room_all.sfz', 'mappings/room_perc.sfz'], gain: roomGain },
].filter((m) => m.gain > 0);

// --- SFZ ---------------------------------------------------------------------------------------

const defines = {};
for (const line of readFileSync(join(programs, 'keymaps/keymap.sfz'), 'utf8').split(/\r?\n/)) {
  const m = /^#define\s+\$(\w+)\s+(\S+)/.exec(line);
  if (m) defines[m[1]] = m[2];
}
const expand = (value) => value.replace(/\$(\w+)/g, (_, name) => defines[name] ?? '');

/** Regions of an SFZ file with the opcodes inherited from global, master and group. */
function readRegions(file) {
  const levels = [{}, {}, {}, {}];
  const order = { global: 0, master: 1, group: 2, region: 3 };
  let current = 0;
  const regions = [];
  const flush = () => {
    if (current === 3) regions.push(Object.assign({}, ...levels));
  };
  const parse = (path) => {
    for (const raw of readFileSync(join(programs, path), 'utf8').split(/\r?\n/)) {
      const line = raw.replace(/\/\/.*$/, '').trim();
      if (!line) continue;
      const include = /^#include\s+"([^"]+)"/.exec(line);
      if (include) {
        parse(include[1]);
        continue;
      }
      if (line.startsWith('#')) continue;
      // a line can hold a header and opcodes; sample= takes the rest of the line
      for (const token of line.split(/(?=<\w+>)/)) {
        const header = /^<(\w+)>\s*(.*)$/.exec(token);
        let rest = token;
        if (header) {
          flush();
          const level = order[header[1]];
          if (level === undefined) {
            current = -1; // <control>, <curve>: ignored
            continue;
          }
          current = level;
          for (let l = level; l < 4; l++) levels[l] = {};
          rest = header[2];
        }
        if (current < 0) continue;
        const sample = /(^|\s)sample=(.+)$/.exec(rest);
        if (sample) {
          levels[current].sample = sample[2].trim();
          rest = rest.slice(0, sample.index);
        }
        for (const [, k, v] of rest.matchAll(/(\w+)=(\S+)/g)) levels[current][k] = expand(v);
      }
    }
  };
  parse(file);
  flush();
  return regions;
}

/** key → layer id ("lovel-hivel-seq") → hits of every microphone. */
const keys = new Map();
for (const mic of MICS) {
  for (const file of mic.files) {
    for (const r of readRegions(file)) {
      // *silence regions only implement the choke groups
      if (!r.sample || r.sample.startsWith('*') || !r.key) continue;
      // snares-off variants, rolls and the "epic" octave are not used
      if (Number(r.locc21 ?? 0) > 0 || r.locc1 !== undefined || r.xfin_locc1 !== undefined || r.transpose) continue;
      const key = Number(r.key);
      const lo = Number(r.lovel ?? 1);
      const hi = Number(r.hivel ?? 127);
      const seq = Number(r.seq_position ?? 1);
      const id = `${lo}-${hi}-${seq}`;
      if (!keys.has(key)) keys.set(key, new Map());
      const layers = keys.get(key);
      if (!layers.has(id)) layers.set(id, { lo, hi, seq, hits: [] });
      layers.get(id).hits.push({
        path: join(programs, r.sample.replace(/\\/g, '/')),
        gain: mic.gain * 10 ** (Number(r.volume ?? 0) / 20),
        offset: Number(r.offset ?? 0),
      });
    }
  }
}

/** Evenly spread choice of n items, the first and the last included. */
const spread = (items, n) =>
  items.length <= n ? items : Array.from({ length: n }, (_, i) => items[Math.round((i * (items.length - 1)) / Math.max(1, n - 1))]);

/** Velocity layers kept for a piece, each with its variants (round robins, or the neighbouring layer when there are none). */
function chooseLayers(piece) {
  const key = Number(defines[piece.key]);
  const all = [...(keys.get(key)?.values() ?? [])];
  if (!all.length) throw new Error(`${piece.name}: no samples for key ${key}`);
  const ranges = [...new Map(all.map((l) => [l.hi, { lo: l.lo, hi: l.hi }])).values()].sort((a, b) => a.hi - b.hi);
  const kept = spread(ranges, piece.layers);
  return kept.map((range, i) => {
    const seqs = all.filter((l) => l.hi === range.hi).sort((a, b) => a.seq - b.seq);
    let variants = seqs.slice(0, piece.rr);
    if (variants.length < piece.rr) {
      // no round robins: the layer just below sounds almost the same
      const below = ranges[ranges.indexOf(range) - 1];
      if (below && !kept.includes(below)) variants.push(...all.filter((l) => l.hi === below.hi).slice(0, piece.rr - variants.length));
    }
    return { lo: i === 0 ? 1 : kept[i - 1].hi + 1, hi: i === kept.length - 1 ? 127 : range.hi, variants };
  });
}

// --- audio -------------------------------------------------------------------------------------

/** Interleaved stereo float samples of a file at RATE. */
function decode(path) {
  const r = spawnSync(ffmpeg, ['-v', 'error', '-i', path, '-f', 'f32le', '-ac', '2', '-ar', String(RATE), '-'], { maxBuffer: 1 << 30 });
  if (r.status !== 0) throw new Error(`ffmpeg failed on ${path}: ${r.stderr}`);
  return new Float32Array(new Uint8Array(r.stdout).buffer);
}

/** Mix of the microphones of a hit, trimmed where it falls 60 dB below its peak (and at `max` seconds) with a short fade. */
function mixHit(hits, max) {
  const parts = hits.map((h) => ({ data: decode(h.path), gain: h.gain, skip: h.offset * 2 }));
  const length = Math.max(...parts.map((p) => p.data.length - p.skip));
  const mix = new Float32Array(length);
  for (const p of parts) for (let i = p.skip; i < p.data.length; i++) mix[i - p.skip] += p.data[i] * p.gain;
  let peak = 0;
  for (const v of mix) peak = Math.max(peak, Math.abs(v));
  const floor = peak * 10 ** (-60 / 20);
  let end = mix.length;
  while (end > 0 && Math.abs(mix[end - 1]) < floor) end--;
  const cut = Math.min(end + Math.round(0.02 * RATE) * 2, Math.round(max * RATE) * 2, mix.length) & ~1;
  const fade = Math.min(cut / 2, Math.round((cut < end ? 0.3 : 0.02) * RATE));
  for (let f = 0; f < fade; f++) {
    const g = f / fade;
    mix[cut - 2 - f * 2] *= g;
    mix[cut - 1 - f * 2] *= g;
  }
  return mix.subarray(0, cut);
}

/** RMS in dBFS of the first 100 ms: how loud the hit sounds. */
function attackDb(data) {
  const n = Math.min(data.length, Math.round(0.1 * RATE) * 2);
  let sum = 0;
  for (let i = 0; i < n; i++) sum += data[i] * data[i];
  return 10 * Math.log10(sum / Math.max(1, n) + 1e-12);
}

function encode(data, path) {
  const r = spawnSync(ffmpeg, ['-v', 'error', '-y', '-f', 'f32le', '-ar', String(RATE), '-ac', '2', '-i', '-', '-c:a', 'libopus', '-b:a', `${bitrate}k`, path], {
    input: Buffer.from(data.buffer, data.byteOffset, data.byteLength),
    maxBuffer: 1 << 26,
  });
  if (r.status !== 0) throw new Error(`ffmpeg failed encoding ${path}: ${r.stderr}`);
}

// --- build -------------------------------------------------------------------------------------

const built = [];
for (const piece of PIECES) {
  const layers = chooseLayers(piece).map((layer) => ({
    ...layer,
    sounds: layer.variants.map((v) => mixHit(v.hits, piece.max)),
  }));
  built.push({ piece, layers });
  console.log(`${piece.name}: ${layers.length} layers × ${Math.max(...layers.map((l) => l.sounds.length))} variants`);
}

// one gain for the whole kit, so that the loudest hit peaks at -1 dBFS and the balance stays as recorded
let peak = 0;
for (const { layers } of built) for (const l of layers) for (const s of l.sounds) for (const v of s) peak = Math.max(peak, Math.abs(v));
const gain = 10 ** (-1 / 20) / peak;

rmSync(out, { recursive: true, force: true });
mkdirSync(out, { recursive: true });
const notes = {};
for (const { piece, layers } of built) {
  notes[piece.note] = {
    name: piece.name,
    ...(piece.group ? { group: piece.group } : {}),
    ...(piece.chokes ? { chokes: piece.chokes } : {}),
    layers: layers.map((layer, li) => {
      const samples = layer.sounds.map((sound, vi) => {
        for (let i = 0; i < sound.length; i++) sound[i] *= gain;
        const file = `${piece.name}-${li + 1}-${vi + 1}.ogg`;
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
  id: 'virtuosity',
  version: '1.0.0',
  instrument: 'drums',
  name: 'Virtuosity Drums',
  label: { it: 'Batteria jazz · Virtuosity Drums', en: 'Jazz drums · Virtuosity Drums' },
  summary: { it: 'Batteria jazz suonata con le bacchette, con percussioni', en: 'Contemporary jazz kit played with sticks, with percussion' },
  description: 'Contemporary jazz kit played with sticks, with percussion',
  source: 'Virtuosity Drums 0.925 by Versilian Studios / Karoryfer Samples (Sam Gossner)',
  url: 'https://versilian-studios.com/?p=694',
  license: 'CC0-1.0',
  mix: `kick, snare and overhead microphones${roomGain ? `, room at ${roomGain}` : ''}; Ogg Opus ${bitrate} kbps`,
  sampleRate: RATE,
  notes,
  aliases: ALIASES,
};
writeFileSync(join(out, 'kit.json'), JSON.stringify(kit, null, 1));
copyFileSync(join(library, 'LICENSE'), join(out, 'LICENSE'));

const size = spawnSync('du', ['-sh', out], { encoding: 'utf8' }).stdout?.split('\t')[0];
console.log(`kit written to ${out}${size ? ` (${size})` : ''}`);
