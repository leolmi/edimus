import { chartClips, chartLength, chartPortion } from './chart';
import { ClipLength } from './edits';
import { withFade } from './envelope';
import { midiPortion } from './midi';
import {
  ChartClip,
  Clip,
  MidiClip,
  Montage,
  TrackClip,
  beatLength,
  clipRate,
  isAudioClip,
  isChartClip,
  isMidiClip,
  isRouteTrack,
  isSoundTrack,
} from './montage.model';

/** Splice (s) of an audio clip cut by a jump of the route: long enough not to click, too short to be heard. */
const SPLICE = 0.01;
/** Distance (beats) within which a jump counts as on the beat: the clips are often placed to the millisecond. */
const ON_BEAT = 0.1;
const EPSILON = 1e-6;

/** A section played by a route: the stretch `[from, to)` of the montage, starting at `at` in the time of the route. */
export interface RouteStep {
  section: ChartClip;
  /** Place of the section in the structure, in time order. */
  index: number;
  /** Pass it belongs to: a new one begins every time the route goes back. */
  row: number;
  from: number;
  to: number;
  at: number;
}

/** A stretch of the montage played without jumps. */
export interface RouteSpan {
  from: number;
  to: number;
  at: number;
  row: number;
}

/** A sequence laid out in time (see `planRoute`). */
export interface RoutePlan {
  trackId: string;
  steps: RouteStep[];
  spans: RouteSpan[];
  rows: number;
  /** Length of the whole route (s). */
  duration: number;
}

/**
 * Lays out a route in time; null when none of its sections is in the structure. What comes before the first
 * section (a count-in) plays once at the beginning; what comes after the last one plays when the route ends with it.
 * Two sections in a row play on from one to the other as the montage does, the gap between them included.
 * `end` is the length of the montage.
 */
export function planRoute(montage: Montage, trackId: string, end: number): RoutePlan | null {
  const route = montage.tracks.find((t) => t.id === trackId)?.route;
  const sections = chartClips(montage);
  const places = new Map(sections.map((s, i) => [s.id, i]));
  const order = (route ?? []).flatMap((id) => places.get(id) ?? []);
  if (!order.length) return null;
  const spans: RouteSpan[] = [];
  const steps: RouteStep[] = [];
  let at = 0;
  let row = 0;
  const play = (from: number, to: number) => {
    const last = spans.at(-1);
    if (last && last.row === row && Math.abs(last.to - from) < EPSILON) last.to = to;
    else if (to > from) spans.push({ from, to, at, row });
    at += to - from;
  };
  if (sections[0].start > EPSILON) play(0, sections[0].start);
  order.forEach((index, i) => {
    const section = sections[index];
    if (i && index <= order[i - 1]) row++;
    const next = order[i + 1];
    let to = section.start + chartLength(section);
    if (next === index + 1) to = sections[next].start;
    else if (next === undefined && index === sections.length - 1) to = Math.max(to, end);
    steps.push({ section, index, row, from: section.start, to, at });
    play(section.start, to);
  });
  return { trackId, steps, spans, rows: row + 1, duration: at };
}

const spanAt = (plan: RoutePlan, at: number) => plan.spans.filter((s) => s.at <= at + EPSILON).at(-1) ?? plan.spans[0];

/** Pass played at a time of the route. */
export const rowAt = (plan: RoutePlan, at: number): number => spanAt(plan, at).row;

/** Step played at a time of the route (none during the count-in). */
export const stepAt = (plan: RoutePlan, at: number): RouteStep | undefined => plan.steps.filter((s) => s.at <= at + EPSILON).at(-1);

/** Montage time played at a time of the route. */
export function toMontageTime(plan: RoutePlan, at: number): number {
  const span = spanAt(plan, at);
  return Math.min(span.to, span.from + Math.max(0, at - span.at));
}

/**
 * Time of the route a montage time is played at: in the pass of `near` (a time of the route) when it goes through it,
 * else the first time; null when the route never plays it.
 */
export function toRouteTime(plan: RoutePlan, time: number, near = 0): number | null {
  const row = rowAt(plan, near);
  const through = plan.spans.filter((s) => time >= s.from - EPSILON && time < s.to - EPSILON);
  const span = through.find((s) => s.row === row) ?? through[0];
  return span ? span.at + Math.max(0, time - span.from) : null;
}

/** A beat of a clip where the route jumps, on the beat when it is close to one. */
function jumpBeat(clip: MidiClip, time: number): number {
  const beat = (time - clip.start) / beatLength(clip);
  return Math.abs(beat - Math.round(beat)) < ON_BEAT ? Math.round(beat) : beat;
}

/** The part of a clip played in a stretch of the route, placed in the time of the route; none when it is outside. */
function played(clip: TrackClip, length: number, span: RouteSpan, last: boolean): TrackClip | null {
  const end = clip.start + length;
  if (end <= span.from + EPSILON || clip.start >= span.to - EPSILON) return null;
  const shift = span.at - span.from;
  if (isMidiClip(clip)) {
    const beats = clip.bars * clip.beatsPerBar;
    const from = Math.max(0, jumpBeat(clip, span.from));
    const to = Math.min(beats, jumpBeat(clip, span.to));
    if (to - from < EPSILON) return null;
    const moved = { ...clip, start: clip.start + shift };
    return from > 0 || to < beats ? { ...moved, played: { from, to } } : moved;
  }
  if (!isAudioClip(clip)) return null;
  const from = Math.max(span.from, clip.start);
  const cutEnd = end > span.to + EPSILON;
  // the sound goes on for the splice over what follows, but not past the end of the route
  const to = cutEnd && !last ? Math.min(end, span.to + SPLICE) : Math.min(end, span.to);
  // a clip ending just after a jump, placed by hand
  if (Math.min(end, span.to) - from < SPLICE) return null;
  const rate = clipRate(clip);
  const source = (time: number) => clip.offset + (time - clip.start) * rate;
  let envelope = clip.envelope;
  if (clip.start < span.from - EPSILON) envelope = withFade(envelope, source(from), source(from + SPLICE), true);
  if (cutEnd) envelope = withFade(envelope, source(to - SPLICE), source(to), false);
  const part: Clip = { ...clip, start: from + shift, offset: source(from), duration: (to - from) * rate };
  if (envelope) part.envelope = envelope;
  return part;
}

/**
 * The montage as a route plays it, in a straight line: the clips repeated at every pass and cut where it jumps. It
 * goes through the same mix as any montage, so nothing is cut at the jumps: cymbals, echoes and reverbs ring over
 * what follows. Only to play and export: it is never edited nor saved.
 */
export function unroll(montage: Montage, plan: RoutePlan, length: ClipLength): Montage {
  return {
    ...montage,
    tracks: montage.tracks.filter(isSoundTrack).map((track) => ({
      ...track,
      clips: plan.spans.flatMap((span, i) => track.clips.flatMap((clip) => played(clip, length(clip), span, i === plan.spans.length - 1) ?? [])),
    })),
  };
}

/**
 * The montage unrolled along a sequence for good (an edit, unlike `unroll`): every pass becomes its own copy of the
 * clips and of the sections, laid out in a straight line, so that a take can be recorded over the whole piece. The
 * MIDI clips and the sections are cut at the nearest bar lines; what the route never plays is dropped, the markers
 * go to the first pass through them and every sequence is removed: on a montage in a straight line they would play
 * the first copies of the sections only.
 */
export function flattenRoute(montage: Montage, plan: RoutePlan, length: ClipLength): Montage {
  const seen = new Set<string>();
  // the first copy of a clip keeps its id
  const fresh = (clip: TrackClip): TrackClip => {
    if (!seen.has(clip.id)) {
      seen.add(clip.id);
      return clip;
    }
    return { ...clip, id: crypto.randomUUID() };
  };
  const part = (clip: TrackClip, span: RouteSpan, last: boolean): TrackClip | null => {
    if (isAudioClip(clip)) return played(clip, length(clip), span, last);
    const shift = span.at - span.from;
    const from = Math.max(span.from, clip.start);
    if (isMidiClip(clip)) return midiPortion(clip, span.from, span.to, from + shift);
    return isChartClip(clip) ? chartPortion(clip, span.from, span.to, from + shift) : null;
  };
  // every pass makes a group of its own of the clips of a group (the first keeps its id)
  const groups = new Map<string, string>();
  const passGroup = (clip: TrackClip | null, pass: number): TrackClip | null => {
    if (!clip || isChartClip(clip) || !clip.group || pass === 0) return clip;
    const key = `${pass}:${clip.group}`;
    if (!groups.has(key)) groups.set(key, crypto.randomUUID());
    return { ...clip, group: groups.get(key) };
  };
  const markers = (montage.markers ?? []).flatMap((m) => {
    const time = toRouteTime(plan, m.time);
    return time === null ? [] : [{ ...m, time }];
  });
  const result: Montage = {
    ...montage,
    tracks: montage.tracks
      .filter((t) => !isRouteTrack(t))
      .map((track) => ({
        ...track,
        clips: plan.spans.flatMap((span, i) => track.clips.flatMap((clip) => passGroup(part(clip, span, i === plan.spans.length - 1), i) ?? [])).map(fresh),
      })),
  };
  if (montage.markers) result.markers = markers;
  return result;
}

// ---------------------------------------------------------------------------------------------
// the route as text: AAPB | AAPBC | AAPB

const fold = (text: string) => text.trim().toLocaleLowerCase();

/** The names of the sections as the text of a route writes them. */
interface Names {
  /** Names in lower case, each with its sections in time order, the longest first. */
  byName: { name: string; indexes: number[] }[];
  /** Names told apart by their first letter. */
  byInitial: Map<string, { name: string; indexes: number[] }>;
}

function namesOf(sections: readonly ChartClip[]): Names {
  const groups = new Map<string, number[]>();
  sections.forEach((s, i) => {
    const name = fold(s.name);
    if (name) groups.set(name, [...(groups.get(name) ?? []), i]);
  });
  const byName = [...groups].map(([name, indexes]) => ({ name, indexes })).sort((a, b) => b.name.length - a.name.length);
  const byInitial = new Map<string, { name: string; indexes: number[] }>();
  for (const group of byName) {
    if (byName.filter((g) => g.name[0] === group.name[0]).length === 1) byInitial.set(group.name[0], group);
  }
  return { byName, byInitial };
}

/** Section meant by a name written after the section `previous`: the next one with it, else the first. */
const following = (indexes: readonly number[], previous: number) => indexes.find((i) => i > previous) ?? indexes[0];

/**
 * Reads a route: names of sections, or their first letters when they tell them apart, also with no spaces (`AAPB`).
 * A repeated name takes its sections in time order; `A2` is the second one called A, `#3` the third section. `|` or a
 * new line starts a pass over (the passes are worked out from the route anyway). `unknown` is the text not understood.
 */
export function parseRoute(sections: readonly ChartClip[], text: string): { route: string[]; unknown?: string } {
  const { byName, byInitial } = namesOf(sections);
  const route: string[] = [];
  const lower = text.toLocaleLowerCase();
  let previous = -1;
  let i = 0;
  const take = (index: number, length: number) => {
    route.push(sections[index].id);
    previous = index;
    i += length;
  };
  while (i < text.length) {
    if (/[|\n]/.test(text[i])) {
      previous = -1;
      i++;
      continue;
    }
    if (/[\s,;·-]/.test(text[i])) {
      i++;
      continue;
    }
    const rest = lower.slice(i);
    const number = /^#(\d+)/.exec(rest);
    if (number && sections[+number[1] - 1]) {
      take(+number[1] - 1, number[0].length);
      continue;
    }
    const whole = byName.find((g) => rest.startsWith(g.name));
    const group = whole ?? byInitial.get(rest[0]);
    if (!group) return { route, unknown: /^[^\s|,;]+/.exec(text.slice(i))?.[0] ?? text[i] };
    const length = whole ? whole.name.length : 1;
    const nth = /^\d+/.exec(rest.slice(length))?.[0];
    if (nth && group.indexes[+nth - 1] !== undefined) take(group.indexes[+nth - 1], length + nth.length);
    else if (nth) return { route, unknown: text.slice(i, i + length + nth.length) };
    else take(following(group.indexes, previous), length);
  }
  return { route };
}

/** A route as text, one pass after the other (see `parseRoute`). */
export function routeText(sections: readonly ChartClip[], route: readonly string[]): string {
  const { byName, byInitial } = namesOf(sections);
  const rows: string[][] = [];
  let previous = -1;
  const known = route.filter((id) => sections.some((s) => s.id === id));
  for (const id of known) {
    const index = sections.findIndex((s) => s.id === id);
    if (!rows.length || index <= previous) {
      rows.push([]);
      previous = -1;
    }
    const name = sections[index].name.trim();
    const group = byName.find((g) => g.name === fold(name));
    let label = group && byInitial.get(group.name[0]) ? name[0].toLocaleUpperCase() : name;
    if (!group) label = `#${index + 1}`;
    else if (following(group.indexes, previous) !== index) label = /\d$/.test(label) ? `#${index + 1}` : `${label}${group.indexes.indexOf(index) + 1}`;
    rows.at(-1)!.push(label);
    previous = index;
  }
  const compact = rows.map((r) => r.join('')).join(' | ');
  const read = parseRoute(sections, compact);
  const same = !read.unknown && read.route.length === known.length && read.route.every((id, i) => id === known[i]);
  return same && rows.every((r) => r.every((l) => l.length === 1)) ? compact : rows.map((r) => r.join(' ')).join(' | ');
}
