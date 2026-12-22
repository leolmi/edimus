import type { Instrument, InstrumentType } from '../montage/montage.model';

/** A velocity layer of a piece of a kit. */
export interface KitLayer {
  /** Velocities of the layer, 1..127. */
  lo: number;
  hi: number;
  /** Level of the layer (RMS of the first 100 ms; of the first 0.4 s for the piano, of a second past the attack for the trumpets, trombone and sax), dBFS. */
  db: number;
  /** Variants of the hit, alternated (file names in the kit folder). */
  samples: string[];
  /**
   * Stretch (s) of the samples of a pitched kit repeated while the note is held (organs, synths): the seam is
   * smoothed in the files. An app that does not know it plays the sample once.
   */
  loop?: { start: number; end: number };
}

/** A piece of a kit, played by one MIDI note; in a pitched kit a sampled note. */
export interface KitPiece {
  /** Short name (MCP, grid); in a pitched kit the name of the note (E1). */
  name: string;
  /** Group the piece belongs to, cut by the pieces that choke it (e.g. the open hi-hat in 'hh'). */
  group?: string;
  /** Groups this piece cuts when hit. */
  chokes?: string[];
  /** From the softest to the loudest. */
  layers: KitLayer[];
}

/**
 * <type>/<id>/kit.json, shipped in public/instruments or in the folder of the user kits (shipped ones built by scripts/build-drumkit.mjs, build-basskit.mjs, build-uprightkit.mjs, build-pianokit.mjs, build-trumpetkit.mjs, build-vscotrumpet.mjs, build-hornkit.mjs).
 * A pitched kit (bass, piano, trumpet, trombone, sax) has the sampled notes only: the others play the nearest one at another speed, and the notes last `len`.
 */
export interface DrumKit {
  /** Version of the kit format (KIT_FORMAT): a newer one is refused. */
  format: number;
  /** [a-z0-9-], the name of the kit folder; written in the montage. */
  id: string;
  /** Version of the kit (semver), for the updates from the catalog. */
  version: string;
  /** Kind of instrument, the name of the folder holding the kit folder (absent: drums, for old kits). */
  instrument?: InstrumentType;
  name: string;
  /** Name shown in the interface (absent: name). */
  label?: { it: string; en: string };
  /** One line shown in the interface (absent: description). */
  summary?: { it: string; en: string };
  description?: string;
  source?: string;
  url?: string;
  license?: string;
  sampleRate?: number;
  /** By MIDI note number. */
  notes: Record<string, KitPiece>;
  /** Other General MIDI notes that play a piece of the kit. */
  aliases?: Record<string, number>;
  /** Pitched instrument: every note of `range` plays, by changing the speed of the nearest sampled note. */
  pitched?: boolean;
  /** Pitched kit whose notes sound together (chords), each for its length or held by the pedal of the clip; absent: one at a time, like a bass. */
  polyphonic?: boolean;
  /** Notes a pitched kit plays (inclusive). */
  range?: { lo: number; hi: number };
  /** Fade (s) of a note of a pitched kit when it ends. */
  release?: number;
}

/**
 * Default kit of each kind of instrument: shipped with the app, so it is always there; it also plays the tracks
 * whose kit is not installed. The other kits are found at run time (`KitRegistryService`).
 */
export const DEFAULT_KITS: Record<InstrumentType, string> = { drums: 'virtuosity', bass: 'meatbass', piano: 'steinway', trumpet: 'vsco', trombone: 'olds', sax: 'vcsl-tenor' };

/** The default instrument of a kind. */
export const defaultInstrument = (type: InstrumentType): Instrument => ({ type, kit: DEFAULT_KITS[type] });

/** Newest kit format the app reads. */
export const KIT_FORMAT = 1;

/** Why a kit cannot be used (i18n `kitProblem.<code>`). */
export type KitProblem = 'json' | 'format' | 'id' | 'type' | 'folder' | 'notes' | 'range';

/**
 * Checks a kit.json found in `<type>/<id>/`; undefined when it can be used. The sample files are not
 * checked here: one missing when the kit loads only silences its layer.
 */
export function validateKit(kit: unknown, type: string, id: string): KitProblem | undefined {
  if (!kit || typeof kit !== 'object' || Array.isArray(kit)) return 'json';
  const k = kit as Partial<DrumKit>;
  if (!Number.isInteger(k.format) || k.format! < 1 || k.format! > KIT_FORMAT) return 'format';
  if (typeof k.id !== 'string' || !/^[a-z0-9-]+$/.test(k.id) || k.id !== id) return 'id';
  // no import of the kinds at run time: the build script (scripts/kits.mjs) runs this file as is
  const instrument = k.instrument ?? 'drums';
  if (!Object.hasOwn(DEFAULT_KITS, instrument)) return 'type';
  if (instrument !== type) return 'folder';
  const notes = k.notes && typeof k.notes === 'object' ? Object.values(k.notes) : [];
  const playable = notes.some((p) => Array.isArray(p?.layers) && p.layers.some((l) => Array.isArray(l?.samples) && l.samples.some((s) => typeof s === 'string' && s)));
  if (!playable) return 'notes';
  if (k.pitched && !(Number.isInteger(k.range?.lo) && Number.isInteger(k.range?.hi) && k.range!.lo <= k.range!.hi)) return 'range';
  return undefined;
}

/** Piece a note plays (through the aliases), with its note number; undefined when the kit lacks it. */
export function kitPiece(kit: DrumKit, note: number): { note: number; piece: KitPiece } | undefined {
  const own = kit.notes[note];
  if (own) return { note, piece: own };
  const alias = kit.aliases?.[note];
  return alias !== undefined && kit.notes[alias] ? { note: alias, piece: kit.notes[alias] } : undefined;
}

/**
 * What a note plays: the piece (or the nearest sampled note of a pitched kit) and the speed of its samples
 * (1 for drums); undefined when the kit does not play it.
 */
export function kitVoice(kit: DrumKit, note: number): { piece: KitPiece; rate: number } | undefined {
  if (!kit.pitched) {
    const found = kitPiece(kit, note);
    return found && { piece: found.piece, rate: 1 };
  }
  if (kit.range && (note < kit.range.lo || note > kit.range.hi)) return undefined;
  let root: number | undefined;
  for (const key of Object.keys(kit.notes)) {
    const n = Number(key);
    // on a tie the sample above: shifted down it keeps its brightness better
    if (root === undefined || Math.abs(n - note) < Math.abs(root - note) || (Math.abs(n - note) === Math.abs(root - note) && n > root)) root = n;
  }
  return root === undefined ? undefined : { piece: kit.notes[root], rate: 2 ** ((note - root) / 12) };
}

/** Fade (s) that joins the end of a loop to its start. */
const LOOP_JOIN = 0.01;

/**
 * Joins the end of a loop to its start in a decoded channel (changed in place): the file already fades one into the
 * other, but the encoding leaves small differences there, heard as a tick at every pass on a clean sound like an organ.
 */
export function joinLoop(data: Float32Array, sampleRate: number, loop: { start: number; end: number }): void {
  const start = Math.round(loop.start * sampleRate);
  const end = Math.round(loop.end * sampleRate);
  const n = Math.min(Math.round(LOOP_JOIN * sampleRate), start, end - start);
  if (n <= 0 || end > data.length) return;
  for (let i = 0; i < n; i++) {
    const t = (i + 1) / n;
    data[end - n + i] += t * (data[start - n + i] - data[end - n + i]);
  }
}

/** Notes a kit plays, from the lowest. */
export function kitNotes(kit: DrumKit): number[] {
  if (kit.pitched && kit.range) return Array.from({ length: kit.range.hi - kit.range.lo + 1 }, (_, i) => kit.range!.lo + i);
  return Object.keys(kit.notes)
    .map(Number)
    .sort((a, b) => a - b);
}

/** Notes an empty clip of a pitched kit suggests: the middle of a piano, the low middle of a horn, the low strings of a bass. */
export function usualNotes(kit: DrumKit): number[] {
  if (kit.polyphonic) return [64, 60];
  return kit.instrument ? (USUAL_NOTES[kit.instrument] ?? [33, 28]) : [33, 28];
}
const USUAL_NOTES: Partial<Record<InstrumentType, number[]>> = { trumpet: [69, 62], trombone: [53, 46], sax: [62, 55] };

/** Highest note of a pitched kit the note editor shows at first when the clip is empty. */
export function usualTop(kit: DrumKit | null | undefined): number {
  if (kit?.polyphonic) return 72;
  return { trumpet: 77, trombone: 62, sax: 70 }[kit?.instrument as string] ?? 47;
}

/** A note moved by octaves into `range` (as close as it can get when the range spans less than an octave). */
export function foldIntoRange(note: number, range: { lo: number; hi: number }): number {
  while (note < range.lo && note + 12 <= 127) note += 12;
  while (note > range.hi && note - 12 >= 0) note -= 12;
  return note;
}

const NOTE_NAMES =['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
const NOTE_STEPS: Record<string, number> = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };

/** Name of a MIDI note: C4 = 60 (the middle C), sharps for the black keys. */
export const noteName = (note: number) => `${NOTE_NAMES[note % 12]}${Math.floor(note / 12) - 1}`;

/** MIDI note of a name like E1, F#2, Bb1 (C4 = 60); undefined when it is not one. */
export function parseNoteName(name: string): number | undefined {
  const m = /^([A-Ga-g])([#b♯♭]?)(-?\d)$/.exec(name.trim());
  if (!m) return undefined;
  const accidental = m[2] === '#' || m[2] === '♯' ? 1 : m[2] === 'b' || m[2] === '♭' ? -1 : 0;
  const note = (Number(m[3]) + 1) * 12 + NOTE_STEPS[m[1].toUpperCase()] + accidental;
  return note >= 0 && note <= 127 ? note : undefined;
}

/** dB below the first layer at velocity 1. */
const SOFTEST = 12;

/**
 * Layer a velocity plays and the gain (dB) to apply to it: inside a layer the level is interpolated
 * in dB from the level of the layer below (at its top velocity) to the level of the layer (at its own
 * top), so the loudness grows smoothly with few layers; under the first one down to -12 dB at velocity 1.
 */
export function velocityLayer(piece: KitPiece, vel: number): { layer: KitLayer; gainDb: number } {
  const layers = piece.layers;
  let i = layers.findIndex((l) => vel <= l.hi);
  if (i < 0) i = layers.length - 1;
  const layer = layers[i];
  const below = i > 0 ? { vel: layers[i - 1].hi, db: layers[i - 1].db } : { vel: 1, db: layer.db - SOFTEST };
  const span = layer.hi - below.vel;
  const fraction = span > 0 ? Math.min(1, Math.max(0, (vel - below.vel) / span)) : 1;
  return { layer, gainDb: (below.db - layer.db) * (1 - fraction) };
}
