import { barAt, meanBpm } from '../audio/tempo-map';
import { chartBeatTime, chartClips, chartLength, chartTempo } from '../montage/chart';
import { isKnownChord } from '../montage/chart-text';
import { clipBeats } from '../montage/midi';
import { guessKey } from '../montage/keys';
import { ChartClip, LeadSheet, LeadSheetPart, MidiClip, Montage, beatLength, beatUnit, isCompound, isMidiClip, isMidiTrack, isRouteTrack, midiClipLength } from '../montage/montage.model';

/**
 * The lead sheet of a montage (see docs/leadsheet.md): the sections of the structure with their chords, and the
 * melody of a MIDI track written in plain note values. Pure functions; `abc.ts` turns the result into text.
 */

/** Ticks of a quarter note: sixteenths (3) and triplet eighths (4) are both whole. */
export const QUARTER = 12;
const EIGHTH = QUARTER / 2;
const SIXTEENTH = QUARTER / 4;
const TRIPLET = QUARTER / 3;

/** Distance (ticks) under which a note played early belongs to the section it leads to: half a sixteenth. */
const EARLY = SIXTEENTH / 2;
/** Move (ticks) from which a note put on the grid is pointed out: a player ahead or behind the beat stays under it. */
const OFF_GRID = 1;
/** Difference of tempo (BPM) not worth writing. */
export const SAME_TEMPO = 2;
const EPSILON = 1e-6;

/** A written note or rest: `len` is a single note value (a longer note is more of them, tied). */
export interface ScoreEvent {
  /** Position in the bar. */
  tick: number;
  len: number;
  /** MIDI note number; null = rest. */
  note: number | null;
  /** Tied to the next event. */
  tie?: boolean;
  /** Continues a tied note. */
  tied?: boolean;
  /** Part of the triplet of its beat. */
  triplet?: boolean;
}

export interface ScoreBar {
  chords: { tick: number; symbol: string }[];
  /** Remark on the bar. */
  remark?: string;
  /** Empty in a section without melody, written with rhythm slashes. */
  events: ScoreEvent[];
}

export interface ScoreMeter {
  beatsPerBar: number;
  beatUnit: 4 | 8;
}

export interface ScoreSection {
  id: string;
  name: string;
  meter: ScoreMeter;
  /** Key it is written in (see keys.ts). */
  key: string;
  /** Beats of the meter per minute (eighths in the x/8 ones). */
  bpm: number;
  /** Times it is played in a row when the form first gets to it. */
  times: number;
  melody: boolean;
  bars: ScoreBar[];
}

/**
 * What the transcription changed or left out: a note moved to the grid (`grid`), notes starting together of which
 * only the highest is written (`overlap`), a note outside the sections (`outside`), a chord symbol not known (`chord`).
 */
export interface ScoreIssue {
  kind: 'grid' | 'overlap' | 'outside' | 'chord';
  /** Timeline time (s). */
  time: number;
  sectionId?: string;
  /** Bar of the section and beat of the bar, from 1. */
  bar?: number;
  beat?: number;
  /** Chord symbol. */
  text?: string;
}

export interface Score {
  title: string;
  composer: string;
  style: string;
  /** Part it is written for (see `scoreFor` in transpose.ts). */
  part: LeadSheetPart;
  /** Key worked out from the chords, in concert pitch: used where none is given. */
  guessedKey: string;
  /** The whole route (`AABA ×3`); empty without a sequence. */
  form: string;
  /** Notes before the first section, up to a bar of its meter: an incomplete bar. */
  pickup?: ScoreBar;
  sections: ScoreSection[];
  issues: ScoreIssue[];
}

/** Ticks of a beat of a meter. */
export const beatTicks = (meter: ScoreMeter) => (4 * QUARTER) / meter.beatUnit;

/** Lengths of the groups the bar is beamed and counted in: the beats, or the groups of eighths of the x/8 meters. */
export function meterGroups(meter: ScoreMeter): number[] {
  const { beatsPerBar } = meter;
  if (meter.beatUnit === 4) return Array.from({ length: beatsPerBar }, () => QUARTER);
  if (beatsPerBar % 3 === 0) return Array.from({ length: beatsPerBar / 3 }, () => 3 * EIGHTH);
  // 5/8 = 3+2, 7/8 = 2+2+3
  if (beatsPerBar === 5) return [3 * EIGHTH, 2 * EIGHTH];
  const groups = Array.from({ length: Math.floor(beatsPerBar / 2) }, () => 2 * EIGHTH);
  if (beatsPerBar % 2) groups[groups.length - 1] += EIGHTH;
  return groups;
}

/** Point of the bar a note does not cross untied, unless it starts the bar: the middle, or where an odd meter turns. */
function middleOf(meter: ScoreMeter): number | null {
  const ticks = beatTicks(meter);
  if (meter.beatUnit === 8) return isCompound(meter) && meter.beatsPerBar % 6 === 0 ? (meter.beatsPerBar / 2) * ticks : null;
  return meter.beatsPerBar >= 4 ? Math.ceil(meter.beatsPerBar / 2) * ticks : null;
}

/** Note values that need no tie. */
const VALUES = new Set([3, 6, 9, 12, 18, 24, 36, 48, 72]);

/**
 * Splits a stretch of a bar into note values that show the beats. `triplets` are the groups written as a triplet
 * (by index); rests are never syncopated.
 */
export function splitValues(from: number, to: number, meter: ScoreMeter, triplets: ReadonlySet<number>, rest = false): { tick: number; len: number }[] {
  const groups = meterGroups(meter);
  const starts: number[] = [];
  groups.reduce((at, len) => (starts.push(at), at + len), 0);
  const total = groups.reduce((a, b) => a + b, 0);
  const middle = middleOf(meter);
  const groupAt = (tick: number) => starts.filter((s) => s <= tick).length - 1;
  const pieces: { tick: number; len: number }[] = [];
  let tick = from;
  while (tick < to) {
    const group = groupAt(tick);
    const groupEnd = starts[group] + groups[group];
    const onGroup = tick === starts[group];
    /** A stretch from here to `end` written as one value. */
    const fits = (end: number) => {
      const len = end - tick;
      if (tick === 0 && end === total && VALUES.has(len)) return true;
      if (end <= groupEnd) return VALUES.has(len) || (triplets.has(group) && len % TRIPLET === 0);
      if (!VALUES.has(len)) return false;
      const endGroup = groupAt(end - 1);
      for (let g = group; g <= endGroup; g++) if (triplets.has(g) && (g === endGroup ? end < starts[g] + groups[g] : !onGroup)) return false;
      const whole = onGroup && end === starts[endGroup] + groups[endGroup];
      if (middle !== null && tick < middle && end > middle && !(tick === 0 && whole)) return false;
      if (whole) return true;
      if (rest || meter.beatUnit === 8) return false;
      // a dotted quarter on the beat, or a quarter (dotted too) from the off-beat eighth
      const eighths = (tick - starts[group]) % EIGHTH === 0 && end % EIGHTH === 0;
      return eighths && len <= 3 * EIGHTH;
    };
    let end = to;
    if (!fits(end)) {
      const cuts = [...starts, total].filter((s) => s > tick && s < to).reverse();
      // inside a group: up to the next eighth, or the longest value that fits
      const last = Math.min(to, groupEnd);
      if (!triplets.has(group) && !fits(last)) {
        if (tick % EIGHTH) cuts.push(tick + SIXTEENTH);
        else for (let t = last - SIXTEENTH; t > tick; t -= SIXTEENTH) cuts.push(t);
      }
      end = cuts.find(fits) ?? last;
    }
    pieces.push({ tick, len: end - tick });
    tick = end;
  }
  return pieces;
}

/** A note of the melody on the timeline. */
interface Played {
  from: number;
  to: number;
  note: number;
}

/**
 * Notes of the melody as written in their clips: no swing nor humanize. A muted clip counts too (a guide not heard
 * is still the theme), unless one that plays is in its place.
 */
function melodyNotes(montage: Montage, trackId: string | undefined): Played[] {
  const track = montage.tracks.find((t) => t.id === trackId && isMidiTrack(t) && t.instrument?.type !== 'drums');
  const clips = (track?.clips ?? []).filter(isMidiClip);
  const over = (a: MidiClip, b: MidiClip) => a.start < b.start + midiClipLength(b) - EPSILON && b.start < a.start + midiClipLength(a) - EPSILON;
  return clips
    .filter((c) => !c.muted || !clips.some((o) => !o.muted && over(c, o)))
    .flatMap((clip) => {
      const beat = beatLength(clip);
      return clip.notes.map((n) => ({
        from: clip.start + n.beat * beat,
        to: clip.start + Math.min(n.beat + (n.len ?? 1), clipBeats(clip)) * beat,
        note: n.note,
      }));
    })
    .sort((a, b) => a.from - b.from || b.note - a.note);
}

/** Position of a timeline time in a section, in beats (may be outside it). */
const beatIn = (section: ChartClip, time: number) => barAt(chartTempo(section), time - section.start) * section.beatsPerBar;

/** How the notes of a beat are read: sixteenths, a triplet, or two swung eighths, written straight. */
type BeatGrid = 'straight' | 'triplet' | 'swung';

/** Reading of a beat from the places (0..1) of the notes starting in it. */
export function beatGrid(places: readonly number[]): BeatGrid {
  const error = (steps: number) => places.reduce((sum, p) => sum + Math.abs(p * steps - Math.round(p * steps)) / steps, 0);
  if (error(3) >= error(4) - EPSILON) return 'straight';
  // the triplet with nothing on its second note is how the swung eighths are played
  return places.some((p) => Math.round(p * 3) === 1) ? 'triplet' : 'swung';
}

/** Notes on the grid, in ticks from the start of the stretch: one voice, in order. */
interface Voice {
  notes: { from: number; to: number; note: number; tied?: boolean }[];
  /** Beats read as triplets. */
  triplets: Set<number>;
}

/**
 * Puts on the grid notes placed in beats (from 0) of a stretch of `beats` beats: one voice, every note ending where
 * the next begins at the latest.
 */
function quantize(
  notes: readonly { from: number; to: number; note: number; tied?: boolean }[],
  beats: number,
  meter: ScoreMeter,
  report: (kind: 'grid' | 'overlap', beat: number) => void,
): Voice {
  const perBeat = beatTicks(meter);
  const total = beats * perBeat;
  const places = new Map<number, number[]>();
  for (const n of notes) {
    const beat = Math.floor(n.from + EPSILON);
    places.set(beat, [...(places.get(beat) ?? []), Math.max(0, n.from - beat)]);
  }
  // the eighths of the x/8 meters only divide in two
  const grids = new Map([...places].map(([beat, list]) => [beat, meter.beatUnit === 4 ? beatGrid(list) : 'straight'] as const));
  const gridAt = (beat: number) => grids.get(beat) ?? 'straight';
  const snap = (at: number) => {
    const beat = Math.floor(at + EPSILON);
    const place = (at - beat) * perBeat;
    const grid = gridAt(beat);
    // a swung off-beat (2/3) is the nearest to the second eighth
    const step = grid === 'triplet' ? TRIPLET : grid === 'swung' ? EIGHTH : SIXTEENTH;
    return beat * perBeat + Math.round(place / step) * step;
  };
  const voice: Voice['notes'] = [];
  for (const n of notes) {
    const beat = Math.floor(n.from + EPSILON);
    const from = Math.min(snap(n.from), total - SIXTEENTH);
    const heard = gridAt(beat) === 'swung' && from % perBeat === EIGHTH ? beat + 2 / 3 : from / perBeat;
    if (!n.tied && Math.abs(heard - n.from) * perBeat > OFF_GRID + EPSILON) report('grid', n.from);
    const last = voice.at(-1);
    if (last && last.from === from) {
      report('overlap', n.from);
      if (n.note > last.note) voice[voice.length - 1] = { ...n, from, to: snap(n.to) };
      continue;
    }
    voice.push({ ...n, from, to: snap(n.to) });
  }
  voice.forEach((n, i) => {
    const next = voice[i + 1]?.from ?? total;
    const triplet = gridAt(Math.floor(n.from / perBeat)) === 'triplet';
    n.to = Math.max(n.to, n.from + (triplet ? TRIPLET : SIXTEENTH));
    // a note let go a little early is still written in full: no sixteenth rests after it
    if (next - n.to < EIGHTH) n.to = next;
    else if (n.to % EIGHTH === SIXTEENTH) n.to += SIXTEENTH;
    n.to = Math.min(n.to, next);
  });
  const triplets = new Set<number>();
  for (const n of voice) for (const tick of [n.from, n.to]) if (tick % SIXTEENTH) triplets.add(Math.floor(tick / perBeat));
  return { notes: voice, triplets };
}

/** Events of a bar starting at `origin` (ticks) of a voice; the rests are cut where a chord changes. */
function barEvents(voice: Voice, origin: number, meter: ScoreMeter, chordTicks: readonly number[]): ScoreEvent[] {
  const perBeat = beatTicks(meter);
  const length = meter.beatsPerBar * perBeat;
  const firstBeat = origin / perBeat;
  const triplets = new Set([...voice.triplets].map((b) => b - firstBeat).filter((b) => b >= 0 && b < meter.beatsPerBar));
  const events: ScoreEvent[] = [];
  const write = (from: number, to: number, note: number | null, tied: boolean, held: boolean) => {
    const pieces = splitValues(from, to, meter, triplets, note === null);
    pieces.forEach((p, i) => {
      const event: ScoreEvent = { ...p, note };
      if (note !== null && (i > 0 || tied)) event.tied = true;
      if (note !== null && (i < pieces.length - 1 || held)) event.tie = true;
      if (meter.beatUnit === 4 && p.len < perBeat && triplets.has(Math.floor(p.tick / perBeat))) event.triplet = true;
      events.push(event);
    });
  };
  const rest = (from: number, to: number) => {
    const cuts = [from, ...chordTicks.filter((t) => t > from && t < to), to];
    for (let i = 1; i < cuts.length; i++) if (cuts[i] > cuts[i - 1]) write(cuts[i - 1], cuts[i], null, false, false);
  };
  let at = 0;
  for (const n of voice.notes) {
    const from = Math.max(0, n.from - origin);
    const to = Math.min(length, n.to - origin);
    if (to <= 0 || from >= length || to <= from) continue;
    rest(at, from);
    write(from, to, n.note, n.from < origin || !!n.tied, n.to > origin + length);
    at = to;
  }
  rest(at, length);
  return events;
}

/** Sections to write, in order, with the times each is played in a row; the ones left out have nothing written. */
type Layout = { section: ChartClip; times: number }[];

/** Name of a section in the form. */
const labelOf = (section: ChartClip, all: readonly ChartClip[]) => section.name.trim() || `#${all.indexOf(section) + 1}`;

/** The form as musicians say it, one pass after the other: `AABA ×3 | AABC`. */
function formText(all: readonly ChartClip[], played: readonly ChartClip[]): string {
  const compact = played.every((s) => labelOf(s, all).length === 1);
  const text = (list: readonly ChartClip[]) => list.map((s) => labelOf(s, all)).join(compact ? '' : ' ');
  // a pass over the whole form repeats from the start
  const size = Array.from({ length: Math.floor(played.length / 2) }, (_, i) => i + 1).find((n) => n > 1 && played.length % n === 0 && played.every((s, i) => s === played[i % n]));
  let rows: ChartClip[][] = [[...played]];
  if (size) rows = Array.from({ length: played.length / size }, (_, i) => played.slice(i * size, (i + 1) * size));
  else if (played.every((s, i) => s !== played[i - 1])) {
    // the whole piece is in the montage: a pass ends when the route goes back (a section played twice in a row is not one)
    rows = [];
    played.forEach((s, i) => (i && s.start > played[i - 1].start ? rows.at(-1)!.push(s) : rows.push([s])));
    if (rows.some((r) => r.length < 2)) rows = [[...played]];
  }
  const groups: { text: string; times: number }[] = [];
  for (const row of rows.map(text)) {
    const last = groups.at(-1);
    if (last?.text === row) last.times++;
    else groups.push({ text: row, times: 1 });
  }
  return groups.map((g) => (g.times > 1 ? `${g.text} ×${g.times}` : g.text)).join(' | ');
}

const meterOf = (section: ChartClip): ScoreMeter => ({ beatsPerBar: section.beatsPerBar, beatUnit: beatUnit(section) });

/** Notes placed in the beats of a section. */
const placeIn = (section: ChartClip, notes: readonly Played[]) => {
  const beats = section.bars * section.beatsPerBar;
  return notes.map((n) => ({ from: Math.max(0, beatIn(section, n.from)), to: Math.min(beats, beatIn(section, n.to)), note: n.note }));
};

/** The lead sheet of a montage, in concert pitch; null without sections. */
export function buildScore(montage: Montage, title: string, settings: Omit<LeadSheet, 'parts'>): Score | null {
  const all = chartClips(montage);
  if (!all.length) return null;
  const issues: ScoreIssue[] = [];
  const issueAt = (kind: ScoreIssue['kind'], section: ChartClip, beat: number, text?: string) => {
    const at = Math.max(0, beat);
    issues.push({
      kind,
      time: chartBeatTime(section, beat),
      sectionId: section.id,
      bar: Math.floor(at / section.beatsPerBar + EPSILON) + 1,
      beat: Math.floor((at % section.beatsPerBar) + EPSILON) + 1,
      ...(text ? { text } : {}),
    });
  };

  const perSection = new Map<string, Played[]>();
  const outside: Played[] = [];
  for (const n of melodyNotes(montage, settings.melodyTrackId)) {
    const section = all.filter((s) => beatIn(s, n.from) >= -EARLY / beatTicks(meterOf(s)) && n.from < s.start + chartLength(s) - EPSILON).at(-1);
    if (section) perSection.set(section.id, [...(perSection.get(section.id) ?? []), n]);
    else outside.push(n);
  }

  // a count-in has nothing to write
  const written = all.filter((s) => s.chords.length || s.notes?.length || perSection.has(s.id));
  const sheet = written.length ? written : all;
  /** Everything written in a section: two with the same are the same section played again. */
  const contents = new Map(
    sheet.map((s) => {
      const voice = quantize(placeIn(s, perSection.get(s.id) ?? []), s.bars * s.beatsPerBar, meterOf(s), () => {});
      return [s, JSON.stringify([s.name.trim(), s.bars, s.beatsPerBar, s.beatUnit, s.key, s.chords, s.notes, voice.notes])];
    }),
  );
  const canonical = (s: ChartClip) => sheet.find((o) => contents.get(o) === contents.get(s) && Math.abs(o.bpm - s.bpm) <= SAME_TEMPO)!;
  const route = montage.tracks.find((t) => t.id === settings.routeTrackId && isRouteTrack(t))?.route ?? [];
  const played = route.flatMap((id) => sheet.find((s) => s.id === id) ?? []);
  const order: Layout = [];
  for (const [i, section] of (played.length ? played : sheet).map(canonical).entries()) {
    const last = order.at(-1);
    // along a sequence a section is written once, and the form tells where it comes back
    if (!played.length || !order.some((o) => o.section === section)) {
      if (last?.section === section) last.times++;
      else order.push({ section, times: 1 });
    } else if (last?.section === section && canonical(played[i - 1]) === section) last.times++;
  }

  const first = order[0].section;
  const before: Played[] = [];
  for (const n of outside) {
    const beat = beatIn(first, n.from);
    if (beat < 0 && beat >= -first.beatsPerBar - EPSILON) before.push(n);
    else issues.push({ kind: 'outside', time: n.from });
  }
  const guessedKey = guessKey(sheet.filter((s) => !s.key)) ?? 'C';

  /** Note held over the end of the section written before, which the montage plays right before this one. */
  let held: Played | null = null;
  const sections = order.map(({ section, times }, index): ScoreSection => {
    const meter = meterOf(section);
    const perBeat = beatTicks(meter);
    const perBar = perBeat * meter.beatsPerBar;
    const beats = section.bars * section.beatsPerBar;
    const end = section.start + chartLength(section);
    const own = perSection.get(section.id) ?? [];
    const melody = own.length > 0 || held !== null;
    const placed = placeIn(section, own);
    const voice = quantize(
      held ? [{ from: 0, to: Math.min(beats, beatIn(section, held.to)), note: held.note, tied: true }, ...placed] : placed,
      beats,
      meter,
      (kind, beat) => issueAt(kind, section, beat),
    );
    // a repeat goes back to its own beginning, not on to the next section
    const next = order[index + 1]?.section;
    const last = own.at(-1);
    held = null;
    if (last && next && times === 1 && Math.abs(next.start - end) < 0.01 && beatIn(next, last.to) >= 0.25) {
      const firstNext = perSection.get(next.id)?.[0];
      const final = voice.notes.at(-1);
      if (final?.note === last.note && (!firstNext || beatIn(next, firstNext.from) >= 0.25)) {
        held = last;
        final.to = beats * perBeat + 1;
      }
    }
    for (const c of section.chords) if (!isKnownChord(c.symbol)) issueAt('chord', section, c.beat, c.symbol);
    const bars = Array.from({ length: section.bars }, (_, bar): ScoreBar => {
      const chords = section.chords
        .filter((c) => Math.floor(c.beat / section.beatsPerBar) === bar)
        .map((c) => ({ tick: (c.beat - bar * section.beatsPerBar) * perBeat, symbol: c.symbol }));
      const remark = section.notes?.find((n) => n.bar === bar)?.text;
      const events = melody ? barEvents(voice, bar * perBar, meter, chords.map((c) => c.tick)) : [];
      return { chords, ...(remark ? { remark } : {}), events };
    });
    return {
      id: section.id,
      name: section.name.trim(),
      meter,
      key: section.key ?? settings.key ?? guessedKey,
      bpm: meanBpm(chartTempo(section)),
      times,
      melody,
      bars,
    };
  });

  const pickup = pickupBar(before, first, (kind, beat) => issueAt(kind, first, beat));
  issues.sort((a, b) => a.time - b.time);
  return {
    title,
    composer: settings.composer ?? '',
    style: settings.style ?? '',
    part: 'C',
    guessedKey,
    form: played.length ? formText(all, played) : '',
    ...(pickup ? { pickup } : {}),
    sections,
    issues,
  };
}

/** The notes before the first section as an incomplete bar, from the beat of the first one. */
function pickupBar(notes: readonly Played[], section: ChartClip, report: (kind: 'grid' | 'overlap', beat: number) => void): ScoreBar | null {
  if (!notes.length) return null;
  const meter: ScoreMeter = { beatsPerBar: section.beatsPerBar, beatUnit: beatUnit(section) };
  const beats = meter.beatsPerBar;
  const placed = notes.map((n) => ({ from: Math.max(0, beatIn(section, n.from) + beats), to: Math.min(beats, beatIn(section, n.to) + beats), note: n.note }));
  const voice = quantize(placed, beats, meter, (kind, beat) => report(kind, beat - beats));
  const from = Math.floor(voice.notes[0].from / beatTicks(meter)) * beatTicks(meter);
  const events = barEvents(voice, 0, meter, [from]).filter((e) => e.tick >= from);
  return { chords: [], events: events.map((e) => ({ ...e, tick: e.tick - from })) };
}
