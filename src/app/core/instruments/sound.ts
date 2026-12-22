import type { Instrument, InstrumentSound } from '../montage/montage.model';

/** Ranges of the sound of an instrument (see InstrumentSound); the release goes from a cut to a long tail. */
export const SOUND_LIMITS = {
  attack: { min: -1, max: 1 },
  release: { min: 0.02, max: 3 },
  dynamics: { min: 0, max: 2 },
} as const;

/** Release (s) of a pitched kit that does not say its own. */
export const DEFAULT_RELEASE = 0.05;

/** Fade in (s) of the softest attack; the way there is quadratic, finer near the attack of the sample. */
const SOFTEST_FADE = 0.4;
/** Rise (dB) of the strongest attack over the rest of the note, and the time (s) it takes to go. */
const STRONGEST_BOOST = 9;
const BOOST_TIME = 0.08;
/** Velocity left as it is by the dynamics: the normal hit of the editor is a little above. */
const PIVOT = 80;

const clamp = (value: number, { min, max }: { min: number; max: number }) => Math.min(max, Math.max(min, value));

/** A sound with valid values only, those left as the kit has them omitted; undefined when none is left. */
export function sanitizeSound(sound: unknown): InstrumentSound | undefined {
  if (!sound || typeof sound !== 'object') return undefined;
  const given = sound as Record<string, unknown>;
  const out: InstrumentSound = {};
  for (const id of ['attack', 'release', 'dynamics'] as const) {
    const value = given[id];
    if (typeof value !== 'number' || !Number.isFinite(value)) continue;
    const valid = clamp(value, SOUND_LIMITS[id]);
    if (id === 'release' || valid !== (id === 'attack' ? 0 : 1)) out[id] = valid;
  }
  return Object.keys(out).length ? out : undefined;
}

/** An instrument with some values of its sound changed (undefined: as the kit has it again). */
export function withSound(instrument: Instrument, change: InstrumentSound): Instrument {
  const { sound, ...rest } = instrument;
  const next = sanitizeSound({ ...sound, ...change });
  return next ? { ...rest, sound: next } : rest;
}

/** Velocity a note is played at: farther from or nearer to the middle one than written. */
export function playedVelocity(vel: number, sound: InstrumentSound | undefined): number {
  const dynamics = sound?.dynamics ?? 1;
  return dynamics === 1 ? vel : clamp(Math.round(PIVOT + (vel - PIVOT) * dynamics), { min: 1, max: 127 });
}

/** Level at the strike of a note (1 = the one of the sample) and the time (s) it takes to get to 1. */
export interface AttackShape {
  from: number;
  time: number;
}

/** The attack of a sound; undefined when it is the one of the samples. */
export function attackShape(sound: InstrumentSound | undefined): AttackShape | undefined {
  const attack = sound?.attack;
  if (!attack) return undefined;
  return attack < 0 ? { from: 0, time: SOFTEST_FADE * attack ** 2 } : { from: 10 ** ((STRONGEST_BOOST * attack) / 20), time: BOOST_TIME };
}

/**
 * Automates the gain of a note, struck at context time `at` and heard from `start` (later when the playback starts in
 * the middle of it): its attack, then from `off` its release. Without either the gain stays at `level`.
 */
export function automateNote(param: AudioParam, level: number, at: number, start: number, attack?: AttackShape, off?: number, release = 0): void {
  const levelAt = (time: number) => level * (attack ? attack.from + (1 - attack.from) * Math.min(1, Math.max(0, time - at) / attack.time) : 1);
  param.value = levelAt(start);
  if (attack && start < at + attack.time) {
    param.setValueAtTime(levelAt(start), start);
    // a note shorter than its attack never gets to the full level
    const reached = Math.min(at + attack.time, off ?? Infinity);
    if (reached > start) param.linearRampToValueAtTime(levelAt(reached), reached);
  }
  if (off === undefined) return;
  param.setValueAtTime(levelAt(off), off);
  param.linearRampToValueAtTime(0, off + release);
}
