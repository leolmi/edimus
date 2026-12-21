import { type Tempo, beatsPerBar } from '../audio/tempo';
import { barAt, barTime, isVariable, meanBpm } from '../audio/tempo-map';
import { normalizeKey } from './keys';
import { MAX_MIDI_BARS, MAX_MIDI_BPM, MIN_MIDI_BPM, midiTempo } from './midi';
import {
  ChartChord,
  ChartClip,
  ChartNote,
  Clip,
  Montage,
  Track,
  TrackClip,
  clipRate,
  isAudioClip,
  isChartClip,
  isChartTrack,
  isMidiClip,
  midiClipLength,
  toSource,
  toTimeline,
} from './montage.model';

/** Longest chord symbol kept. */
export const MAX_SYMBOL = 32;

const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));
/** Microseconds are enough for a bar line, and keep the file readable. */
const tidy = (seconds: number) => Math.round(seconds * 1e6) / 1e6;

/** Tempo, meter and bar lines of a section: what it copies from a clip. */
export type ChartGrid = Pick<ChartClip, 'start' | 'bpm' | 'beatsPerBar' | 'beatUnit' | 'barStarts'>;

const tempos = new WeakMap<ChartClip, Tempo>();

/** Tempo of a section in its own time (seconds from its start), steady or along its bar lines: bar 0 is its first. */
export function chartTempo(clip: ChartClip): Tempo {
  let tempo = tempos.get(clip);
  if (!tempo) {
    tempo = { bpm: clip.bpm, offset: 0, confidence: 1, beatsPerBar: clip.beatsPerBar };
    if (clip.barStarts) tempo.anchors = clip.barStarts.map((time, bar) => ({ bar, time, auto: true }));
    tempos.set(clip, tempo);
  }
  return tempo;
}

/** Timeline time of a bar line of a section (fractions fall inside the bar). */
export const chartBarTime = (clip: ChartClip, bar: number) => clip.start + barTime(chartTempo(clip), bar);

/** Timeline time of a beat of a section. */
export const chartBeatTime = (clip: ChartClip, beat: number) => chartBarTime(clip, beat / clip.beatsPerBar);

/** Length of a section on the timeline (s). */
export const chartLength = (clip: ChartClip) => barTime(chartTempo(clip), clip.bars);

/** Tempo of the grid a clip has of its own, in the time from its start: a MIDI clip and a section (null for audio, whose source has it). */
export const ownTempo = (clip: TrackClip): Tempo | null => (isMidiClip(clip) ? midiTempo(clip) : isChartClip(clip) ? chartTempo(clip) : null);

/**
 * A clip with a grid of its own seen as an audio clip whose source time is the time from its start (see
 * `ownTempo`): the grid code (snap, alignment) works on all of them.
 */
export function asGridClip(clip: TrackClip): Clip {
  if (isAudioClip(clip)) return clip;
  const duration = isMidiClip(clip) ? midiClipLength(clip) : chartLength(clip);
  return { id: clip.id, sourceId: '', start: clip.start, offset: 0, duration, locked: clip.locked };
}

/** Bar line of a section nearest to a timeline time (may be outside the section). */
const nearestBar = (clip: ChartClip, time: number) => Math.round(barAt(chartTempo(clip), time - clip.start));

/** Bar lines from bar `from` on, for a section starting there; undefined when the tempo is steady. */
function barStartsFrom(clip: ChartClip, from: number): number[] | undefined {
  if (!clip.barStarts) return undefined;
  const tempo = chartTempo(clip);
  const origin = barTime(tempo, from);
  const last = Math.max(clip.barStarts.length - 1, from + 1);
  return Array.from({ length: last - from + 1 }, (_, i) => tidy(barTime(tempo, from + i) - origin));
}

/** A section with some of its bars, `from` (may be negative: empty bars before it) included to `to` excluded. */
function chartBars(clip: ChartClip, from: number, to: number): ChartClip {
  const beats = from * clip.beatsPerBar;
  const notes = (clip.notes ?? []).filter((n) => n.bar >= from && n.bar < to).map((n) => ({ ...n, bar: n.bar - from }));
  const { notes: _, barStarts: __, ...rest } = clip;
  const barStarts = barStartsFrom(clip, from);
  return {
    ...rest,
    start: from === 0 ? clip.start : Math.max(0, chartBarTime(clip, from)),
    bars: to - from,
    ...(barStarts ? { barStarts } : {}),
    chords: clip.chords.filter((c) => c.beat >= beats && c.beat < to * clip.beatsPerBar).map((c) => ({ ...c, beat: c.beat - beats })),
    ...(notes.length ? { notes } : {}),
  };
}

/** Portion `[from, to)` (timeline) of a section placed at `start`, cut at the nearest bar lines (see `midiPortion`). */
export function chartPortion(clip: ChartClip, from: number, to: number, start: number): ChartClip | null {
  const a = clamp(nearestBar(clip, Math.max(from, clip.start)), 0, clip.bars);
  const b = clamp(nearestBar(clip, Math.min(to, clip.start + chartLength(clip))), 0, clip.bars);
  if (b <= a) return null;
  const part = chartBars(clip, a, b);
  const shift = start - Math.max(from, clip.start);
  return { ...part, id: a === 0 ? clip.id : crypto.randomUUID(), start: Math.max(0, chartBarTime(clip, a) + shift) };
}

/** Moves an edge of a section to the bar line nearest to `time`, keeping at least one bar (see `trimMidiClip`). */
export function trimChart(clip: ChartClip, edge: 'start' | 'end', time: number): ChartClip {
  const bar = nearestBar(clip, time);
  if (edge === 'end') {
    const bars = clamp(bar, 1, MAX_MIDI_BARS);
    return bars === clip.bars ? clip : chartBars(clip, 0, bars);
  }
  let first = Math.min(clip.bars - 1, bar);
  // not before 0 on the timeline
  while (first < 0 && chartBarTime(clip, first) < -1e-6) first++;
  return first === 0 ? clip : chartBars(clip, first, clip.bars);
}

/** Splits a section at the bar line nearest to `time`; null when that line is at an end of it. */
export function splitChart(clip: ChartClip, time: number): [ChartClip, ChartClip] | null {
  const at = nearestBar(clip, time);
  if (at <= 0 || at >= clip.bars) return null;
  return [chartBars(clip, 0, at), { ...chartBars(clip, at, clip.bars), id: crypto.randomUUID() }];
}

/** Chords sorted, one per beat, inside `beats`. */
function normalizeChords(chords: readonly ChartChord[], beats: number): ChartChord[] {
  const byBeat = new Map<number, ChartChord>();
  for (const c of chords) if (c.beat >= 0 && c.beat < beats) byBeat.set(c.beat, c);
  return [...byBeat.values()].sort((a, b) => a.beat - b.beat);
}

/** Every bar with chords has one on its first beat: the chord before it, when the bar begins by holding it. */
function withFirstBeats(chords: readonly ChartChord[], perBar: number): ChartChord[] {
  const result: ChartChord[] = [];
  for (const c of chords) {
    const bar = Math.floor(c.beat / perBar) * perBar;
    const last = result.at(-1);
    if (c.beat !== bar && (!last || last.beat < bar)) result.push({ beat: bar, symbol: last?.symbol ?? c.symbol });
    result.push(c);
  }
  return result;
}

/** A section read from a file checked and brought into range; null when unusable. */
export function sanitizeChartClip(raw: unknown): ChartClip | null {
  const c = raw as Partial<ChartClip> | null;
  if (!c || typeof c !== 'object' || !Number.isFinite(c.start) || typeof c.bpm !== 'number' || !(c.bpm > 0)) return null;
  const perBar = Math.round(clamp(Number(c.beatsPerBar) || 4, 1, 16));
  const bars = Math.round(clamp(Number(c.bars) || 1, 1, MAX_MIDI_BARS));
  const chords = (Array.isArray(c.chords) ? c.chords : [])
    .filter((h) => Number.isInteger(h?.beat) && typeof h.symbol === 'string' && /^[^\s|"%]+$/.test(h.symbol) && h.symbol !== '/')
    .map((h) => ({ beat: h.beat, symbol: h.symbol.slice(0, MAX_SYMBOL) }));
  const texts = new Map<number, ChartNote>();
  for (const n of Array.isArray(c.notes) ? c.notes : []) {
    if (Number.isInteger(n?.bar) && n.bar >= 0 && n.bar < bars && typeof n.text === 'string' && n.text.trim()) texts.set(n.bar, { bar: n.bar, text: n.text.trim() });
  }
  const clip: ChartClip = {
    kind: 'chart',
    id: String(c.id ?? crypto.randomUUID()),
    name: typeof c.name === 'string' ? c.name : '',
    start: Math.max(0, c.start!),
    bpm: clamp(c.bpm, MIN_MIDI_BPM, MAX_MIDI_BPM),
    beatsPerBar: perBar,
    bars,
    chords: withFirstBeats(normalizeChords(chords, bars * perBar), perBar),
  };
  if (Number(c.beatUnit) === 8) clip.beatUnit = 8;
  const starts = c.barStarts;
  if (Array.isArray(starts) && starts.length > 1 && starts[0] === 0 && starts.every((t, i) => Number.isFinite(t) && (!i || t > starts[i - 1]))) clip.barStarts = starts;
  const key = typeof c.key === 'string' && normalizeKey(c.key);
  if (key) clip.key = key;
  if (texts.size) clip.notes = [...texts.values()].sort((a, b) => a.bar - b.bar);
  if (c.locked) clip.locked = true;
  return clip;
}

/** An empty section. */
export const newChartClip = (grid: ChartGrid, bars: number, name = ''): ChartClip => ({
  kind: 'chart',
  id: crypto.randomUUID(),
  name,
  ...grid,
  bars,
  chords: [],
});

/**
 * The grid of a clip for a section, from the bar line of the clip nearest to `near` (default: its first bar line).
 * `tempo` is the one of its source (a MIDI clip and a section have their own), `length` its length on the timeline.
 */
export function gridFromClip(clip: TrackClip, tempo: Tempo | null | undefined, length: number, near?: number): ChartGrid | null {
  if (!isAudioClip(clip)) {
    const own = ownTempo(clip)!;
    let bar = near === undefined ? 0 : Math.round(barAt(own, near - clip.start));
    while (clip.start + barTime(own, bar) < -1e-6) bar++;
    const barStarts = isChartClip(clip) ? barStartsFrom(clip, bar) : undefined;
    return {
      start: Math.max(0, clip.start + barTime(own, bar)),
      bpm: clip.bpm,
      beatsPerBar: clip.beatsPerBar,
      ...(clip.beatUnit ? { beatUnit: clip.beatUnit } : {}),
      ...(barStarts ? { barStarts } : {}),
    };
  }
  if (!tempo) return null;
  const at = (bar: number) => toTimeline(clip, barTime(tempo, bar));
  let bar = near === undefined ? Math.ceil(barAt(tempo, clip.offset) - 1e-6) : Math.round(barAt(tempo, toSource(clip, near)));
  while (at(bar) < -1e-6) bar++;
  const start = Math.max(0, at(bar));
  const perBar = beatsPerBar(tempo);
  const grid: ChartGrid = { start, bpm: clamp(meanBpm(tempo) * clipRate(clip), MIN_MIDI_BPM, MAX_MIDI_BPM), beatsPerBar: perBar };
  // as the bars of audio are named (see `meterName`)
  if (perBar === 6) grid.beatUnit = 8;
  if (isVariable(tempo)) {
    // every bar up to the end of the clip
    const last = Math.max(bar + 1, Math.min(bar + MAX_MIDI_BARS, Math.ceil(barAt(tempo, toSource(clip, clip.start + length)) - 1e-6)));
    grid.barStarts = Array.from({ length: last - bar + 1 }, (_, i) => tidy(i ? at(bar + i) - start : 0));
  }
  return grid;
}

/**
 * The chords of a section on another meter: each bar keeps its chords, spread evenly when the beats allow it,
 * else one per beat with the last one held (the ones past the last beat are lost).
 */
function remeter(chords: readonly ChartChord[], from: number, to: number, bars: number): ChartChord[] {
  if (from === to) return [...chords];
  return Array.from({ length: bars }, (_, bar) => {
    const own = chords.filter((c) => Math.floor(c.beat / from) === bar);
    const step = to % own.length ? 1 : to / own.length;
    return own.slice(0, to).map((c, i) => ({ beat: bar * to + i * step, symbol: c.symbol }));
  }).flat();
}

/** Tempo, meter or length of a section set by hand: a new tempo is steady (the bar lines copied go away). */
export function retimeChart(clip: ChartClip, change: { bpm?: number; beatsPerBar?: number; beatUnit?: 4 | 8; bars?: number }): ChartClip {
  const bars = Math.round(clamp(change.bars ?? clip.bars, 1, MAX_MIDI_BARS));
  const next = bars === clip.bars ? { ...clip } : chartBars(clip, 0, bars);
  if (change.bpm !== undefined && change.bpm !== clip.bpm) {
    next.bpm = clamp(change.bpm, MIN_MIDI_BPM, MAX_MIDI_BPM);
    delete next.barStarts;
  }
  if (change.beatUnit !== undefined) {
    if (change.beatUnit === 8) next.beatUnit = 8;
    else delete next.beatUnit;
  }
  return withMeter(next, change.beatsPerBar ?? clip.beatsPerBar);
}

function withMeter(clip: ChartClip, perBar: number): ChartClip {
  if (perBar === clip.beatsPerBar) return clip;
  return { ...clip, beatsPerBar: perBar, chords: remeter(clip.chords, clip.beatsPerBar, perBar, clip.bars) };
}

/** A section on another grid (tempo, meter, bar lines and start), with the same bars. */
export function withChartGrid(clip: ChartClip, grid: ChartGrid): ChartClip {
  const { barStarts: _, beatUnit: __, ...rest } = withMeter(clip, grid.beatsPerBar);
  return { ...rest, ...grid };
}

/** The structure track of a montage, if any. */
export const chartTrack = (montage: Montage): Track | undefined => montage.tracks.find(isChartTrack);

/** The sections of a montage in time order. */
export const chartClips = (montage: Montage): ChartClip[] => (chartTrack(montage)?.clips ?? []).filter(isChartClip).sort((a, b) => a.start - b.start);

/** The montage with sections added to its structure track, made (first of the tracks, named `name`) when missing. */
export function addChartClips(montage: Montage, clips: readonly ChartClip[], name: string): Montage {
  const track = chartTrack(montage);
  if (!track) return { ...montage, tracks: [{ id: crypto.randomUUID(), name, kind: 'chart', clips: [...clips] }, ...montage.tracks] };
  return { ...montage, tracks: montage.tracks.map((t) => (t === track ? { ...t, clips: [...t.clips, ...clips] } : t)) };
}

/** The montage with a section replaced by `edit` of it. */
export function editChart(montage: Montage, id: string, edit: (clip: ChartClip) => ChartClip): Montage {
  const clip = chartClips(montage).find((c) => c.id === id);
  const next = clip && edit(clip);
  if (!clip || !next || next === clip) return montage;
  return { ...montage, tracks: montage.tracks.map((t) => (isChartTrack(t) ? { ...t, clips: t.clips.map((c) => (c.id === id ? next : c)) } : t)) };
}

/** The sections overlapping a section, in time order (two chords at once: a mistake to point out). */
export function chartOverlaps(montage: Montage, clip: ChartClip): ChartClip[] {
  const end = clip.start + chartLength(clip);
  return chartClips(montage).filter((c) => c.id !== clip.id && c.start < end - 1e-3 && c.start + chartLength(c) > clip.start + 1e-3);
}

/** Where a section goes after `before`, its grid going on from its last bar (or from a later bar line, nearest to `near`). */
export function gridAfter(before: ChartClip, near?: number): ChartGrid {
  const bar = Math.max(before.bars, near === undefined ? 0 : nearestBar(before, near));
  return gridFromClip(before, null, 0, chartBarTime(before, bar))!;
}
