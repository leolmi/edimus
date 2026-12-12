import type { Tempo } from '../audio/tempo';
import { Clip, MidiClip, MidiNote, Montage, TrackClip, beatLength, isMidiClip, midiClipLength } from './montage.model';

/** Limits of the tempo of a MIDI clip (BPM). */
export const MIN_MIDI_BPM = 20;
export const MAX_MIDI_BPM = 400;
/** Longest MIDI clip (bars). */
export const MAX_MIDI_BARS = 2000;

const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));

/** Steady tempo of a MIDI clip, in the time of the clip (seconds from its start): its grid starts on a downbeat. */
export const midiTempo = (clip: MidiClip): Tempo => ({ bpm: clip.bpm, offset: 0, confidence: 1, beatsPerBar: clip.beatsPerBar });

/**
 * A MIDI clip seen as an audio clip whose source time is the time from its start (see `midiTempo`):
 * the grid code (snap, alignment) works on both.
 */
export const asGridClip = (clip: TrackClip): Clip =>
  isMidiClip(clip) ? { id: clip.id, sourceId: '', start: clip.start, offset: 0, duration: midiClipLength(clip), locked: clip.locked } : clip;

/** Seconds of a bar of a MIDI clip. */
export const barLength = (clip: MidiClip) => clip.beatsPerBar * beatLength(clip);

/** Beats of the whole clip. */
export const clipBeats = (clip: MidiClip) => clip.bars * clip.beatsPerBar;

/**
 * Notes sorted by beat (then note), the ones outside `[0, beats)` dropped, and one per beat and
 * note: two equal notes on the same beat are a mistake, the last one wins.
 */
export function normalizeNotes(notes: readonly MidiNote[], beats: number): MidiNote[] {
  const byKey = new Map<string, MidiNote>();
  for (const n of notes) {
    if (n.beat < -1e-9 || n.beat >= beats - 1e-9) continue;
    byKey.set(`${Math.round(n.beat * 1e6)}:${n.note}`, n);
  }
  return [...byKey.values()].sort((a, b) => a.beat - b.beat || a.note - b.note);
}

/** A MIDI clip read from a file (or given by the AI) checked and brought into range; null when unusable. */
export function sanitizeMidiClip(raw: unknown): MidiClip | null {
  const c = raw as Partial<MidiClip> | null;
  if (!c || typeof c !== 'object' || typeof c.start !== 'number' || typeof c.bpm !== 'number' || !(c.bpm > 0)) return null;
  const beatsPerBar = Math.round(clamp(Number(c.beatsPerBar) || 4, 1, 16));
  const bars = Math.round(clamp(Number(c.bars) || 1, 1, MAX_MIDI_BARS));
  const notes = (Array.isArray(c.notes) ? c.notes : [])
    .filter((n) => typeof n?.beat === 'number' && typeof n.note === 'number' && Number.isFinite(n.beat))
    .map((n) => {
      const note: MidiNote = { beat: n.beat, note: Math.round(clamp(n.note, 0, 127)), vel: Math.round(clamp(Number(n.vel) || 96, 1, 127)) };
      if (typeof n.len === 'number' && n.len > 0) note.len = n.len;
      return note;
    });
  const clip: MidiClip = {
    kind: 'midi',
    id: String(c.id ?? crypto.randomUUID()),
    start: Math.max(0, c.start),
    bpm: clamp(c.bpm, MIN_MIDI_BPM, MAX_MIDI_BPM),
    beatsPerBar,
    bars,
    notes: normalizeNotes(notes, bars * beatsPerBar),
  };
  if (typeof c.swing === 'number' && c.swing > 0) clip.swing = clamp(c.swing, 0, 1);
  if (typeof c.humanize === 'number' && c.humanize > 0) clip.humanize = clamp(c.humanize, 0, 1);
  if (c.locked) clip.locked = true;
  return clip;
}

/**
 * Bars `[from, to)` of a clip as a clip of its own, placed `shift` seconds after the start of the
 * original bar `from`; the notes travel with their bars. Null when empty.
 */
function bars(clip: MidiClip, from: number, to: number, shift = 0): MidiClip | null {
  if (to <= from) return null;
  const beats = from * clip.beatsPerBar;
  return {
    ...clip,
    id: from === 0 ? clip.id : crypto.randomUUID(),
    start: clip.start + from * barLength(clip) + shift,
    bars: to - from,
    notes: normalizeNotes(
      clip.notes.map((n) => ({ ...n, beat: n.beat - beats })),
      (to - from) * clip.beatsPerBar,
    ),
  };
}

/** Bar of a clip nearest to a timeline time (may be outside the clip). */
const nearestBar = (clip: MidiClip, time: number) => Math.round((time - clip.start) / barLength(clip));

/**
 * Portion `[from, to)` (timeline) of a MIDI clip, placed at `start`: the cuts go to the nearest bar line
 * (the grid of a clip starts on a downbeat), so the portion takes whole bars and `start` moves by as much
 * as the cut. Null when no whole bar is left.
 */
export function midiPortion(clip: MidiClip, from: number, to: number, start: number): MidiClip | null {
  const a = clamp(nearestBar(clip, Math.max(from, clip.start)), 0, clip.bars);
  const b = clamp(nearestBar(clip, Math.min(to, clip.start + midiClipLength(clip))), 0, clip.bars);
  const at = Math.max(from, clip.start);
  return bars(clip, a, b, start - at);
}

/**
 * Moves an edge of a MIDI clip to the bar line nearest to `time`, keeping at least one bar: the notes left
 * outside are dropped; moving the start back adds empty bars.
 */
export function trimMidiClip(clip: MidiClip, edge: 'start' | 'end', time: number): MidiClip {
  if (edge === 'end') {
    const count = Math.max(1, Math.min(MAX_MIDI_BARS, nearestBar(clip, time)));
    return count === clip.bars ? clip : { ...clip, bars: count, notes: normalizeNotes(clip.notes, count * clip.beatsPerBar) };
  }
  const bar = barLength(clip);
  // not before 0 on the timeline
  const first = Math.max(-Math.floor(clip.start / bar + 1e-9), Math.min(clip.bars - 1, nearestBar(clip, time)));
  if (first === 0) return clip;
  const beats = first * clip.beatsPerBar;
  const count = clip.bars - first;
  return {
    ...clip,
    start: clip.start + first * bar,
    bars: count,
    notes: normalizeNotes(
      clip.notes.map((n) => ({ ...n, beat: n.beat - beats })),
      count * clip.beatsPerBar,
    ),
  };
}

/** Splits a MIDI clip at the bar line nearest to `time`; null when that line is at an end of the clip. */
export function splitMidiClip(clip: MidiClip, time: number): [MidiClip, MidiClip] | null {
  const at = nearestBar(clip, time);
  if (at <= 0 || at >= clip.bars) return null;
  return [bars(clip, 0, at)!, bars(clip, at, clip.bars)!];
}

/** An empty MIDI clip. */
export const newMidiClip = (start: number, bpm: number, bars: number, beatsPerBar = 4): MidiClip => ({
  kind: 'midi',
  id: crypto.randomUUID(),
  start,
  bpm,
  beatsPerBar,
  bars,
  notes: [],
});

/** The montage with a MIDI clip replaced by `clip` (same id). */
export function withMidiClip(montage: Montage, clip: MidiClip): Montage {
  return {
    ...montage,
    tracks: montage.tracks.map((t) => (t.clips.some((c) => c.id === clip.id) ? { ...t, clips: t.clips.map((c) => (c.id === clip.id ? clip : c)) } : t)),
  };
}

/**
 * Sets the hit of a row of a drum editor on a beat: the notes of the row (`rowNotes`: the piece and
 * the notes playing it) on that beat go away, then `note` goes there with `vel` (null: none).
 */
export function setHit(clip: MidiClip, beat: number, rowNotes: readonly number[], note: number, vel: number | null): MidiClip {
  const kept = clip.notes.filter((n) => !(rowNotes.includes(n.note) && Math.abs(n.beat - beat) < 1e-6));
  const notes = vel === null ? kept : [...kept, { beat, note, vel: Math.round(clamp(vel, 1, 127)) }];
  return { ...clip, notes: normalizeNotes(notes, clipBeats(clip)) };
}

/** A hit of a MIDI clip as played: timeline time and velocity after swing and humanize. */
export interface MidiHit {
  time: number;
  note: number;
  vel: number;
  /** Order of the hit among the notes of the clip with the same note number (alternates the samples). */
  index: number;
}

/** Hash of a string to a 32-bit seed (FNV-1a). */
function seedOf(text: string): number {
  let h = 2166136261;
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 16777619);
  return h >>> 0;
}

/** Deterministic random value in [-1, 1) from a seed (mulberry32 step). */
function noise(seed: number): number {
  let t = (seed + 0x6d2b79f5) | 0;
  t = Math.imul(t ^ (t >>> 15), t | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  return (((t ^ (t >>> 14)) >>> 0) / 4294967296) * 2 - 1;
}

/** Largest timing change of humanize at 1 (s) and of the velocity. */
const HUMANIZE_TIME = 0.012;
const HUMANIZE_VEL = 12;

/**
 * Hits of a MIDI clip starting in `[from, until)` (timeline seconds), with swing and humanize applied.
 * Swing delays the off-beat sixteenths up to the triplet position (1/12 of a beat at 1); humanize moves
 * every hit a little in time and velocity, seeded by the clip id and the note, so every playback and
 * the export sound the same.
 */
export function midiHits(clip: MidiClip, from = -Infinity, until = Infinity): MidiHit[] {
  const beat = beatLength(clip);
  const end = clip.start + midiClipLength(clip);
  const swing = clip.swing ?? 0;
  const humanize = clip.humanize ?? 0;
  const seed = seedOf(clip.id);
  const counts = new Map<number, number>();
  const hits: MidiHit[] = [];
  clip.notes.forEach((n, i) => {
    const index = counts.get(n.note) ?? 0;
    counts.set(n.note, index + 1);
    let position = n.beat;
    if (swing > 0) {
      const inEighth = position - Math.floor(position * 2 + 1e-9) / 2;
      if (Math.abs(inEighth - 0.25) < 1e-6) position += swing / 12;
    }
    let time = clip.start + position * beat;
    let vel = n.vel;
    if (humanize > 0) {
      time += noise(seed + i * 2) * humanize * HUMANIZE_TIME;
      vel = Math.round(clamp(vel + noise(seed + i * 2 + 1) * humanize * HUMANIZE_VEL, 1, 127));
    }
    time = clamp(time, clip.start, end);
    if (time >= from && time < until) hits.push({ time, note: n.note, vel, index });
  });
  return hits.sort((a, b) => a.time - b.time);
}
