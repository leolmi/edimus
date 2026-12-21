import { barAt, meanBpm } from '../audio/tempo-map';
import { chartBeatTime, chartClips, chartLength, chartTempo } from '../montage/chart';
import { isKnownChord } from '../montage/chart-text';
import { clipBeats } from '../montage/midi';
import { guessKey } from '../montage/keys';
import { ChartClip, LeadSheet, LeadSheetPart, MidiClip, Montage, beatLength, beatUnit, isCompound, isMidiClip, isMidiTrack, isRouteTrack, midiClipLength } from '../montage/montage.model';
import { drumMarks, isFoot } from './drums';
import { type Placed, pianoVoices } from './piano';
import { type Passes, type Piece, writeInOrder, writeRoute } from './roadmap';
import type { Spelled } from './spelling';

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
/** The same for the chords of a piano, often rolled. */
const OFF_GRID_CHORD = 2;
/** Difference of tempo (BPM) not worth writing. */
export const SAME_TEMPO = 2;
const EPSILON = 1e-6;

/** A written note, chord or rest: `len` is a single note value (a longer note is more of them, tied). */
export interface ScoreEvent {
  /** Position in the bar. */
  tick: number;
  len: number;
  /** MIDI note numbers, more in a chord; none = rest. */
  notes: readonly number[];
  /** Tied to the next event. */
  tie?: boolean;
  /** Continues a tied note. */
  tied?: boolean;
  /** How the notes are written (see spelling.ts). */
  spelled?: readonly Spelled[];
  /** Part of the triplet of its beat. */
  triplet?: boolean;
  /** A rest that only fills its voice, while the other one of the staff goes on. */
  hidden?: boolean;
  /** Drums: a hit that stands out. */
  accent?: boolean;
  /** Drums: the notes played as ghost notes. */
  ghosts?: readonly number[];
}

export interface ScoreBar {
  chords: { tick: number; symbol: string }[];
  /** Remark on the bar. */
  remark?: string;
  /**
   * What is on each staff, by voice (one, or two when notes are held under others); none in a section without notes,
   * written with rhythm slashes. The drums have the hands and the feet as two staves, drawn on one.
   */
  staves: ScoreEvent[][][];
}

export interface ScoreMeter {
  beatsPerBar: number;
  beatUnit: 4 | 8;
}

/** A section as written, or the part of it before or in an ending. */
export interface ScoreSection extends Omit<Piece, 'section' | 'from' | 'to'> {
  id: string;
  meter: ScoreMeter;
  /** Key it is written in (see keys.ts). */
  key: string;
  /** Beats of the meter per minute (eighths in the x/8 ones). */
  bpm: number;
  bars: ScoreBar[];
}

/**
 * What the transcription changed or left out: a note moved to the grid (`grid`), notes starting together of which
 * only the highest is written (`overlap`), a drum hit too close to another of its piece (`close`), a note outside the sections (`outside`), a chord symbol not known (`chord`).
 */
export interface ScoreIssue {
  kind: 'grid' | 'overlap' | 'close' | 'outside' | 'chord';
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

/** Length of the incomplete bar before the first section. */
export const pickupTicks = (bar: ScoreBar) => bar.staves[0][0].reduce((sum, e) => sum + e.len, 0);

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

/** What is written of a track: a line of single notes, all the notes on the two staves of a piano, the hits of the drums. */
export type Writing = 'melody' | 'piano' | 'drums';

/** A note of the track on the timeline. */
interface Played {
  from: number;
  to: number;
  note: number;
  mark?: 'accent' | 'ghost';
}

/**
 * Notes of the track as written in their clips: no swing nor humanize. A muted clip counts too (a guide not heard
 * is still the theme), unless one that plays is in its place.
 */
function playedNotes(montage: Montage, trackId: string | undefined, writing: Writing): Played[] {
  const drums = writing === 'drums';
  const track = montage.tracks.find((t) => t.id === trackId && isMidiTrack(t) && (t.instrument?.type === 'drums') === drums);
  const clips = (track?.clips ?? []).filter(isMidiClip);
  const over = (a: MidiClip, b: MidiClip) => a.start < b.start + midiClipLength(b) - EPSILON && b.start < a.start + midiClipLength(a) - EPSILON;
  const heard = clips.filter((c) => !c.muted || !clips.some((o) => !o.muted && over(c, o)));
  const markOf = drums ? drumMarks(heard.flatMap((c) => c.notes)) : () => undefined;
  return heard
    .flatMap((clip) => {
      const beat = beatLength(clip);
      return clip.notes.map((n): Played => {
        const from = clip.start + n.beat * beat;
        const mark = markOf(n);
        // a hit has no length: how it is written depends on the next ones
        const to = drums ? from : clip.start + Math.min(n.beat + (n.len ?? 1), clipBeats(clip)) * beat;
        return { from, to, note: n.note, ...(mark ? { mark } : {}) };
      });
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

/** A note placed in the beats of a section, from the one on the timeline. */
type Sung = Placed & { played: Played };

/** Notes on the grid, in ticks from the start of the stretch: one voice, in order. */
interface Voice {
  notes: { from: number; to: number; notes: number[]; tied?: boolean; played: Played[] }[];
  /** Beats read as triplets. */
  triplets: Set<number>;
}

/** Where the group of the bar a tick is in ends. */
function groupEnd(tick: number, meter: ScoreMeter): number {
  const bar = meter.beatsPerBar * beatTicks(meter);
  let end = tick - (tick % bar);
  for (const len of meterGroups(meter)) if ((end += len) > tick) break;
  return end;
}

type Report = (kind: 'grid' | 'overlap' | 'close', beat: number) => void;

/**
 * Puts on the grid notes placed in beats (from 0) of a stretch of `beats` beats: one voice, every note ending where
 * the next begins at the latest. Notes together are a chord, or in a melody only the highest is left. The beats are read
 * from the notes of `heardWith`, the other voice too.
 */
function quantize(notes: readonly Sung[], beats: number, meter: ScoreMeter, writing: Writing, report: Report, heardWith: readonly Sung[] = notes): Voice {
  const chords = writing !== 'melody';
  const perBeat = beatTicks(meter);
  const total = beats * perBeat;
  const places = new Map<number, number[]>();
  for (const n of heardWith) {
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
    const last = voice.at(-1);
    const together = last?.from === from;
    if (!n.tied && !(chords && together) && Math.abs(heard - n.from) * perBeat > (chords ? OFF_GRID_CHORD : OFF_GRID) + EPSILON) report('grid', n.from);
    if (together && chords) {
      if (!last.notes.includes(n.note)) last.notes = [...last.notes, n.note].sort((a, b) => a - b);
      else if (writing === 'drums' && last.played.every((p) => p.note !== n.note || Math.abs(p.from - n.played.from) > EPSILON)) report('close', n.from);
      last.to = Math.max(last.to, snap(n.to));
      last.played.push(n.played);
      // struck again with the ones held
      if (!n.tied) delete last.tied;
      continue;
    }
    const written = { from, to: snap(n.to), notes: [n.note], ...(n.tied ? { tied: true } : {}), played: [n.played] };
    if (together) {
      report('overlap', n.from);
      if (n.note > last.notes[0]) voice[voice.length - 1] = written;
      continue;
    }
    voice.push(written);
  }
  voice.forEach((n, i) => {
    const next = voice[i + 1]?.from ?? total;
    if (writing === 'drums') {
      // up to the next hit or to the end of its beat, never tied
      const to = Math.min(next, groupEnd(n.from, meter));
      n.to = VALUES.has(to - n.from) || meter.beatUnit === 4 ? to : n.from + Math.max(...[...VALUES].filter((v) => v <= to - n.from));
      return;
    }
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
function barEvents(voice: Voice, origin: number, meter: ScoreMeter, chordTicks: readonly number[], writing: Writing): ScoreEvent[] {
  const perBeat = beatTicks(meter);
  const length = meter.beatsPerBar * perBeat;
  const firstBeat = origin / perBeat;
  const triplets = new Set([...voice.triplets].map((b) => b - firstBeat).filter((b) => b >= 0 && b < meter.beatsPerBar));
  const events: ScoreEvent[] = [];
  const write = (from: number, to: number, notes: readonly number[], tied: boolean, held: boolean, marks: Pick<ScoreEvent, 'accent' | 'ghosts'> = {}) => {
    const pieces = splitValues(from, to, meter, triplets, !notes.length);
    pieces.forEach((p, i) => {
      const event: ScoreEvent = { ...p, notes, ...marks };
      if (notes.length && (i > 0 || tied)) event.tied = true;
      if (notes.length && (i < pieces.length - 1 || held)) event.tie = true;
      if (meter.beatUnit === 4 && p.len < perBeat && triplets.has(Math.floor(p.tick / perBeat))) event.triplet = true;
      events.push(event);
    });
  };
  const rest = (from: number, to: number) => {
    const cuts = [from, ...chordTicks.filter((t) => t > from && t < to), to];
    for (let i = 1; i < cuts.length; i++) if (cuts[i] > cuts[i - 1]) write(cuts[i - 1], cuts[i], [], false, false);
  };
  let at = 0;
  for (const n of voice.notes) {
    const from = Math.max(0, n.from - origin);
    let to = Math.min(length, n.to - origin);
    if (to <= 0 || from >= length || to <= from) continue;
    // a chord symbol always has a hit or a rest of the drums under it
    if (writing === 'drums') to = chordTicks.find((t) => t > from && t < to) ?? to;
    rest(at, from);
    write(from, to, n.notes, n.from < origin || !!n.tied, n.to > origin + length, writing === 'drums' ? marksOf(n) : {});
    at = to;
  }
  rest(at, length);
  return events;
}

/** Accent and ghost notes of a hit. */
function marksOf({ notes, played }: Voice['notes'][number]): Pick<ScoreEvent, 'accent' | 'ghosts'> {
  const ghosts = notes.filter((note) => played.every((p) => p.note !== note || p.mark === 'ghost'));
  return { ...(played.some((p) => p.mark === 'accent') ? { accent: true } : {}), ...(ghosts.length ? { ghosts } : {}) };
}

/** Name of a section in the form. */
const labelOf = (section: ChartClip, all: readonly ChartClip[]) => section.name.trim() || `#${all.indexOf(section) + 1}`;

/** The form as musicians say it, one pass after the other: `AABA ×3 | AABC`. The `passes` written once with a jump around them stand out. */
function formText(all: readonly ChartClip[], played: readonly ChartClip[], passes?: Passes): string {
  const compact = played.every((s) => labelOf(s, all).length === 1);
  const text = (list: readonly ChartClip[]) => list.map((s) => labelOf(s, all)).join(compact ? '' : ' ');
  if (passes) {
    const { from, size, times } = passes;
    const parts = [text(played.slice(0, from)), `${text(played.slice(from, from + size))} ×${times}`, text(played.slice(from + size * times))];
    return parts.filter(Boolean).join(' | ');
  }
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

/** Name without what tells the versions of a section apart: `A`, `A2` and `A'` are the same one. */
const family = (section: ChartClip) => section.name.trim().replace(/[\s\d'’′]+$/, '').toLocaleLowerCase();

const isRest = (e: ScoreEvent) => !e.notes.length;

/** The voices of a staff in a bar: without the second where it is silent, and with no rests of one where the other goes on. */
function barStaff(voices: readonly ScoreEvent[][]): ScoreEvent[][] {
  const [moving, held] = voices;
  if (!held || held.every(isRest)) return [moving];
  const hide = (e: ScoreEvent) => (isRest(e) ? { ...e, hidden: true } : e);
  // only the held notes: the rests are theirs
  if (moving.every(isRest)) return [moving.map(hide), held];
  const sounds = (from: number, to: number) => {
    let at = from;
    for (const e of held) if (!isRest(e) && e.tick <= at) at = Math.max(at, e.tick + e.len);
    return at >= to;
  };
  return [moving.map((e) => (sounds(e.tick, e.tick + e.len) ? hide(e) : e)), held.map(hide)];
}

/**
 * The hands and the feet of a bar of the drums. A group with nothing has the rest of the hands; where only the feet play
 * the rests are theirs, elsewhere they have none. A silent bar has one rest, of the feet: abcjs centers it.
 */
function drumBar([hands, feet]: readonly ScoreEvent[][], meter: ScoreMeter): ScoreEvent[][][] {
  const hide = (e: ScoreEvent) => ({ ...e, hidden: true });
  if ([...hands, ...feet].every(isRest)) return [[hands.map(hide)], [[{ tick: 0, len: feet.reduce((sum, e) => sum + e.len, 0), notes: [] }]]];
  let end = 0;
  const groups = meterGroups(meter).map((len) => ({ from: end, to: (end += len) }));
  const plays = (events: readonly ScoreEvent[], { from, to }: { from: number; to: number }) => events.some((e) => !isRest(e) && e.tick < to && e.tick + e.len > from);
  /** The rests of a voice, one for each group, shown or not; the ones shown in a row are written as one. */
  const rests = (events: readonly ScoreEvent[], shown: (rest: ScoreEvent, group: { from: number; to: number }) => boolean) =>
    events.flatMap((e) => {
      if (!isRest(e)) return [e];
      const parts: { from: number; to: number; shown: boolean }[] = [];
      for (const g of groups) {
        const from = Math.max(g.from, e.tick);
        const to = Math.min(g.to, e.tick + e.len);
        if (to <= from) continue;
        const part = { from, to, shown: shown({ ...e, tick: from, len: to - from }, g) };
        const last = parts.at(-1);
        if (last?.shown && part.shown) last.to = to;
        else parts.push(part);
      }
      if (parts.length === 1) return [parts[0].shown ? e : hide(e)];
      return parts.flatMap((p) => (p.shown ? splitValues(p.from, p.to, meter, new Set(), true).map((v) => ({ ...v, notes: [] })) : [{ tick: p.from, len: p.to - p.from, notes: [], hidden: true }]));
    });
  const covered = ({ tick, len }: ScoreEvent) => {
    let at = tick;
    for (const e of feet) if (!isRest(e) && e.tick <= at) at = Math.max(at, e.tick + e.len);
    return at >= tick + len;
  };
  return [
    [rests(hands, (rest, group) => (plays(hands, group) ? !covered(rest) : !plays(feet, group)))],
    [rests(feet, (_, group) => plays(feet, group) && !plays(hands, group))],
  ];
}

/** Takes away the ties to a chord not there: past the end of a section it may go on in another voice. */
function closeTies(bars: readonly ScoreBar[]): void {
  bars.forEach((bar, i) =>
    bar.staves.forEach((voices, staff) =>
      voices.forEach((events, voice) => {
        const last = events.at(-1);
        const next = bars[i + 1]?.staves[staff]?.[voice]?.[0];
        if (last?.tie && !(next?.tied && `${next.notes}` === `${last.notes}`)) delete last.tie;
      }),
    ),
  );
}

/** Bars written the same at the beginning of two sections; the note held out of the last one goes in the ending with it. */
function sameBars(a: readonly ScoreBar[], b: readonly ScoreBar[]): number {
  let bars = 0;
  while (bars < Math.min(a.length, b.length) && JSON.stringify(a[bars]) === JSON.stringify(b[bars])) bars++;
  while (bars && a[bars - 1].staves.some((voices) => voices.some((events) => events.at(-1)?.tie))) bars--;
  return bars;
}

/** Notes placed in the beats of a section. */
const placeIn = (section: ChartClip, notes: readonly Played[]): Sung[] => {
  const beats = section.bars * section.beatsPerBar;
  return notes.map((n) => ({ from: Math.max(0, beatIn(section, n.from)), to: Math.min(beats, beatIn(section, n.to)), note: n.note, played: n }));
};

/**
 * The lead sheet of a track of a montage (without one, of the chords only), in concert pitch; null without sections.
 * Only a track of drums has their `writing`.
 */
export function buildScore(montage: Montage, title: string, settings: Omit<LeadSheet, 'sheets'>, trackId?: string, writing: Writing = 'melody'): Score | null {
  const all = chartClips(montage);
  if (!all.length) return null;
  const issues: ScoreIssue[] = [];
  const issueAt = (kind: ScoreIssue['kind'], section: ChartClip, beat: number, text?: string) => {
    const at = Math.max(0, beat);
    const time = chartBeatTime(section, beat);
    // once for the voices together
    if (writing !== 'melody' && issues.some((o) => o.kind === kind && Math.abs(o.time - time) < EPSILON)) return;
    issues.push({
      kind,
      time,
      sectionId: section.id,
      bar: Math.floor(at / section.beatsPerBar + EPSILON) + 1,
      beat: Math.floor((at % section.beatsPerBar) + EPSILON) + 1,
      ...(text ? { text } : {}),
    });
  };

  /** Notes placed in beats on the grid, by staff and voice. */
  const voicesOf = (notes: readonly Sung[], beats: number, meter: ScoreMeter, report: Report = () => {}): Voice[][] => {
    if (writing === 'drums') return [false, true].map((foot) => [quantize(notes.filter((n) => isFoot(n.note) === foot), beats, meter, writing, report, notes)]);
    return (writing === 'piano' ? pianoVoices(notes, meter) : [[notes]]).map((voices) => voices.map((voice) => quantize(voice, beats, meter, writing, report)));
  };
  /** The events of the voices of a bar, by staff. */
  const stavesOf = (staves: readonly Voice[][], meter: ScoreMeter, events: (voice: Voice, staff: number) => ScoreEvent[]) => {
    const written = staves.map((voices, staff) => voices.map((v) => events(v, staff)));
    return writing === 'drums' && written.length ? drumBar(written.flat(), meter) : written.map(barStaff);
  };

  const perSection = new Map<string, Played[]>();
  const outside: Played[] = [];
  for (const n of playedNotes(montage, trackId, writing)) {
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
      const staves = voicesOf(placeIn(s, perSection.get(s.id) ?? []), s.bars * s.beatsPerBar, meterOf(s));
      const notes = staves.map((voices) => voices.map((v) => v.notes.map((n) => [n.from, n.to, n.notes])));
      return [s, JSON.stringify([s.name.trim(), s.bars, s.beatsPerBar, s.beatUnit, s.key, s.chords, s.notes, notes])];
    }),
  );
  const canonical = (s: ChartClip) => sheet.find((o) => contents.get(o) === contents.get(s) && Math.abs(o.bpm - s.bpm) <= SAME_TEMPO)!;
  const route = montage.tracks.find((t) => t.id === settings.routeTrackId && isRouteTrack(t))?.route ?? [];
  const played = route.flatMap((id) => sheet.find((s) => s.id === id) ?? []);
  const guessedKey = guessKey(sheet.filter((s) => !s.key)) ?? 'C';
  const keyIn = (section: ChartClip) => section.key ?? settings.key ?? guessedKey;

  /** Bars of a section with its notes on the grid. */
  const barsOf = (section: ChartClip, staves: readonly Voice[][]) => {
    const meter = meterOf(section);
    const perBeat = beatTicks(meter);
    return Array.from({ length: section.bars }, (_, bar): ScoreBar => {
      const chords = section.chords
        .filter((c) => Math.floor(c.beat / section.beatsPerBar) === bar)
        .map((c) => ({ tick: (c.beat - bar * section.beatsPerBar) * perBeat, symbol: c.symbol }));
      const remark = section.notes?.find((n) => n.bar === bar)?.text;
      const origin = bar * perBeat * meter.beatsPerBar;
      // the chord symbols are over the first staff
      const cuts = (staff: number) => (staff ? [] : chords.map((c) => c.tick));
      return { chords, ...(remark ? { remark } : {}), staves: stavesOf(staves, meter, (v, staff) => barEvents(v, origin, meter, cuts(staff), writing)) };
    });
  };
  const alone = new Map<ChartClip, ScoreBar[]>();
  const barsAlone = (section: ChartClip) => {
    let bars = alone.get(section);
    if (!bars) {
      const own = perSection.get(section.id) ?? [];
      bars = barsOf(section, own.length ? voicesOf(placeIn(section, own), section.bars * section.beatsPerBar, meterOf(section)) : []);
      alone.set(section, bars);
    }
    return bars;
  };
  const shared = (a: ChartClip, b: ChartClip) => {
    const alike = family(a) === family(b) && a.beatsPerBar === b.beatsPerBar && beatUnit(a) === beatUnit(b) && keyIn(a) === keyIn(b) && Math.abs(a.bpm - b.bpm) <= SAME_TEMPO;
    return alike ? sameBars(barsAlone(a), barsAlone(b)) : 0;
  };
  const line = (played.length ? played : sheet).map(canonical);
  // along a sequence a section is written once, and the jumps or the form tell where it comes back
  const { pieces, passes }: ReturnType<typeof writeRoute> = played.length ? writeRoute(line, shared) : { pieces: writeInOrder(line, shared) };

  const first = pieces[0].section;
  const before: Played[] = [];
  for (const n of outside) {
    const beat = beatIn(first, n.from);
    if (beat < 0 && beat >= -first.beatsPerBar - EPSILON) before.push(n);
    else issues.push({ kind: 'outside', time: n.from });
  }

  /** Notes held over the end of the section written before, which the montage plays right before this one. */
  let held: Played[] = [];
  const write = (section: ChartClip, next: ChartClip | undefined) => {
    const meter = meterOf(section);
    const beats = section.bars * section.beatsPerBar;
    const own = perSection.get(section.id) ?? [];
    const before = held.map((n): Sung => ({ from: 0, to: Math.min(beats, beatIn(section, n.to)), note: n.note, tied: true, played: n }));
    const staves = own.length || before.length ? voicesOf([...before, ...placeIn(section, own)], beats, meter, (kind, beat) => issueAt(kind, section, beat)) : [];
    held = [];
    if (next && Math.abs(next.start - section.start - chartLength(section)) < 0.01) {
      const firstNext = voicesOf(placeIn(next, perSection.get(next.id) ?? []), next.bars * next.beatsPerBar, meterOf(next)).map((voices) =>
        Math.min(...voices.flatMap((v) => v.notes.slice(0, 1).map((n) => n.from / beatTicks(meterOf(next))))),
      );
      staves.forEach((voices, staff) => {
        // what the next section plays on the same staff ends it
        if (firstNext[staff] < 0.25) return;
        for (const { notes } of voices) {
          const final = notes.at(-1);
          const to = Math.max(...(final?.played ?? []).map((n) => n.to));
          if (!final || beatIn(next, to) < 0.25) continue;
          held.push(...final.played.filter((n, i, all) => all.findIndex((o) => o.note === n.note) === i && final.notes.includes(n.note)).map((n) => ({ ...n, to })));
          final.to = beats * beatTicks(meter) + 1;
        }
      });
    }
    for (const c of section.chords) if (!isKnownChord(c.symbol)) issueAt('chord', section, c.beat, c.symbol);
    return barsOf(section, staves);
  };
  /** The section played after another every time, if it is always the same. */
  const following = (section: ChartClip) => {
    const after = new Set(line.flatMap((s, i) => (s === section && line[i + 1] ? [line[i + 1]] : [])));
    return after.size === 1 ? [...after][0] : undefined;
  };
  let current: ReturnType<typeof write>;
  const sections = pieces.map(({ section, from, to, ...marks }, i): ScoreSection => {
    // the bars before the endings and the first ending are of the same section
    if (!from || pieces[i - 1]?.section !== section) {
      const end = pieces.slice(i).find((p) => p.section === section && p.to === section.bars)!;
      const next = pieces[pieces.indexOf(end) + 1]?.section;
      // a repeat goes back to its own beginning, not on to the next section
      current = write(section, next && !end.times && following(section) === next ? next : undefined);
    }
    return {
      ...marks,
      id: section.id,
      meter: meterOf(section),
      key: keyIn(section),
      bpm: meanBpm(chartTempo(section)),
      bars: current.slice(from, to),
    };
  });

  closeTies(sections.flatMap((s) => s.bars));

  const pickup = pickupBar(before, first, writing, (notes, beats, meter) => voicesOf(notes, beats, meter, (kind, beat) => issueAt(kind, first, beat - beats)), stavesOf);
  issues.sort((a, b) => a.time - b.time);
  return {
    title,
    composer: settings.composer ?? '',
    style: settings.style ?? '',
    part: 'C',
    guessedKey,
    form: played.length ? formText(all, played, passes) : '',
    ...(pickup ? { pickup } : {}),
    sections,
    issues,
  };
}

/** The notes before the first section as an incomplete bar, from the beat of the first one. */
function pickupBar(
  notes: readonly Played[],
  section: ChartClip,
  writing: Writing,
  voicesOf: (notes: readonly Sung[], beats: number, meter: ScoreMeter) => Voice[][],
  stavesOf: (staves: readonly Voice[][], meter: ScoreMeter, events: (voice: Voice) => ScoreEvent[]) => ScoreEvent[][][],
): ScoreBar | null {
  if (!notes.length) return null;
  const meter: ScoreMeter = { beatsPerBar: section.beatsPerBar, beatUnit: beatUnit(section) };
  const beats = meter.beatsPerBar;
  const placed = notes.map((n) => ({ from: Math.max(0, beatIn(section, n.from) + beats), to: Math.min(beats, beatIn(section, n.to) + beats), note: n.note, played: n }));
  const staves = voicesOf(placed, beats, meter);
  const start = Math.min(...staves.flat().flatMap((v) => v.notes.map((n) => n.from)));
  const from = Math.floor(start / beatTicks(meter)) * beatTicks(meter);
  const eventsOf = (voice: Voice) => barEvents(voice, 0, meter, [from], writing).filter((e) => e.tick >= from).map((e) => ({ ...e, tick: e.tick - from }));
  return { chords: [], staves: stavesOf(staves, meter, eventsOf) };
}
