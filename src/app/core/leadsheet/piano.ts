/**
 * The part of a piano (see docs/leadsheet.md): which hand plays each note, and which notes are held under others. Pure
 * functions on notes placed in beats.
 */

/** A note placed in the beats of a stretch of music. */
export interface Placed {
  from: number;
  to: number;
  note: number;
  /** Held from the section before. */
  tied?: boolean;
}

/** The middle C: chords are divided there between the two staves. */
const MIDDLE_C = 60;
/** Lowest note a line keeps on the upper staff and highest it keeps on the lower one: three ledger lines. */
const LOWEST_RIGHT = 52;
const HIGHEST_LEFT = 67;
/** Quarters between the notes of a rolled chord, one from the other and in all. */
const ROLL_STEP = 0.1;
const ROLL = 0.25;
/** Quarters a note is held under the next ones to be written so, and not cut where they begin (a legato is shorter). */
const HELD = 0.9;
const EPSILON = 1e-6;

/** The notes in order, those of a chord all starting with the first: a rolled one is written as a chord. `quarter`: beats in a quarter. */
function gather<T extends Placed>(notes: readonly T[], quarter: number): T[] {
  const sorted = [...notes].sort((a, b) => a.from - b.from || a.note - b.note);
  const out: T[] = [];
  let start = 0;
  sorted.forEach((n, i) => {
    const before = sorted[i - 1];
    const rolled = before && n.from - before.from <= ROLL_STEP * quarter + EPSILON && n.from - start <= ROLL * quarter + EPSILON && before.to > n.from + EPSILON && before.note !== n.note;
    if (!rolled) start = n.from;
    out.push({ ...n, from: start, to: n.to - (n.from - start) });
  });
  return out;
}

/** Starts of the notes, once each, in order. */
const startsOf = (notes: readonly Placed[]) => [...new Set(notes.map((n) => n.from))].sort((a, b) => a - b);

/** Notes one after the other: none starts with another, or goes on under more than the next. */
function isLine(notes: readonly Placed[]): boolean {
  const starts = startsOf(notes);
  return starts.length === notes.length && notes.every((n) => n.to <= (starts[starts.indexOf(n.from) + 2] ?? Infinity) + EPSILON);
}

/** The notes of each hand: a bar with a line stays on one staff when it can, everything else is divided at the middle C. */
function hands<T extends Placed>(notes: readonly T[], beatsPerBar: number): [T[], T[]] {
  const bars = new Map<number, T[]>();
  for (const n of notes) {
    const bar = Math.floor(n.from / beatsPerBar + EPSILON);
    bars.set(bar, [...(bars.get(bar) ?? []), n]);
  }
  const right: T[] = [];
  const left: T[] = [];
  for (const [, list] of [...bars].sort(([a], [b]) => a - b)) {
    const pitches = list.map((n) => n.note);
    const lowest = Math.min(...pitches);
    const highest = Math.max(...pitches);
    const mean = pitches.reduce((sum, p) => sum + p, 0) / pitches.length;
    let split = MIDDLE_C;
    if (isLine(list)) {
      if (lowest >= LOWEST_RIGHT && (mean >= MIDDLE_C || highest > HIGHEST_LEFT)) split = -Infinity;
      else if (highest <= HIGHEST_LEFT) split = Infinity;
    }
    for (const n of list) (n.note >= split ? right : left).push(n);
  }
  return [right, left];
}

/** The voices of a hand: the moving one and, when there are, the notes held under it. */
function voicesOf<T extends Placed>(notes: readonly T[], quarter: number): T[][] {
  const starts = startsOf(notes);
  const moving: T[] = [];
  const held: T[] = [];
  for (const n of notes) {
    const next = starts.find((s) => s > n.from + EPSILON);
    const last = held.at(-1);
    const free = !last || last.from === n.from || last.to <= n.from + ROLL * quarter;
    (next !== undefined && n.to - next >= HELD * quarter - EPSILON && free ? held : moving).push(n);
  }
  return held.length ? [moving, held] : [moving];
}

/** Notes of a piano by staff (upper, lower) and voice. */
export function pianoVoices<T extends Placed>(notes: readonly T[], meter: { beatsPerBar: number; beatUnit: number }): T[][][] {
  const quarter = meter.beatUnit / 4;
  return hands(gather(notes, quarter), meter.beatsPerBar).map((hand) => voicesOf(hand, quarter));
}

/** Whether a track of a piano needs two staves: chords, or an arpeggio down to the left hand. Not a theme written with its sound. */
export function needsTwoStaves(notes: readonly { beat: number; note: number }[]): boolean {
  if (!notes.length) return true;
  const starts = notes.map((n) => n.beat).sort((a, b) => a - b);
  const together = starts.filter((s, i) => i && s - starts[i - 1] < ROLL_STEP).length;
  return together > notes.length / 20 || notes.filter((n) => n.note < MIDDLE_C).length > notes.length / 3;
}
