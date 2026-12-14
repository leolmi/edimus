import type { PedalSpan } from './montage.model';

/** Beats under which two places are the same. */
const EPS = 1e-6;

const spanEnd = (s: PedalSpan) => s.beat + s.len;
const round = (value: number) => Math.round(value * 1e6) / 1e6;

/**
 * Presses of the pedal sorted, inside `[0, beats)` (the parts outside cut away) and never overlapping: a press
 * ends where a later one starts (a change of pedal).
 */
export function normalizePedal(spans: readonly PedalSpan[], beats: number): PedalSpan[] {
  const out: PedalSpan[] = [];
  const inside = spans
    .map((s) => ({ beat: Math.max(0, s.beat), end: Math.min(beats, spanEnd(s)) }))
    .filter((s) => s.end - s.beat > EPS)
    .sort((a, b) => a.beat - b.beat);
  for (const s of inside) {
    const last = out.at(-1);
    if (last && spanEnd(last) > s.beat + EPS) {
      last.len = round(s.beat - last.beat);
      if (last.len <= EPS) out.pop();
    }
    out.push({ beat: round(s.beat), len: round(s.end - s.beat) });
  }
  return out;
}

/** The pedal up in `[from, to)`: the presses across an edge keep the part outside. */
export function erasePedal(spans: readonly PedalSpan[], from: number, to: number): PedalSpan[] {
  return spans.flatMap((s) => {
    if (spanEnd(s) <= from + EPS || s.beat >= to - EPS) return [s];
    const parts: PedalSpan[] = [];
    if (s.beat < from - EPS) parts.push({ beat: s.beat, len: from - s.beat });
    if (spanEnd(s) > to + EPS) parts.push({ beat: to, len: spanEnd(s) - to });
    return parts;
  });
}

/** The pedal pressed over a span, in place of what was there; `joins`: kept down from a press ending right there, if any. */
export function pressPedal(spans: readonly PedalSpan[], span: PedalSpan, joins = false): PedalSpan[] {
  const kept = erasePedal(spans, span.beat, spanEnd(span));
  const before = joins ? kept.find((s) => Math.abs(spanEnd(s) - span.beat) < EPS) : undefined;
  return before ? kept.map((s) => (s === before ? { beat: s.beat, len: s.len + span.len } : s)) : [...kept, { beat: span.beat, len: span.len }];
}

/** The press holding the pedal down on a beat. */
export const pedalAt = (spans: readonly PedalSpan[] | undefined, beat: number) => spans?.find((s) => beat >= s.beat - EPS && beat < spanEnd(s) - EPS);

/**
 * Beat where a note released on `end` stops sounding: where the pedal comes up, when it was down. A note released
 * at the very beat the pedal is changed (or pressed) stops there.
 */
export function pedaledEnd(spans: readonly PedalSpan[] | undefined, end: number): number {
  const held = spans?.find((s) => s.beat < end - EPS && end < spanEnd(s) - EPS);
  return held ? spanEnd(held) : end;
}
