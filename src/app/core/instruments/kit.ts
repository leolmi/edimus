import type { Instrument, InstrumentType } from '../montage/montage.model';

/** A velocity layer of a piece of a kit. */
export interface KitLayer {
  /** Velocities of the layer, 1..127. */
  lo: number;
  hi: number;
  /** Level of the layer (RMS of the first 100 ms; of the first 0.4 s for the piano, of a second past the attack for the trumpet), dBFS. */
  db: number;
  /** Variants of the hit, alternated (file names in the kit folder). */
  samples: string[];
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
 * public/instruments/<type>/<id>/kit.json (built by scripts/build-drumkit.mjs, build-basskit.mjs, build-uprightkit.mjs, build-pianokit.mjs, build-trumpetkit.mjs, build-vscotrumpet.mjs).
 * A pitched kit (bass, piano, trumpet) has the sampled notes only: the others play the nearest one at another speed, and the notes last `len`.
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

/** Kits shipped with the app, with their kind (folders in public/instruments/<type>). */
const KITS: Record<string, InstrumentType> = { virtuosity: 'drums', growly: 'bass', meatbass: 'bass', sneakybass: 'bass', steinway: 'piano', vsco: 'trumpet', iowa: 'trumpet' };
export const DRUM_KITS = ['virtuosity'];
export const DEFAULT_DRUM_KIT = 'virtuosity';
export const BASS_KITS = ['meatbass', 'growly', 'sneakybass'];
export const DEFAULT_BASS_KIT = 'meatbass';
export const PIANO_KITS = ['steinway'];
export const TRUMPET_KITS = ['vsco', 'iowa'];
/** Kits of each kind of instrument (the first is the default). */
export const INSTRUMENT_KITS: Record<InstrumentType, readonly string[]> = { drums: DRUM_KITS, bass: BASS_KITS, piano: PIANO_KITS, trumpet: TRUMPET_KITS };

/** Default kit of each kind of instrument: shipped with the app, so it is always there. */
export const DEFAULT_KITS: Record<InstrumentType, string> = { drums: DEFAULT_DRUM_KIT, bass: DEFAULT_BASS_KIT, piano: 'steinway', trumpet: 'vsco' };

/** Kind of instrument of a kit (drums when unknown). */
export const kitType = (kit: string): InstrumentType => KITS[kit] ?? 'drums';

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

/** URL of a file of a kit. */
export const drumKitUrl = (kit: string, file: string) => `instruments/${kitType(kit)}/${encodeURIComponent(kit)}/${encodeURIComponent(file)}`;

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

/** Notes a kit plays, from the lowest. */
export function kitNotes(kit: DrumKit): number[] {
  if (kit.pitched && kit.range) return Array.from({ length: kit.range.hi - kit.range.lo + 1 }, (_, i) => kit.range!.lo + i);
  return Object.keys(kit.notes)
    .map(Number)
    .sort((a, b) => a - b);
}

/** Notes an empty clip of a pitched kit suggests: the middle of a piano, the low middle of a trumpet, the low strings of a bass. */
export function usualNotes(kit: DrumKit): number[] {
  if (kit.polyphonic) return [64, 60];
  return kit.instrument === 'trumpet' ? [69, 62] : [33, 28];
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
