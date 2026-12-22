import type { InstrumentType } from '../montage/montage.model';
// types apart: scripts/kit-previews.mjs runs this file as is
import type { DrumKit, KitLayer } from './kit';
import { joinLoop, kitVoice, velocityLayer } from './kit';

/** A decoded sample: one array per channel. */
export interface PreviewSample {
  sampleRate: number;
  channels: Float32Array[];
}

/** A note of a phrase: beat, MIDI note, length in beats, velocity. */
type PhraseNote = [beat: number, note: number, len: number, vel: number];

interface Phrase {
  bpm: number;
  notes: PhraseNote[];
}

/** Sample rate of the rendered previews. */
export const PREVIEW_RATE = 48000;

/** Level the previews are brought to, so that the kits compare at the same loudness, and the peak never passed. */
const TARGET_RMS = 10 ** (-21 / 20);
const PEAK = 0.89;
/** Sound left after the last note, faded out (s). */
const TAIL = 1.4;
const FADE_OUT = 0.6;
/** Release (s) from which a polyphonic kit is a pad: slow chords let it bloom. */
const PAD_RELEASE = 0.5;
/** Fade (s) of a piece cut by a choke, and of the notes of a kit without its own release: as in MixService. */
const CHOKE_FADE = 0.06;
const DEFAULT_RELEASE = 0.05;

const chord = (beat: number, notes: number[], len: number, vel: number): PhraseNote[] => notes.map((n) => [beat, n, len, vel]);

/** Off beat of the swung eighths. */
const SW = 2 / 3;

/** Three bars of jazz time, then a fill on the toms and a crash. */
const DRUMS: Phrase = {
  bpm: 132,
  notes: [
    ...[0, 4, 8].flatMap((bar): PhraseNote[] => [
      [bar, 51, 1, 88],
      [bar + 1, 51, 1, 100],
      [bar + 1, 44, 1, 80],
      [bar + 1 + SW, 51, 1, 70],
      [bar + 2, 51, 1, 88],
      [bar + 3, 51, 1, 100],
      [bar + 3, 44, 1, 80],
      [bar + 3 + SW, 51, 1, 70],
    ]),
    [0, 36, 1, 78],
    [1 + SW, 38, 1, 40],
    [2 + SW, 36, 1, 70],
    [3 + SW, 38, 1, 52],
    [5, 37, 1, 84],
    [6, 36, 1, 74],
    [7 + SW, 38, 1, 90],
    [8 + SW, 36, 1, 80],
    [9 + SW, 46, 1, 80],
    [10 + SW, 38, 1, 60],
    [11, 42, 1, 84],
    [12, 38, 1, 96],
    [12 + 1 / 3, 38, 1, 60],
    [12 + SW, 38, 1, 74],
    [13, 48, 1, 100],
    [13 + 1 / 3, 48, 1, 72],
    [13 + SW, 48, 1, 84],
    [14, 43, 1, 104],
    [14 + 1 / 3, 43, 1, 80],
    [14 + SW, 36, 1, 96],
    [15, 38, 1, 112],
    [15 + SW, 36, 1, 100],
    [16, 49, 1, 106],
    [16, 36, 1, 108],
  ],
};

/** A slow groove from soft to hard notes, low string to high register, so the attack and the sustain are both heard. */
const BASS: Phrase = {
  bpm: 88,
  notes: [
    [0, 33, 1.4, 80],
    [1.5, 33, 0.35, 56],
    [2, 40, 0.9, 74],
    [3, 43, 0.45, 86],
    [3.5, 45, 0.45, 96],
    [4, 38, 1.4, 84],
    [5.5, 38, 0.35, 52],
    [6, 45, 0.45, 100],
    [6.5, 48, 0.45, 92],
    [7, 50, 0.9, 78],
    [8, 28, 1.4, 104],
    [9.5, 35, 0.4, 70],
    [10, 38, 0.4, 88],
    [10.5, 40, 0.4, 112],
    [11, 32, 0.9, 72],
    [12, 33, 2.5, 90],
  ],
};

/** Two-five-one with a short melody on top. */
const KEYS: Phrase = {
  bpm: 92,
  notes: [
    [0, 38, 3.7, 72],
    ...chord(0, [53, 57, 60, 64], 1.8, 62),
    [0.5, 69, 0.5, 74],
    [1, 72, 0.5, 80],
    [1.5, 76, 1.2, 88],
    ...chord(2.5, [53, 57, 60, 64], 1.2, 54),
    [3, 74, 0.9, 70],
    [4, 43, 3.7, 76],
    ...chord(4, [53, 57, 59, 64], 1.8, 68),
    [4.5, 71, 0.5, 78],
    [5, 74, 0.5, 86],
    [5.5, 69, 1, 72],
    ...chord(6.5, [53, 56, 59, 63], 1.3, 82),
    [7, 68, 0.9, 92],
    [8, 36, 4, 80],
    ...chord(8, [52, 55, 59, 62], 4, 64),
    [8.5, 67, 0.5, 70],
    [9, 71, 0.5, 76],
    [9.5, 74, 2.5, 84],
  ],
};

/** Slow chords, one moving into the next. */
const PAD: Phrase = {
  bpm: 72,
  notes: [
    [0, 38, 3.8, 74],
    ...chord(0, [57, 60, 65, 72], 3.8, 78),
    [4, 43, 3.8, 74],
    ...chord(4, [57, 59, 65, 71], 3.8, 82),
    [8, 36, 4, 78],
    ...chord(8, [55, 59, 64, 74], 4, 88),
  ],
};

/** A melody for the horns, written for the trumpet and moved down for the others. */
const melody = (shift: number): Phrase => ({
  bpm: 100,
  notes: (
    [
      [0, 62, 0.65, 72],
      [SW, 65, 0.33, 66],
      [1, 69, 0.65, 82],
      [1 + SW, 72, 1.3, 94],
      [3, 71, 0.6, 76],
      [3 + SW, 69, 0.33, 70],
      [4, 67, 1.5, 84],
      [5 + SW, 65, 0.33, 62],
      [6, 64, 0.65, 72],
      [6 + SW, 67, 0.33, 78],
      [7, 71, 0.65, 96],
      [7 + SW, 74, 0.33, 104],
      [8, 72, 1.6, 108],
      [9 + SW, 69, 0.33, 76],
      [10, 67, 3, 68],
    ] as PhraseNote[]
  ).map(([beat, note, len, vel]) => [beat, note + shift, len, vel]),
});

const PHRASES: Record<InstrumentType, Phrase> = { drums: DRUMS, bass: BASS, piano: KEYS, trumpet: melody(0), trombone: melody(-14), sax: melody(-7) };

interface Voice {
  layer: KitLayer;
  file: string;
  time: number;
  note: number;
  end: number;
  gain: number;
  rate: number;
  /** Fade (s) once ended. */
  release: number;
  group?: string;
}

/** The voices of the phrase of a kit (the notes it does not play are left out). */
function voices(kit: DrumKit): Voice[] {
  const phrase = kit.polyphonic && (kit.release ?? 0) >= PAD_RELEASE ? PAD : PHRASES[kit.instrument ?? 'drums'];
  const beat = 60 / phrase.bpm;
  const out: Voice[] = [];
  const notes = [...phrase.notes].sort((a, b) => a[0] - b[0]);
  notes.forEach(([at, note, len, vel], index) => {
    const found = kitVoice(kit, note);
    if (!found?.piece.layers.length) return;
    const { layer, gainDb } = velocityLayer(found.piece, vel);
    if (!layer.samples.length) return;
    const time = at * beat;
    for (const v of out) {
      if (v.end <= time || v.time >= time) continue;
      if (kit.pitched ? !kit.polyphonic || v.note === note : v.group && found.piece.chokes?.includes(v.group)) v.end = time;
    }
    out.push({
      layer,
      file: layer.samples[index % layer.samples.length],
      time,
      note,
      end: kit.pitched ? time + len * beat : Infinity,
      gain: 10 ** (gainDb / 20),
      rate: found.rate,
      release: kit.pitched ? (kit.release ?? DEFAULT_RELEASE) : CHOKE_FADE,
      group: found.piece.group,
    });
  });
  return out;
}

/** Sample files the preview of a kit needs. */
export const previewFiles = (kit: DrumKit): string[] => [...new Set(voices(kit).map((v) => v.file))];

/**
 * A short phrase played by a kit, stereo at PREVIEW_RATE: what one hears before downloading it (rendered by
 * `npm run previews`) and, for an installed one, in the app itself. Pure, so that the two sound the same; the samples
 * missing are left out, null when nothing sounds. The loops of the samples are joined in place.
 */
export function renderPreview(kit: DrumKit, samples: ReadonlyMap<string, PreviewSample>): [Float32Array<ArrayBuffer>, Float32Array<ArrayBuffer>] | null {
  const played = voices(kit).filter((v) => samples.has(v.file));
  if (!played.length) return null;
  const last = Math.max(...played.map((v) => (Number.isFinite(v.end) ? v.end : v.time)));
  const length = Math.ceil((last + TAIL) * PREVIEW_RATE);
  const out: [Float32Array<ArrayBuffer>, Float32Array<ArrayBuffer>] = [new Float32Array(length), new Float32Array(length)];
  const joined = new Set<string>();
  for (const v of played) {
    const sample = samples.get(v.file)!;
    const size = sample.channels[0].length;
    const loop = kit.pitched && v.layer.loop && v.layer.loop.start < v.layer.loop.end && v.layer.loop.end * sample.sampleRate <= size ? v.layer.loop : undefined;
    if (loop && !joined.has(v.file)) {
      joined.add(v.file);
      for (const channel of sample.channels) joinLoop(channel, sample.sampleRate, loop);
    }
    const loopStart = loop ? loop.start * sample.sampleRate : 0;
    const loopEnd = loop ? loop.end * sample.sampleRate : Infinity;
    const step = (v.rate * sample.sampleRate) / PREVIEW_RATE;
    const from = Math.round(v.time * PREVIEW_RATE);
    const release = v.release * PREVIEW_RATE;
    const end = v.end * PREVIEW_RATE;
    const until = Math.min(length, end + release);
    for (let c = 0; c < 2; c++) {
      const data = sample.channels[Math.min(c, sample.channels.length - 1)];
      const mix = out[c];
      let at = 0;
      for (let i = from; i < until; i++, at += step) {
        if (at >= loopEnd) at -= loopEnd - loopStart;
        const k = Math.floor(at);
        if (k + 1 >= size) break;
        const value = data[k] + (at - k) * (data[k + 1] - data[k]);
        mix[i] += value * v.gain * (i > end ? 1 - (i - end) / release : 1);
      }
    }
  }
  let sum = 0;
  let peak = 0;
  for (const channel of out)
    for (const value of channel) {
      sum += value * value;
      peak = Math.max(peak, Math.abs(value));
    }
  if (!peak) return null;
  const gain = Math.min(TARGET_RMS / Math.sqrt(sum / (2 * length)), PEAK / peak);
  const fade = FADE_OUT * PREVIEW_RATE;
  for (const channel of out) for (let i = 0; i < length; i++) channel[i] *= gain * Math.min(1, (length - i) / fade);
  return out;
}
