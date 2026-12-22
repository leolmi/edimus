import type { Tempo } from '../audio/tempo';
import { MidiClip, MidiNote, Montage, PedalSpan, beatLength, beatUnit, midiClipLength } from './montage.model';
import { normalizePedal, pedaledEnd } from './pedal';

/** Limits of the tempo of a MIDI clip (BPM). */
export const MIN_MIDI_BPM = 20;
export const MAX_MIDI_BPM = 400;
/** Longest MIDI clip (bars). */
export const MAX_MIDI_BARS = 2000;

const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));

/** Steady tempo of a MIDI clip, in the time of the clip (seconds from its start): its grid starts on a downbeat. */
export const midiTempo = (clip: MidiClip): Tempo => ({ bpm: clip.bpm, offset: 0, confidence: 1, beatsPerBar: clip.beatsPerBar });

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

/** The clip with these presses of the pedal, the parts outside its bars cut away (no field without any). */
export function withPedal(clip: MidiClip, spans: readonly PedalSpan[] | undefined): MidiClip {
  const { pedal: _, ...rest } = clip;
  const pedal = normalizePedal(spans ?? [], clipBeats(clip));
  return pedal.length ? { ...rest, pedal } : rest;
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
      if (n.tie === true && note.len) note.tie = true;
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
  if (Number(c.beatUnit) === 8) clip.beatUnit = 8;
  if (typeof c.swing === 'number' && c.swing > 0) clip.swing = clamp(c.swing, 0, 1);
  if (typeof c.humanize === 'number' && c.humanize > 0) clip.humanize = clamp(c.humanize, 0, 1);
  if (c.locked) clip.locked = true;
  if (c.muted) clip.muted = true;
  if (typeof c.group === 'string' && c.group) clip.group = c.group;
  const pedal = (Array.isArray(c.pedal) ? c.pedal : []).filter((s) => Number.isFinite(s?.beat) && Number.isFinite(s.len));
  return withPedal(clip, pedal);
}

/**
 * Bars `[from, to)` of a clip as a clip of its own, placed `shift` seconds after the start of the
 * original bar `from`; the notes travel with their bars. Null when empty.
 */
function bars(clip: MidiClip, from: number, to: number, shift = 0): MidiClip | null {
  if (to <= from) return null;
  return shiftBars({ ...clip, id: from === 0 ? clip.id : crypto.randomUUID(), start: clip.start + from * barLength(clip) + shift }, from, to - from);
}

/** A clip with its notes and pedal moved back by `first` bars and `count` bars long: what falls outside is dropped. */
function shiftBars(clip: MidiClip, first: number, count: number): MidiClip {
  const beats = first * clip.beatsPerBar;
  const notes = normalizeNotes(
    clip.notes.map((n) => ({ ...n, beat: n.beat - beats })),
    count * clip.beatsPerBar,
  );
  return withPedal(
    { ...clip, bars: count, notes },
    clip.pedal?.map((s) => ({ ...s, beat: s.beat - beats })),
  );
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
    return count === clip.bars ? clip : shiftBars(clip, 0, count);
  }
  const bar = barLength(clip);
  // not before 0 on the timeline
  const first = Math.max(-Math.floor(clip.start / bar + 1e-9), Math.min(clip.bars - 1, nearestBar(clip, time)));
  if (first === 0) return clip;
  return shiftBars({ ...clip, start: clip.start + first * bar }, first, clip.bars - first);
}

/** Splits a MIDI clip at the bar line nearest to `time`; null when that line is at an end of the clip. */
export function splitMidiClip(clip: MidiClip, time: number): [MidiClip, MidiClip] | null {
  const at = nearestBar(clip, time);
  if (at <= 0 || at >= clip.bars) return null;
  return [bars(clip, 0, at)!, bars(clip, at, clip.bars)!];
}

/** An empty MIDI clip. */
export const newMidiClip = (start: number, bpm: number, bars: number, beatsPerBar = 4, unit: 4 | 8 = 4): MidiClip => ({
  kind: 'midi',
  id: crypto.randomUUID(),
  start,
  bpm,
  beatsPerBar,
  ...(unit === 8 ? { beatUnit: 8 as const } : {}),
  bars,
  notes: [],
});

/** Meters offered for a MIDI clip, as beats per bar and note of the beat. */
export const MIDI_METERS: readonly { beatsPerBar: number; beatUnit: 4 | 8 }[] = [
  { beatsPerBar: 2, beatUnit: 4 },
  { beatsPerBar: 3, beatUnit: 4 },
  { beatsPerBar: 4, beatUnit: 4 },
  { beatsPerBar: 5, beatUnit: 4 },
  { beatsPerBar: 6, beatUnit: 4 },
  { beatsPerBar: 7, beatUnit: 4 },
  { beatsPerBar: 3, beatUnit: 8 },
  { beatsPerBar: 5, beatUnit: 8 },
  { beatsPerBar: 6, beatUnit: 8 },
  { beatsPerBar: 7, beatUnit: 8 },
  { beatsPerBar: 9, beatUnit: 8 },
  { beatsPerBar: 12, beatUnit: 8 },
];

/**
 * Tempo, meter and length of a MIDI clip changed: the notes keep their beats (and so their time while the
 * tempo stays), fewer bars drop the notes left outside.
 */
export function retimeMidiClip(clip: MidiClip, change: { bpm?: number; beatsPerBar?: number; beatUnit?: 4 | 8; bars?: number }): MidiClip {
  // sanitizeMidiClip keeps beatUnit only when it is 8
  return sanitizeMidiClip({ ...clip, ...change, beatUnit: (change.beatUnit ?? beatUnit(clip)) as 8 })!;
}

/** The montage with a MIDI clip replaced by `clip` (same id). */
export function withMidiClip(montage: Montage, clip: MidiClip): Montage {
  return {
    ...montage,
    tracks: montage.tracks.map((t) => (t.clips.some((c) => c.id === clip.id) ? { ...t, clips: t.clips.map((c) => (c.id === clip.id ? clip : c)) } : t)),
  };
}

/**
 * Sets the hit of a row of a drum editor on a beat: the notes of the row (`rowNotes`: the piece and
 * the notes playing it) on that beat go away, then `note` goes there with `vel` (null: none) and `len` (beats; none
 * for the drums).
 */
export function setHit(clip: MidiClip, beat: number, rowNotes: readonly number[], note: number, vel: number | null, len?: number): MidiClip {
  const kept = clip.notes.filter((n) => !(rowNotes.includes(n.note) && Math.abs(n.beat - beat) < 1e-6));
  const hit: MidiNote = { beat, note, vel: Math.round(clamp(vel ?? 1, 1, 127)) };
  if (len && len > 0) hit.len = len;
  // a change of velocity or length keeps the tie
  if (hit.len && clip.notes.some((n) => n.tie && n.note === note && Math.abs(n.beat - beat) < 1e-6)) hit.tie = true;
  const notes = vel === null ? kept : [...kept, hit];
  return { ...clip, notes: normalizeNotes(notes, clipBeats(clip)) };
}

/** Key of a note of a clip: its beat and note number (at most one note per beat and note). */
export const noteKey = (n: Pick<MidiNote, 'beat' | 'note'>) => `${Math.round(n.beat * 1e6)}:${n.note}`;

/** The notes of a clip whose key is in `keys` changed by `change` (null: removed). */
export function editNotes(clip: MidiClip, keys: ReadonlySet<string>, change: (note: MidiNote) => MidiNote | null): MidiClip {
  const notes = clip.notes.flatMap((n) => {
    if (!keys.has(noteKey(n))) return [n];
    const next = change(n);
    return next ? [{ ...next, vel: Math.round(clamp(next.vel, 1, 127)) }] : [];
  });
  return { ...clip, notes: normalizeNotes(notes, clipBeats(clip)) };
}

/**
 * The notes of a clip whose key is in `keys` changed by `change` (place, note, velocity, length), with the keys they
 * have then: a note moved outside the clip stays where it was, a length past the end of the clip is cut there. A note
 * moved onto another one of the same pitch takes its place.
 */
export function changeNotes(clip: MidiClip, keys: ReadonlySet<string>, change: (note: MidiNote) => MidiNote): { clip: MidiClip; keys: Set<string> } {
  const beats = clipBeats(clip);
  const kept: MidiNote[] = [];
  const changed: MidiNote[] = [];
  for (const n of clip.notes) {
    if (!keys.has(noteKey(n))) {
      kept.push(n);
      continue;
    }
    const next = change(n);
    const beat = Math.round(next.beat * 1e6) / 1e6;
    if (!(beat >= 0 && beat < beats - 1e-9)) {
      changed.push(n);
      continue;
    }
    const note: MidiNote = { beat, note: Math.round(clamp(next.note, 0, 127)), vel: Math.round(clamp(next.vel, 1, 127)) };
    if (next.len && next.len > 0) note.len = Math.min(next.len, beats - beat);
    if (next.tie && note.len) note.tie = true;
    changed.push(note);
  }
  // the changed notes last: on the place of another note they win
  const next = { ...clip, notes: normalizeNotes([...kept, ...changed], beats) };
  const present = new Set(next.notes.map(noteKey));
  return { clip: next, keys: new Set(changed.map(noteKey).filter((k) => present.has(k))) };
}

/**
 * Notes copied for a later paste: beats in quarter notes from the first one, so they paste with the same rhythm
 * into a clip with another note of the beat (6/8).
 */
export type CopiedNotes = readonly MidiNote[];

/** The notes of a clip whose key is in `keys`, copied (empty when none). */
export function copyNotes(clip: MidiClip, keys: ReadonlySet<string>): CopiedNotes {
  const picked = clip.notes.filter((n) => keys.has(noteKey(n)));
  if (!picked.length) return [];
  const first = Math.min(...picked.map((n) => n.beat));
  const toQuarters = 4 / beatUnit(clip);
  return picked.map((n) => ({ ...n, beat: (n.beat - first) * toQuarters, ...(n.len ? { len: n.len * toQuarters } : {}) }));
}

/**
 * Copied notes pasted with the first one on `beat`: they take the place of the equal notes there, the ones past
 * the end of the clip are left out. Returns the clip and the keys of the notes pasted.
 */
export function pasteNotes(clip: MidiClip, copied: CopiedNotes, beat: number): { clip: MidiClip; keys: Set<string> } {
  const fromQuarters = beatUnit(clip) / 4;
  // rounded as the keys, so that the pasted notes find the cells of the grid
  const pasted = copied.map((n) => ({
    ...n,
    beat: Math.round((beat + n.beat * fromQuarters) * 1e6) / 1e6,
    ...(n.len ? { len: n.len * fromQuarters } : {}),
  }));
  const next = { ...clip, notes: normalizeNotes([...clip.notes, ...pasted], clipBeats(clip)) };
  const keys = new Set(next.notes.map(noteKey));
  return { clip: next, keys: new Set(pasted.map(noteKey).filter((k) => keys.has(k))) };
}

/** True for a note lasting up to the end of its clip: the ones that can be tied to the next clip. */
export const reachesEnd = (clip: MidiClip, n: MidiNote) => !!n.len && n.beat + n.len >= clipBeats(clip) - 1e-6;

/** Ties of a clip: the timeline time its tied notes are released at, and its notes that only go on from the clip before. */
export interface ClipTies {
  ends: Map<MidiNote, number>;
  continued: Set<MidiNote>;
}

/**
 * The notes tied between the clips of a track, as they follow each other in time (also unrolled along a sequence): a
 * tied note is joined to the same note at the start of a clip beginning right there, through any number of clips.
 */
export function resolveTies(clips: readonly MidiClip[], pedal = false): Map<MidiClip, ClipTies> {
  const ties = new Map<MidiClip, ClipTies>(clips.map((c) => [c, { ends: new Map(), continued: new Set() }]));
  const startOf = (c: MidiClip) => c.start + (c.played?.from ?? 0) * beatLength(c);
  // from the last clip, so that the end of a note held through more clips is known
  for (const clip of [...clips].sort((a, b) => startOf(b) - startOf(a))) {
    const tied = clip.notes.filter((n) => n.tie && reachesEnd(clip, n));
    // a sequence leaving in the middle of the clip never gets to its end
    if (!tied.length || (clip.played && clip.played.to < clipBeats(clip) - 1e-6)) continue;
    const next = clips.find((c) => c !== clip && Math.abs(startOf(c) - clip.start - midiClipLength(clip)) < 0.01);
    if (!next) continue;
    const { ends, continued } = ties.get(next)!;
    const first = next.played?.from ?? 0;
    const last = next.played?.to ?? clipBeats(next);
    for (const n of tied) {
      const same = next.notes.find((m) => m.note === n.note && m.len && Math.abs(m.beat - first) < 1e-6);
      if (!same) continue;
      const released = pedal ? pedaledEnd(next.pedal, same.beat + same.len!) : same.beat + same.len!;
      ties.get(clip)!.ends.set(n, ends.get(same) ?? next.start + Math.min(last, swungBeat(next, released)) * beatLength(next));
      continued.add(same);
    }
  }
  return ties;
}

/** A hit of a MIDI clip as played: timeline time and velocity after swing and humanize. */
export interface MidiHit {
  time: number;
  note: number;
  vel: number;
  /** Order of the hit among the notes of the clip with the same note number (alternates the samples). */
  index: number;
  /** Seconds the note is held, by its key or by the pedal (from `len`, the swing applied to its end too; never past the clip); absent without `len`. */
  duration?: number;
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

/** Largest timing change of humanize at 1 (s) and of the velocity: a player is a few ms off, ±12 ms was not heard at 0.2-0.4. */
const HUMANIZE_TIME = 0.03;
const HUMANIZE_VEL = 12;

/** Beat where a note on `beat` plays with the swing of the clip: the off-beat sixteenths move up to the triplet position. */
export function swungBeat(clip: MidiClip, beat: number): number {
  const swing = clip.swing ?? 0;
  if (swing <= 0) return beat;
  // a sixteenth in beats, and the pair of sixteenths of an eighth
  const sixteenth = beatUnit(clip) / 16;
  const pair = 2 * sixteenth;
  const inEighth = beat - Math.floor(beat / pair + 1e-9) * pair;
  return Math.abs(inEighth - sixteenth) < 1e-6 ? beat + (swing * pair) / 6 : beat;
}

/**
 * Hits of a MIDI clip starting in `[from, until)` (timeline seconds), with swing and humanize applied.
 * Swing delays the off-beat sixteenths up to the triplet position (1/6 of an eighth at 1); humanize moves
 * every hit a little in time and velocity, seeded by the clip id and the note, so every playback and
 * the export sound the same. `pedal`: the instrument has the sustain pedal, the one of the clip holds the notes.
 * `ties`: the ones of the clip (`resolveTies`), whose continued notes are not struck again.
 */
export function midiHits(clip: MidiClip, from = -Infinity, until = Infinity, pedal = false, ties?: ClipTies): MidiHit[] {
  const beat = beatLength(clip);
  // the beats played, when a sequence enters or leaves in the middle of the clip
  const first = clip.played?.from ?? 0;
  const last = clip.played?.to ?? clipBeats(clip);
  const start = clip.start + first * beat;
  const end = clip.start + last * beat;
  const humanize = clip.humanize ?? 0;
  const seed = seedOf(clip.id);
  const counts = new Map<number, number>();
  const hits: MidiHit[] = [];
  clip.notes.forEach((n, i) => {
    const index = counts.get(n.note) ?? 0;
    counts.set(n.note, index + 1);
    if (n.beat < first - 1e-6 || n.beat >= last - 1e-6 || ties?.continued.has(n)) return;
    let time = clip.start + swungBeat(clip, n.beat) * beat;
    let vel = n.vel;
    if (humanize > 0) {
      time += noise(seed + i * 2) * humanize * HUMANIZE_TIME;
      vel = Math.round(clamp(vel + noise(seed + i * 2 + 1) * humanize * HUMANIZE_VEL, 1, 127));
    }
    time = clamp(time, start, end);
    if (time < from || time >= until) return;
    const hit: MidiHit = { time, note: n.note, vel, index };
    if (n.len) {
      const released = pedal ? pedaledEnd(clip.pedal, n.beat + n.len) : n.beat + n.len;
      hit.duration = Math.max(0.01, (ties?.ends.get(n) ?? Math.min(end, clip.start + swungBeat(clip, released) * beat)) - time);
    }
    hits.push(hit);
  });
  return hits.sort((a, b) => a.time - b.time);
}
