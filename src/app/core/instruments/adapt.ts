import { clipBeats, normalizeNotes } from '../montage/midi';
import { MidiClip, MidiNote, beatUnit } from '../montage/montage.model';
import { DrumKit, foldIntoRange } from './kit';

/** Octaves a part can be moved by, up or down. */
export const MAX_OCTAVES = 5;

/** Notes this close (quarter notes) are a chord, also when played a little spread. */
const CHORD_SPREAD = 0.08;
/** Overlap (quarter notes) of two notes played legato: the second one is still the melody. */
const LEGATO = 0.125;

/** What the adaptation of a part to another instrument does. */
export interface AdaptReport {
  /** Octaves the whole part moves by. */
  octaves: number;
  /** Notes of the adapted part. */
  notes: number;
  /** Notes still out of the range after the move, taken into it by octaves of their own. */
  folded: number;
  /** Notes left out: the other voices, for an instrument playing one note at a time. */
  dropped: number;
  /** The presses of the pedal go away. */
  pedal: boolean;
}

const endOf = (n: MidiNote) => n.beat + (n.len ?? 0);

/** One voice of a part: the highest note of every chord (the lowest with `low`), without the ones struck under a note of that voice still held. */
function oneVoice(clip: MidiClip, low: boolean, polyphonic: boolean): MidiNote[] {
  const quarter = beatUnit(clip) / 4;
  const leads = (a: MidiNote, b: MidiNote) => (low ? a.note < b.note : a.note > b.note);
  // an instrument with one voice plays the quick notes one after the other: only the ones together are a chord
  const spread = polyphonic ? CHORD_SPREAD * quarter : 1e-6;
  const kept: MidiNote[] = [];
  for (let i = 0; i < clip.notes.length; ) {
    const from = clip.notes[i].beat;
    let top = clip.notes[i];
    for (; i < clip.notes.length && clip.notes[i].beat - from <= spread; i++) if (leads(clip.notes[i], top)) top = clip.notes[i];
    const held = kept.at(-1);
    if (polyphonic && held && leads(held, top) && Math.min(endOf(held), endOf(top)) - top.beat > LEGATO * quarter) continue;
    kept.push(top);
  }
  return kept;
}

/** The notes ending at the latest where the next one starts, as an instrument with one voice plays them. */
function withoutOverlaps(notes: readonly MidiNote[]): MidiNote[] {
  return notes.map((n, i) => {
    const next = notes.slice(i + 1).find((m) => m.beat > n.beat + 1e-4);
    if (!next || (n.len && endOf(n) <= next.beat + 1e-9)) return n;
    // cut before the end of the clip: nothing to tie
    const { tie: _, ...rest } = n;
    return { ...rest, len: next.beat - n.beat };
  });
}

/** Octaves that leave the fewest notes out of the range, then the smallest move, then the nearest to the middle of the range. */
function bestOctaves(notes: readonly MidiNote[], range: { lo: number; hi: number }): number {
  if (!notes.length) return 0;
  const mean = notes.reduce((sum, n) => sum + n.note, 0) / notes.length;
  const middle = (range.lo + range.hi) / 2;
  const score = (octaves: number) => [
    notes.filter((n) => n.note + octaves * 12 < range.lo || n.note + octaves * 12 > range.hi).length,
    Math.abs(octaves),
    Math.abs(mean + octaves * 12 - middle),
  ];
  let best = 0;
  for (let k = -MAX_OCTAVES; k <= MAX_OCTAVES; k++) {
    const [a, b] = [score(k), score(best)];
    const i = a.findIndex((v, j) => v !== b[j]);
    if (i >= 0 && a[i] < b[i]) best = k;
  }
  return best;
}

/**
 * The clips of a track written for a pitched instrument (`from`) adapted to another one (`to`): one voice when it plays
 * one note at a time, every clip moved by the same octaves (`octaves`; absent: the ones that suit the range), the notes
 * still outside taken into the range one by one. The key stays, place and timing of the clips too.
 */
export function adaptClips(clips: readonly MidiClip[], from: DrumKit, to: DrumKit, octaves?: number): { clips: MidiClip[]; report: AdaptReport } {
  const range = to.range ?? { lo: 0, hi: 127 };
  const voices = clips.map((clip) => {
    const notes = to.polyphonic ? clip.notes : oneVoice(clip, to.instrument === 'bass', !!from.polyphonic);
    // the overlaps not heard on one voice would ring on the other instrument, and the other way round
    return !!from.polyphonic !== !!to.polyphonic ? withoutOverlaps(notes) : notes;
  });
  const shift = octaves ?? bestOctaves(voices.flat(), range);
  let folded = 0;
  const adapted = clips.map((clip, i): MidiClip => {
    const notes = voices[i].map((n) => {
      const moved = n.note + shift * 12;
      const note = foldIntoRange(moved, range);
      if (note !== moved) folded++;
      return { ...n, note };
    });
    const { pedal, ...rest } = clip;
    return { ...rest, ...(pedal && to.polyphonic ? { pedal } : {}), notes: normalizeNotes(notes, clipBeats(clip)) };
  });
  const count = (list: readonly MidiClip[]) => list.reduce((sum, c) => sum + c.notes.length, 0);
  return {
    clips: adapted,
    report: {
      octaves: shift,
      notes: count(adapted),
      folded,
      dropped: count(clips) - count(adapted),
      pedal: !!from.polyphonic && !to.polyphonic && clips.some((c) => !!c.pedal?.length),
    },
  };
}
