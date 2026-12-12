/** A velocity layer of a piece of a kit. */
export interface KitLayer {
  /** Velocities of the layer, 1..127. */
  lo: number;
  hi: number;
  /** Level of the attack of the layer (RMS of the first 100 ms), dBFS. */
  db: number;
  /** Variants of the hit, alternated (file names in the kit folder). */
  samples: string[];
}

/** A piece of a kit, played by one MIDI note. */
export interface KitPiece {
  /** Short name (MCP, grid). */
  name: string;
  /** Group the piece belongs to, cut by the pieces that choke it (e.g. the open hi-hat in 'hh'). */
  group?: string;
  /** Groups this piece cuts when hit. */
  chokes?: string[];
  /** From the softest to the loudest. */
  layers: KitLayer[];
}

/** public/instruments/drums/<id>/kit.json (built by scripts/build-drumkit.mjs). */
export interface DrumKit {
  id: string;
  name: string;
  description?: string;
  source?: string;
  url?: string;
  license?: string;
  sampleRate?: number;
  /** By MIDI note number. */
  notes: Record<string, KitPiece>;
  /** Other General MIDI notes that play a piece of the kit. */
  aliases?: Record<string, number>;
}

/** Kits of drums shipped with the app (folders in public/instruments/drums). */
export const DRUM_KITS = ['virtuosity'];
export const DEFAULT_DRUM_KIT = 'virtuosity';

/** URL of a file of a drum kit. */
export const drumKitUrl = (kit: string, file: string) => `instruments/drums/${encodeURIComponent(kit)}/${encodeURIComponent(file)}`;

/** Piece a note plays (through the aliases), with its note number; undefined when the kit lacks it. */
export function kitPiece(kit: DrumKit, note: number): { note: number; piece: KitPiece } | undefined {
  const own = kit.notes[note];
  if (own) return { note, piece: own };
  const alias = kit.aliases?.[note];
  return alias !== undefined && kit.notes[alias] ? { note: alias, piece: kit.notes[alias] } : undefined;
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
