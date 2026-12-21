import type { Tempo } from '../audio/tempo';
import { barAt, barLengthAt, gridPoints, stepsInBar } from '../audio/tempo-map';
import { asGridClip, ownTempo } from '../montage/chart';
import { Clip, Montage, TrackClip, clipRate, isAudioClip, isChartClip, isHeard, isMidiClip, isSoundTrack } from '../montage/montage.model';
import type { SnapStep } from '../settings.service';

export interface SnapContext {
  tempoOf: (sourceId: string) => Tempo | null | undefined;
  /** Length of a clip on the timeline (seconds). */
  length: (clip: TrackClip) => number;
  step: SnapStep;
  /** Clips moving with the dragged one: their grid is not a target. */
  moving?: ReadonlySet<string>;
}

/**
 * Clips whose grid the others align to: not the audio muted by the user (track or clip), whose bars, often only
 * estimated, would pull the rest towards something that is not heard. MIDI clips and sections have an exact grid.
 */
export function gridClips(montage: Montage): TrackClip[] {
  return montage.tracks.flatMap((t) => t.clips.filter((c) => !isAudioClip(c) || (!t.muted && !c.muted)));
}

/** Seconds around the anchor where the grid points of the other clips are looked for. */
const REACH = 4;

/** Timeline times of the grid points of a clip (from its source bar map) in [from, to], inside the clip. */
function gridOf(clip: Clip, tempo: Tempo, step: SnapStep, start: number, length: number, from: number, to: number): number[] {
  const rate = clipRate(clip);
  const toSource = (time: number) => clip.offset + (time - start) * rate;
  const lo = Math.max(from, start);
  const hi = Math.min(to, start + length);
  if (hi < lo) return [];
  return gridPoints(tempo, step, toSource(lo), toSource(hi)).map((p) => start + (p.time - clip.offset) / rate);
}

/**
 * Start of a dragged clip anchored to the beat grid at the chosen step (bar, beat or half a
 * beat): the grid point of the clip nearest the pointer lands on the nearest grid point of the
 * other clips, so the clip moves step by step (bars move from downbeat to downbeat). Clips
 * without a known tempo snap their start; with no other grid around (see `gridClips`), the move
 * goes by whole steps of the clip itself.
 */
export function snapToBeats(montage: Montage, clipId: string, start: number, originalStart: number, pointer: number, context: SnapContext): number {
  // MIDI clips and the sections of the structure take part with their own grid
  const tempoOf = (clip: TrackClip) => (isAudioClip(clip) ? context.tempoOf(clip.sourceId) : ownTempo(clip));
  const all = montage.tracks.flatMap((t) => t.clips);
  const found = all.find((c) => c.id === clipId);
  if (!found) return start;
  const tempo = tempoOf(found);
  const dragged = asGridClip(found);
  const length = context.length(dragged);
  // bars are long: look for them further away
  const reach = context.step === 'bar' ? REACH * 4 : REACH;

  // anchor: the grid point of the dragged clip under the pointer (its start without a tempo)
  let anchor = start;
  if (tempo) {
    const own = gridOf(dragged, tempo, context.step, start, length, pointer - reach, pointer + reach);
    if (own.length) anchor = own.reduce((a, b) => (Math.abs(b - pointer) < Math.abs(a - pointer) ? b : a));
  }

  let target: number | undefined;
  for (const each of gridClips(montage)) {
    const other = each.id !== clipId && !context.moving?.has(each.id) && tempoOf(each);
    if (!other) continue;
    const clip = asGridClip(each);
    for (const point of gridOf(clip, other, context.step, clip.start, context.length(clip), anchor - reach, anchor + reach)) {
      if (target === undefined || Math.abs(point - anchor) < Math.abs(target - anchor)) target = point;
    }
  }
  if (target !== undefined) return Math.max(0, start + target - anchor);

  // no grid around: whole steps of the clip itself from where it was
  if (!tempo) return start;
  // the steps of the bar under the clip start
  const steps = stepsInBar(tempo, Math.floor(barAt(tempo, dragged.offset)), context.step);
  const step = barLengthAt(tempo, dragged.offset) / steps / clipRate(dragged);
  return Math.max(0, originalStart + Math.round((start - originalStart) / step) * step);
}

/** A beat of a count-in: timeline time, and whether it is the first of its bar. */
export interface CountBeat {
  time: number;
  downbeat: boolean;
}

/**
 * The bar of beats leading into `time`, in the tempo of the montage there: the beats of the grid that come right
 * before the first beat at or after `time`, as many as that bar has, so that the count goes on into the music
 * without a break. The grid is the one of the section of the structure, else of the MIDI clip, else of the audio
 * clip (with a known tempo) covering `time` or the first one after it. Null when there is none.
 */
export function countInBeats(montage: Montage, time: number, context: Pick<SnapContext, 'tempoOf' | 'length'>): CountBeat[] | null {
  const tempoOf = (clip: TrackClip) => (isAudioClip(clip) ? context.tempoOf(clip.sourceId) : ownTempo(clip));
  const rank = (clip: TrackClip) => (isChartClip(clip) ? 0 : isMidiClip(clip) ? 1 : 2);
  const candidates = montage.tracks
    .filter((t) => isSoundTrack(t) || t.kind === 'chart')
    .flatMap((t) => t.clips)
    .filter((c) => (!isAudioClip(c) || isHeard(c)) && c.start + context.length(c) > time && tempoOf(c))
    // covering `time` first (by kind), then the nearest after it
    .sort((a, b) => Math.max(a.start, time) - Math.max(b.start, time) || rank(a) - rank(b));
  const found = candidates[0];
  if (!found) return null;
  const tempo = tempoOf(found)!;
  const clip = asGridClip(found);
  const rate = clipRate(clip);
  const toSource = (t: number) => clip.offset + (t - clip.start) * rate;
  const toTimeline = (s: number) => clip.start + (s - clip.offset) / rate;
  const at = Math.max(time, clip.start);
  // a little more than a long bar before and after: the beats to count back from
  const points = gridPoints(tempo, 'beat', toSource(at - 8), toSource(at + 8)).map((p) => ({ ...p, time: toTimeline(p.time) }));
  const next = points.findIndex((p) => p.time >= at - 1e-3);
  if (next < 0) return null;
  const count = stepsInBar(tempo, points[next].bar, 'beat');
  const pace = next > 0 ? points[next].time - points[next - 1].time : (points[next + 1]?.time ?? points[next].time + 0.5) - points[next].time;
  // beat k from the first one at or after `at`; past the grid (before the clip starts) at the same pace
  const beatAt = (k: number) => points[next + k] ?? { time: points[next].time + k * pace, index: (((points[next].index + k) % count) + count) % count };
  // the first beat at or after `time` (before `at` when the clip starts later)
  let first = 0;
  while (beatAt(first - 1).time >= time - 1e-3) first--;
  return Array.from({ length: count }, (_, i) => {
    const beat = beatAt(first - count + i);
    return { time: beat.time, downbeat: beat.index === 0 };
  });
}
