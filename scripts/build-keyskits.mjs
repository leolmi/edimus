// Builds the keyboards of the app (kits of the piano kind: polyphonic, with the pedal) from free SFZ instruments:
// electric pianos, tonewheel organs and synths. The SFZ says which sample plays each key and velocity, its tuning and
// its loop; here every root note gets a sample for each velocity layer, moved to the pitch of the root when a layer was
// sampled on other notes. Sounds that decay are written whole (their loops unrolled under the decay the SFZ
// describes); sustained ones get a `loop` in kit.json, whose seam is cross-faded in the file.
//
//   node scripts/build-keyskits.mjs <folder> [--only rhodes,dx7] [--out kits/piano] [--ffmpeg path]
//
// The samples are not in the repository: <folder> holds the clones and archives listed in KITS (`from`).
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const RATE = 48000;
const STEPS = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };
const NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
const noteName = (note) => `${NAMES[note % 12]}${Math.floor(note / 12) - 1}`;
/** RMS of the median note at velocity 127 (dBFS), like the piano; sustained sounds lower, since chords add up and stay. */
const LEVEL = { decay: -20, sustain: -23 };
/** Volume of a velocity compared to 127 (dB), the curve of the piano. */
const velocityDb = (vel) => 32 * Math.log10(vel / 127);
/** How much of the difference in volume between the notes is evened out. */
const EVENNESS = 0.6;
/** Longest decaying sound (s), with its last 2 s faded. */
const MAX = 10;
/** Shortest and longest loop looked for when the channels loop apart (s). */
const LOOP = { min: 1.5, max: 5 };

const CC0 = 'CC0-1.0';
const freepats = { license: CC0, licenseText: 'Published under the terms of the Creative Commons CC0 1.0 public domain dedication:\nhttps://creativecommons.org/publicdomain/zero/1.0/\n' };
const KITS = {
  rhodes: {
    from: 'jrhodes3d', sfz: 'jRhodes3d-mono/_jRhodes3d-mono-no-xfade-flac.sfz', range: [28, 100], release: 0.25,
    name: 'Rhodes Mark I (jRhodes3d)', label: ['Piano elettrico · Rhodes', 'Electric piano · Rhodes'],
    summary: ['Fender Rhodes Mark I del 1977: campanellino e corpo caldo, graffia suonato forte', '1977 Fender Rhodes Mark I: bell tone and warm body, barks when played hard'],
    source: 'jRhodes3d by Jeff Learman', url: 'https://github.com/sfzinstruments/jlearman.jRhodes3d', license: 'CC-BY-4.0',
  },
  wurlitzer: {
    from: 'epianos', sfz: 'Wurlitzer EP200/Wurlitzer EP200.sfz', range: [33, 96], release: 0.12,
    name: 'Wurlitzer EP200 (Greg Sullivan)', label: ['Piano elettrico · Wurlitzer', 'Electric piano · Wurlitzer'],
    summary: ['Wurlitzer EP200: più nasale e ruvido del Rhodes, soul e pop', 'Wurlitzer EP200: reedier and rougher than the Rhodes, soul and pop'],
    source: "Greg Sullivan's E-Pianos, SFZ by kinwie", url: 'https://github.com/sfzinstruments/GregSullivan.E-Pianos', license: 'CC-BY-3.0',
  },
  pianet: {
    from: 'epianos', sfz: 'Pianet T/Pianet T.sfz', range: [29, 88], release: 0.12,
    name: 'Hohner Pianet T (Greg Sullivan)', label: ['Piano elettrico · Pianet', 'Electric piano · Pianet'],
    summary: ['Hohner Pianet T: morbido e rotondo, senza attacco metallico', 'Hohner Pianet T: soft and round, without a metallic attack'],
    source: "Greg Sullivan's E-Pianos, SFZ by kinwie", url: 'https://github.com/sfzinstruments/GregSullivan.E-Pianos', license: 'CC-BY-3.0',
  },
  cp80: {
    from: 'epianos', sfz: 'CP80/CP80.sfz', range: [24, 108], release: 0.2,
    name: 'Yamaha CP80 (Greg Sullivan)', label: ['Piano elettrico a coda · CP80', 'Electric grand · CP80'],
    summary: ['Yamaha CP80: corde vere amplificate, brillante, pop e rock anni ’80', 'Yamaha CP80: real strings amplified, bright, 80s pop and rock'],
    source: "Greg Sullivan's E-Pianos, SFZ by kinwie", url: 'https://github.com/sfzinstruments/GregSullivan.E-Pianos', license: 'CC-BY-3.0',
  },
  dx7: {
    from: 'fm-piano1', range: [27, 98], release: 0.3,
    name: 'FM Piano 1 (FreePats)', label: ['Piano elettrico FM · anni ’80', 'FM electric piano · 80s'],
    summary: ['Piano digitale FM in stile DX7: cristallino, ballate anni ’80', 'Digital FM piano in the DX7 style: glassy, 80s ballads'],
    source: 'FreePats project, FM Piano 1 (recorded from Hexter)', url: 'https://github.com/freepats/fm-piano1', ...freepats,
  },
  organ: {
    from: 'DrawbarOrganEmulation', sustain: true, range: [33, 98], release: 0.08,
    name: 'Drawbar organ (FreePats)', label: ['Organo Hammond · drawbar', 'Tonewheel organ · drawbar'],
    summary: ['Organo a ruote foniche: pieno e tenuto, jazz e gospel', 'Tonewheel organ: full and sustained, jazz and gospel'],
    source: 'FreePats project, Drawbar organ emulation (recorded from setBfree)', url: 'https://freepats.zenvoid.org/Organ/electric-organ.html', ...freepats,
  },
  'organ-perc': {
    from: 'PercussiveOrganEmulation', sustain: true, range: [31, 98], release: 0.08,
    name: 'Percussive organ (FreePats)', label: ['Organo Hammond · percussivo', 'Tonewheel organ · percussive'],
    summary: ['Organo a ruote foniche con la percussione sull’attacco: assoli e jazz', 'Tonewheel organ with percussion on the attack: solos and jazz'],
    source: 'FreePats project, Percussive organ emulation (recorded from setBfree)', url: 'https://freepats.zenvoid.org/Organ/electric-organ.html', ...freepats,
  },
  'organ-rock': {
    from: 'RockOrganEmulation', sustain: true, range: [31, 98], release: 0.08,
    name: 'Rock organ (FreePats)', label: ['Organo Hammond · rock', 'Tonewheel organ · rock'],
    summary: ['Organo a ruote foniche aggressivo, per il rock', 'Aggressive tonewheel organ, for rock'],
    source: 'FreePats project, Rock organ emulation (recorded from setBfree)', url: 'https://freepats.zenvoid.org/Organ/electric-organ.html', ...freepats,
  },
  'synth-strings': {
    from: 'synth-strings-1', sustain: true, attack: 0.06, range: [24, 100], release: 0.6,
    name: 'Synth Strings 1 (FreePats)', label: ['Synth · archi', 'Synth · strings'],
    summary: ['Archi sintetici larghi, per tappeti', 'Wide synthetic strings, for backgrounds'],
    source: 'FreePats project, Synth Strings 1 (ZynAddSubFX)', url: 'https://github.com/freepats/synth-strings-1', ...freepats,
  },
  'synth-strings-2': {
    from: 'synth-strings-2', sustain: true, attack: 0.06, range: [24, 98], release: 0.6,
    name: 'Synth Strings 2 (FreePats)', label: ['Synth · archi 2', 'Synth · strings 2'],
    summary: ['Seconda versione degli archi sintetici', 'A second version of the synthetic strings'],
    source: 'FreePats project, Synth Strings 2 (ZynAddSubFX)', url: 'https://github.com/freepats/synth-strings-2', ...freepats,
  },
  'synth-brass': {
    from: 'synth-brass-1', sustain: true, range: [27, 98], release: 0.25,
    name: 'Synth Brass 1 (FreePats)', label: ['Synth · ottoni', 'Synth · brass'],
    summary: ['Ottoni sintetici anni ’80, per accordi e stacchi', '80s synthetic brass, for chords and stabs'],
    source: 'FreePats project, Synth Brass 1 (ZynAddSubFX)', url: 'https://github.com/freepats/synth-brass-1', ...freepats,
  },
  'synth-choir': {
    from: 'synth-pad-choir', sustain: true, range: [33, 108], release: 0.8,
    name: 'Synth Pad Choir (FreePats)', label: ['Synth · pad coro', 'Synth · choir pad'],
    summary: ['Pad con voci sintetiche, morbido e lento', 'Pad with synthetic voices, soft and slow'],
    source: 'FreePats project, Synth Pad Choir (ZynAddSubFX)', url: 'https://github.com/freepats/synth-pad-choir', ...freepats,
  },
};

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2);
const option = (name, fallback) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 ? args[i + 1] : fallback;
};
const [folder] = args.filter((a, i) => !a.startsWith('--') && !args[i - 1]?.startsWith('--'));
const only = option('only', Object.keys(KITS).join(',')).split(',');
if (!folder || !existsSync(folder) || only.some((id) => !KITS[id])) {
  console.error(`usage: node scripts/build-keyskits.mjs <folder> [--only ${Object.keys(KITS).join(',')}] [--out kits/piano] [--ffmpeg path]`);
  process.exit(1);
}
const ffmpeg = option('ffmpeg', existsSync(join(root, 'tools/ffmpeg/bin/ffmpeg.exe')) ? join(root, 'tools/ffmpeg/bin/ffmpeg.exe') : 'ffmpeg');
const outRoot = resolve(root, option('out', 'kits/piano'));

// --- SFZ ---------------------------------------------------------------------------------------

function parseNote(text) {
  const m = /^([A-G])([#b]?)(-?\d)$/i.exec(text);
  return m ? STEPS[m[1].toUpperCase()] + { '#': 1, b: -1, '': 0 }[m[2]] + 12 * (Number(m[3]) + 1) : Number(text);
}

/** Regions of an SFZ played by the keys (no release samples), with what they inherit from their headers. */
function readSfz(path) {
  let text = readFileSync(path, 'utf8').replace(/\/\/.*$/gm, '');
  for (const [, name, value] of text.matchAll(/#define\s+\$(\w+)\s+(\S+)/g)) text = text.replaceAll(`$${name}`, value);
  const levels = ['control', 'global', 'master', 'group', 'region'];
  const scope = {};
  const regions = [];
  for (const [, header, body] of text.matchAll(/<(\w+)>([^<]*)/g)) {
    const at = levels.indexOf(header);
    if (at < 0) continue;
    for (const deeper of levels.slice(at)) scope[deeper] = {};
    for (const [, key, value] of body.matchAll(/(\w+)=(.*?)(?=\s+\w+=|\s*$)/gs)) scope[header][key] = value.trim();
    if (header !== 'region') continue;
    const o = Object.assign({}, ...levels.map((l) => scope[l]));
    if (o.trigger === 'release') continue;
    regions.push({
      file: join(dirname(path), o.default_path ?? '', o.sample),
      lo: parseNote(o.lokey), hi: parseNote(o.hikey), key: parseNote(o.pitch_keycenter),
      loVel: Number(o.lovel ?? 1), hiVel: Number(o.hivel ?? 127),
      tune: Number(o.tune ?? 0), offset: Number(o.offset ?? 0), pan: Number(o.pan ?? 0),
      loop: o.loop_start !== undefined ? { start: Number(o.loop_start), end: Number(o.loop_end) + 1 } : undefined,
      hold: Number(o.ampeg_hold ?? 5), decay: Number(o.ampeg_decay ?? 25),
    });
  }
  return regions;
}

/** Loop written in the file itself (the `smpl` chunk kept in the FLAC). */
function fileLoop(path) {
  const data = readFileSync(path);
  const at = data.subarray(0, 200000).indexOf('smpl');
  if (at < 0 || data.readUInt32LE(at + 36) !== 1) return undefined;
  return { start: data.readUInt32LE(at + 52), end: data.readUInt32LE(at + 56) + 1 };
}

// --- audio (one Float32Array per channel) -------------------------------------------------------

const median = (values) => [...values].sort((a, b) => a - b)[Math.floor((values.length - 1) / 2)];
const mean = (values) => values.reduce((a, b) => a + b, 0) / values.length;

function run(input, options, what) {
  const r = spawnSync(ffmpeg, ['-v', 'error', ...options], { input, maxBuffer: 1 << 30 });
  if (r.status !== 0) throw new Error(`ffmpeg failed on ${what}: ${r.stderr}`);
  return r.stdout;
}
const floats = (buffer) => new Float32Array(new Uint8Array(buffer).buffer);
const bytes = (data) => Buffer.from(data.buffer, data.byteOffset, data.byteLength);

const decoded = new Map();
/** Channels of a file at its own rate (44100 for all of these). */
function decode(path) {
  if (!decoded.has(path)) {
    const probe = spawnSync(ffmpeg, ['-i', path], { encoding: 'utf8' }).stderr;
    const [, rate, layout] = /Audio:.*?(\d+) Hz, (\w+)/.exec(probe);
    const channels = layout === 'mono' ? 1 : 2;
    const data = floats(run(undefined, ['-i', path, '-f', 'f32le', '-ac', String(channels), '-'], path));
    decoded.set(path, { rate: Number(rate), channels: Array.from({ length: channels }, (_, c) => data.filter((_, i) => i % channels === c)) });
  }
  return decoded.get(path);
}

/** `seconds` of a sample from its offset, its loop repeated. */
function unroll(channel, region, loop, seconds, rate) {
  const length = Math.round(seconds * rate);
  const n = loop ? length : Math.min(length, channel.length - region.offset);
  const out = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const at = i + region.offset;
    out[i] = channel[loop && at >= loop.end ? loop.start + ((at - loop.start) % (loop.end - loop.start)) : at];
  }
  return out;
}

/** A sound of rate `rate` played `semitones` higher, at RATE; with how much longer it became, in samples. */
function repitch(channel, rate, semitones) {
  const played = Math.round(rate * 2 ** (semitones / 12));
  const data = floats(run(bytes(channel), ['-f', 'f32le', '-ar', String(played), '-ac', '1', '-i', '-', '-af', 'aresample=filter_size=128:phase_shift=12', '-ar', String(RATE), '-f', 'f32le', '-'], 'a resampling'));
  return { data, stretch: RATE / played };
}

/** Likeness (-1..1) of the `size` samples before `a` and before `b`, over the channels. */
function likeness(sound, a, b, size, step = 1) {
  let ab = 0, aa = 0, bb = 0;
  for (const ch of sound)
    for (let i = 1; i <= size; i += step) {
      const x = ch[a - i], y = ch[b - i];
      ab += x * y; aa += x * x; bb += y * y;
    }
  return ab / Math.sqrt(aa * bb + 1e-20);
}

/** The most alike pair of points to loop between, starting after `from` (samples). */
function findLoop(sound, from) {
  const size = Math.round(0.04 * RATE);
  const length = sound[0].length;
  let best = { score: -1 };
  for (let k = 0; k < 6; k++) {
    const start = from + size + Math.round(k * 0.21 * RATE);
    const last = Math.min(length - Math.round(0.3 * RATE), start + LOOP.max * RATE);
    for (let end = start + LOOP.min * RATE; end < last; end += 3) {
      const score = likeness(sound, start, end, size, 16);
      if (score > best.score) best = { start, end, score };
    }
  }
  const { start, end } = best;
  for (let e = end - 3; e <= end + 3; e++) {
    const score = likeness(sound, start, e, size);
    if (e === end - 3 || score > best.score) best = { start, end: e, score };
  }
  return best;
}

/** Fades the end of a loop into what comes before its start, so that the jump is not heard; the file goes on a little past the loop. */
function seal(sound, { start, end }) {
  const fade = Math.min(Math.round(0.08 * RATE), start);
  const r = Math.max(0, likeness(sound, start, end, fade));
  const tail = Math.min(Math.round(0.1 * RATE), end - start);
  return sound.map((ch) => {
    const out = ch.slice(0, end + tail);
    for (let i = 0; i < fade; i++) {
      const t = (i + 1) / fade;
      // the volume stays the same in the middle of the fade, however alike the two sides are
      const gain = 1 / Math.sqrt(t * t + (1 - t) * (1 - t) + 2 * r * t * (1 - t));
      out[end - fade + i] = gain * ((1 - t) * ch[end - fade + i] + t * ch[start - fade + i]);
    }
    for (let i = 0; i < tail; i++) out[end + i] = ch[start + i];
    return out;
  });
}

function rmsDb(sound, from, seconds) {
  let sum = 0, n = 0;
  for (const ch of sound) for (let i = Math.round(from * RATE); i < Math.min(ch.length, (from + seconds) * RATE); i++, n++) sum += ch[i] * ch[i];
  return 10 * Math.log10(sum / Math.max(1, n) + 1e-12);
}

/** Drops the silence before the attack and, for a decaying sound, what falls 55 dB below its peak. */
function trim(sound, decays) {
  const peak = Math.max(...sound.map((ch) => ch.reduce((p, v) => Math.max(p, Math.abs(v)), 0)));
  const loud = (floor) => (i) => sound.some((ch) => Math.abs(ch[i]) >= floor);
  let first = 0;
  while (!loud(peak * 10 ** (-32 / 20))(first)) first++;
  const lead = Math.round(0.001 * RATE);
  const start = Math.max(0, first - lead);
  let last = sound[0].length;
  if (decays) while (!loud(peak * 10 ** (-55 / 20))(last - 1)) last--;
  const cut = Math.min(sound[0].length, last + Math.round(0.02 * RATE), decays ? start + MAX * RATE : Infinity);
  const fade = Math.min(cut - start, Math.round((cut < last ? 2 : 0.03) * RATE));
  return sound.map((ch) => {
    const out = ch.slice(start, cut);
    if (start) for (let i = 0; i < lead; i++) out[i] *= i / lead;
    if (decays) for (let i = 0; i < fade; i++) out[out.length - 1 - i] *= i / fade;
    return out;
  });
}

function encode(sound, path, bitrate) {
  const n = sound.length;
  const data = new Float32Array(sound[0].length * n);
  sound.forEach((ch, c) => ch.forEach((v, i) => (data[i * n + c] = v)));
  run(bytes(data), ['-y', '-f', 'f32le', '-ar', String(RATE), '-ac', String(n), '-i', '-', '-c:a', 'libopus', '-b:a', `${bitrate}k`, path], path);
}

// --- build -------------------------------------------------------------------------------------

function findSfz(dir) {
  const found = readdirSync(dir, { recursive: true }).filter((f) => f.endsWith('.sfz'));
  if (found.length !== 1) throw new Error(`${dir}: ${found.length} SFZ files`);
  return join(dir, found[0]);
}

/** The sound of the regions (one, or one per side) at the pitch of `note`, with its loop when it is sustained. */
function sound(regions, note, spec) {
  const sides = regions.length === 2 ? [...regions].sort((a, b) => a.pan - b.pan) : regions;
  const loops = [];
  let stretch;
  const channels = sides.flatMap((region) => {
    const { rate, channels } = decode(region.file);
    const loop = region.loop ?? fileLoop(region.file);
    if (spec.sustain && !loop) throw new Error(`${region.file}: no loop`);
    const seconds = !spec.sustain ? 14 : regions.length === 2 ? 9 : (loop.end + loop.end - loop.start) / rate + 0.5;
    return channels.map((ch) => {
      const raw = unroll(ch, region, loop, seconds, rate);
      if (!spec.sustain && loop) {
        // a sound frozen in its loop dies away as the SFZ says
        const from = region.hold * rate, fall = region.decay * rate;
        for (let i = Math.ceil(from); i < raw.length; i++) raw[i] *= 10 ** ((-90 * (i - from)) / fall / 20);
      }
      const moved = repitch(raw, rate, note - region.key + region.tune / 100);
      stretch = moved.stretch;
      loops.push(loop);
      return moved.data;
    });
  });
  const length = Math.min(...channels.map((c) => c.length));
  const whole = trim(channels.map((c) => c.slice(0, length)), !spec.sustain);
  if (!spec.sustain) return { sound: whole };
  if (spec.attack) for (const ch of whole) for (let i = 0; i < spec.attack * RATE; i++) ch[i] *= Math.sin((Math.PI / 2) * (i / (spec.attack * RATE)));
  let loop;
  if (sides.length === 1) {
    // one loop, already seamless: the same length wherever it starts
    const start = Math.round(Math.max(loops[0].start * stretch, ((spec.attack ?? 0) + 0.1) * RATE));
    const end = start + Math.round((loops[0].end - loops[0].start) * stretch);
    loop = { start, end, score: likeness(whole, start, end, Math.round(0.04 * RATE)) };
  } else loop = findLoop(whole, Math.round(0.8 * RATE));
  return { sound: seal(whole, loop), loop };
}

for (const id of only) {
  const spec = KITS[id];
  const base = join(folder, spec.from);
  const regions = readSfz(spec.sfz ? join(base, spec.sfz) : findSfz(base));
  const bounds = [...new Set(regions.map((r) => r.hiVel))].sort((a, b) => a - b);
  // a root for every sampled note of any layer, at least three semitones apart unless a layer has them all
  const roots = [];
  for (const key of [...new Set(regions.map((r) => r.key))].sort((a, b) => a - b)) if (!roots.length || key - roots.at(-1) >= 3) roots.push(key);
  const kind = spec.sustain ? 'sustain' : 'decay';
  const built = roots.map((note) => {
    const layers = bounds.map((vel) => {
      const near = (r) => Math.max(0, r.lo - note, note - r.hi);
      const own = regions.filter((r) => r.loVel <= vel && r.hiVel >= vel);
      const closest = Math.min(...own.map(near));
      return sound(own.filter((r) => near(r) === closest), note, spec);
    });
    return { note, layers, levels: layers.map((l) => (spec.sustain ? rmsDb(l.sound, 0.3, 2) : rmsDb(l.sound, 0, 0.4))) };
  });
  const usual = bounds.map((_, i) => median(built.map((b) => b.levels[i])));
  let peak = 0;
  for (const item of built) {
    const own = mean(item.levels.map((l, i) => l - usual[i])) * (1 - EVENNESS);
    item.db = bounds.map((vel) => LEVEL[kind] + velocityDb(vel) + own);
    item.layers.forEach((l, i) => {
      const gain = 10 ** ((item.db[i] - item.levels[i]) / 20);
      for (const ch of l.sound) for (let k = 0; k < ch.length; k++) peak = Math.max(peak, Math.abs((ch[k] *= gain)));
    });
  }
  const out = join(outRoot, id);
  rmSync(out, { recursive: true, force: true });
  mkdirSync(out, { recursive: true });
  const stereo = built[0].layers[0].sound.length === 2;
  const bitrate = stereo ? 112 : 80;
  const notes = {};
  let files = 0;
  let worst = { score: 1 };
  for (const { note, layers, db } of built) {
    const name = noteName(note);
    notes[note] = {
      name,
      layers: layers.map(({ sound, loop }, i) => {
        const file = `${name.replace('#', 's')}-${i + 1}.ogg`;
        encode(sound, join(out, file), bitrate);
        files++;
        if (loop && loop.score < worst.score) worst = { ...loop, name };
        return {
          lo: i === 0 ? 1 : bounds[i - 1] + 1, hi: bounds[i], db: Math.round(db[i] * 10) / 10, samples: [file],
          ...(loop ? { loop: { start: loop.start / RATE, end: loop.end / RATE } } : {}),
        };
      }),
    };
  }
  const kit = {
    format: 1, id, version: '1.0.0', instrument: 'piano', name: spec.name,
    label: { it: spec.label[0], en: spec.label[1] }, summary: { it: spec.summary[0], en: spec.summary[1] }, description: spec.summary[1],
    source: spec.source, url: spec.url, license: spec.license,
    mix: `volume set by the velocity and evened out between the notes${spec.sustain ? ', held notes looped' : ''}; Ogg Opus ${stereo ? 'stereo' : 'mono'} ${bitrate} kbps`,
    sampleRate: RATE, pitched: true, polyphonic: true, range: { lo: spec.range[0], hi: spec.range[1] }, release: spec.release, notes,
  };
  writeFileSync(join(out, 'kit.json'), JSON.stringify(kit, null, 1));
  writeFileSync(join(out, 'LICENSE'), spec.licenseText ? `${spec.name}\n${spec.url}\n\n${spec.licenseText}` : readFileSync(join(base, 'LICENSE')));
  decoded.clear();
  console.log(`${id}: ${built.length} notes x ${bounds.length}, ${files} files, peak ${(20 * Math.log10(peak)).toFixed(1)} dBFS${spec.sustain ? `, least alike loop ${worst.name ?? '-'} ${worst.score.toFixed(3)}` : ''}`);
}
