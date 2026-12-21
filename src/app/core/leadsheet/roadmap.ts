import type { ChartClip } from '../montage/montage.model';

/**
 * How a route is written down with every section once: repeats, endings, D.C./D.S., Fine and coda (see
 * docs/leadsheet.md). The jumps are written only when, followed to the letter, they give the route back.
 */

/** A stretch of a section as written: whole, or cut where the endings begin. */
export interface Piece {
  section: ChartClip;
  /** Bars of the section, `to` excluded. */
  from: number;
  to: number;
  name: string;
  /** A repeat begins here. */
  repeat?: boolean;
  /** A repeat ends here: times it is played (2 at the end of an ending, whose label tells). */
  times?: number;
  /** Times this ending is played, like `1, 2`. */
  ending?: string;
  segno?: boolean;
  /** The coda begins here. */
  coda?: boolean;
  /** At the end: jump to the coda, the last time. */
  toCoda?: boolean;
  /** At the end: end of the piece, after the jump. */
  fine?: boolean;
  /** At the end: jump back. */
  jump?: Jump;
}

export interface Jump {
  /** From the beginning or from the segno. */
  from: 'D.C.' | 'D.S.';
  to?: 'fine' | 'coda';
  /** The repeats are played again after the jump. */
  repeats?: boolean;
}

/** Bars two sections have in common from the start, when they are versions of the same one (else 0). */
export type SharedBars = (a: ChartClip, b: ChartClip) => number;

/** Sections played one after the other, once or more, the last one maybe with a different end every time. */
interface Group {
  sections: ChartClip[];
  times: number;
  /** Played after `sections`, one at each time. */
  endings?: { section: ChartClip; label: string }[];
  /** Bars the endings have in common, written before them. */
  shared: number;
}

/** A route as groups, up to `at`: its end, or where it goes back to a section already written. */
interface Reading {
  groups: Group[];
  at: number;
}

/** Passes over the same form, one after the other, written once. */
export interface Passes {
  from: number;
  size: number;
  times: number;
}

interface Return {
  /** Section the jump goes back to. */
  start: ChartClip;
  /** Last section played from there, before the coda if there is one. */
  end: ChartClip;
  /** The repeats are played again. */
  repeats: boolean;
}

interface Plan {
  groups: Group[];
  coda: Group[];
  back?: Return;
  passes?: Passes;
  /** Place in the route the jump is taken at. */
  at: number;
}

/** Readings tried before giving up: a real piece needs a few. */
const MAX_READINGS = 5000;

const sum = (list: readonly number[]) => list.reduce((a, b) => a + b, 0);

/**
 * The groups a route can begin with at a place, from the shortest, and the sections each one plays. With `together`
 * the versions of a section played in a row are always its endings.
 */
function* groupsAt(route: readonly ChartClip[], at: number, written: ReadonlySet<ChartClip>, shared: SharedBars, together: boolean, longest = Infinity): Generator<{ group: Group; played: number }> {
  let distinct = 0;
  while (at + distinct < route.length && !written.has(route[at + distinct]) && route.indexOf(route[at + distinct], at) === at + distinct) distinct++;
  for (let size = 1; size <= Math.min(distinct, longest); size++) {
    const common = route.slice(at, at + size - 1);
    // the last section of every time
    const lasts = [route[at + size - 1]];
    for (;;) {
      const next = at + lasts.length * size;
      const last = route[next + size - 1];
      if (!last || !common.every((s, i) => route[next + i] === s)) break;
      if (last !== lasts.at(-1) && (written.has(last) || common.includes(last) || lasts.includes(last))) break;
      // with nothing before them, only the versions of one section are endings
      if (size === 1 && last !== lasts[0] && !shared(lasts[0], last)) break;
      lasts.push(last);
    }
    const same = lasts.filter((s) => s === lasts[0]).length;
    // the repeat ends with the last ending, which plays once
    const ends = [...lasts];
    while (ends.length > 1 && ends.at(-1) === ends.at(-2)) {
      const repeated = ends.at(-1);
      while (ends.at(-1) === repeated) ends.pop();
    }
    const endings = [...new Set(ends)];
    if (endings.length > 1) {
      const bars = Math.min(...endings.slice(1).map((s) => shared(endings[0], s)), ...endings.map((s) => s.bars - 1));
      const before = sum(common.map((s) => s.bars)) + bars;
      if (endings.every((s) => s.bars - bars <= before)) {
        const label = (section: ChartClip) => ends.flatMap((s, i) => (s === section ? [i + 1] : [])).join(', ');
        yield { group: { sections: common, times: ends.length, endings: endings.map((section) => ({ section, label: label(section) })), shared: bars }, played: ends.length * size };
        if (together && size === 1) return;
      }
    }
    if (same > 1) yield { group: { sections: route.slice(at, at + size), times: same, shared: 0 }, played: same * size };
    else if (size === 1) yield { group: { sections: [route[at]], times: 1, shared: 0 }, played: 1 };
  }
}

/** Every way to read a route from a place on. */
function* readings(route: readonly ChartClip[], at: number, written: ReadonlySet<ChartClip>, shared: SharedBars, together: boolean): Generator<Reading> {
  if (at === route.length || written.has(route[at])) {
    yield { groups: [], at };
    return;
  }
  for (const { group, played } of groupsAt(route, at, written, shared, together)) {
    const now = new Set([...written, ...sectionsOf(group)]);
    for (const rest of readings(route, at + played, now, shared, together)) yield { groups: [group, ...rest.groups], at: rest.at };
  }
}

const sectionsOf = (group: Group) => [...group.sections, ...(group.endings ?? []).map((e) => e.section)];
const writtenIn = (groups: readonly Group[]) => new Set(groups.flatMap(sectionsOf));
const isRepeated = (group: Group) => group.times > 1;

/** Reading of the whole route without going back; null when there is none. */
function straight(route: readonly ChartClip[], written: ReadonlySet<ChartClip>, shared: SharedBars, together = true): Group[] | null {
  let tried = 0;
  for (const reading of readings(route, 0, written, shared, together)) {
    if (reading.at === route.length) return reading.groups;
    if (++tried > MAX_READINGS) break;
  }
  return null;
}

/** What a group plays, with its repeats or the last time only. */
function playedBy(group: Group, repeats: boolean): ChartClip[] {
  const time = (i: number) => [...group.sections, ...(group.endings ?? []).filter((e) => e.label.split(', ').includes(`${i}`)).map((e) => e.section)];
  return repeats ? Array.from({ length: group.times }, (_, i) => time(i + 1)).flat() : time(group.times);
}

/** The jump back after some groups that plays the rest of a route: it stops before their end, or goes on in a coda. */
function returning(groups: readonly Group[], rest: readonly ChartClip[], shared: SharedBars): Pick<Plan, 'back' | 'coda'> | null {
  const written = writtenIn(groups);
  const count = rest.findIndex((s) => !written.has(s));
  const walk = count < 0 ? rest : rest.slice(0, count);
  const tail = count < 0 ? [] : rest.slice(count);
  const coda = straight(tail, written, shared);
  if (!coda || !walk.length) return null;
  for (const repeats of [false, true]) {
    const all = groups.map((g) => playedBy(g, repeats));
    const line = all.flat();
    // with the repeats it begins and ends with whole groups
    const edges = new Set<number>([0]);
    all.reduce((at, list) => (edges.add(at + list.length), at + list.length), 0);
    for (let from = 0; from + walk.length <= line.length; from++) {
      const to = from + walk.length;
      if (!walk.every((s, i) => line[from + i] === s)) continue;
      if (repeats && !(edges.has(from) && edges.has(to))) continue;
      // up to the end it already stops at, it would be a repeat
      if (to === line.length && (repeats || !tail.length)) continue;
      return { back: { start: walk[0], end: walk.at(-1)!, repeats }, coda };
    }
  }
  return null;
}

/** A route with one jump back; null when there is no way. */
function jumping(route: readonly ChartClip[], shared: SharedBars, together: boolean): Plan | null {
  let tried = 0;
  for (const reading of readings(route, 0, new Set(), shared, together)) {
    const found = returning(reading.groups, route.slice(reading.at), shared);
    if (found) return { groups: reading.groups, at: reading.at, ...found };
    if (++tried > MAX_READINGS) break;
  }
  return null;
}

/** A route without jumps; null when there is no way. */
function inLine(route: readonly ChartClip[], shared: SharedBars, together: boolean): Plan | null {
  const groups = straight(route, new Set(), shared, together);
  return groups && { groups, coda: [], at: route.length };
}

/** A route with one jump back at the most, the versions of a section written together; null when there is no way. */
function direct(route: readonly ChartClip[], shared: SharedBars): Plan | null {
  return inLine(route, shared, true) ?? jumping(route, shared, true);
}

/** Length of the pass a stretch is made of, played over and over; its whole length when it is not. */
const passOf = (list: readonly ChartClip[]) => Array.from(list, (_, i) => i + 1).find((n) => list.length % n === 0 && list.every((s, i) => s === list[i % n])) ?? list.length;

/**
 * The jumps of a route. The passes over the same form (the solos) are taken once: how many they are is in the line
 * of the form, as musicians expect.
 */
function planOf(route: readonly ChartClip[], shared: SharedBars): Plan | null {
  const pass = passOf(route);
  if (pass > 1 && pass < route.length) return direct(route.slice(0, pass), shared);
  const plan = direct(route, shared);
  if (plan) return plan;
  const passes: Passes[] = [];
  for (let from = 0; from < route.length; from++) {
    for (let size = 2; from + 2 * size <= route.length; size++) {
      let times = 1;
      while (from + (times + 1) * size <= route.length && route.slice(from, from + size).every((s, i) => route[from + times * size + i] === s)) times++;
      if (times > 1 && passOf(route.slice(from, from + size)) === size) passes.push({ from, size, times });
    }
  }
  passes.sort((a, b) => b.size * b.times - a.size * a.times || a.size - b.size);
  for (const found of passes) {
    const { from, size, times } = found;
    const before = route.slice(0, from);
    const form = route.slice(from, from + size);
    const after = route.slice(from + size * times);
    // the form begins and ends on its own: a jump at its end, then the coda
    const intro = straight(before, new Set(), shared);
    const groups = intro && straight(form, writtenIn(intro), shared);
    const coda = groups && straight(after, writtenIn([...intro, ...groups]), shared);
    // two versions of a section played over and over are one repeat of both
    const versions = groups?.length === 1 && !groups[0].sections.length;
    if (coda && !versions) return { groups: [...intro, ...groups], coda, back: { start: form[0], end: form.at(-1)!, repeats: groups.some(isRepeated) }, at: from + size, passes: found };
    const once = jumping([...before, ...form, ...after], shared, true);
    if (once?.back) {
      // the same jump also begins every pass; versions written together begin in the same place
      const start = once.back.start;
      const together = once.groups.some((g) => !g.sections.length && [start, form[0]].every((s) => sectionsOf(g).includes(s)));
      if ((start === form[0] || together) && once.at > from && once.at <= from + size) return { ...once, passes: found };
    }
  }
  // the versions of a section one after the other
  return inLine(route, shared, false) ?? jumping(route, shared, false);
}

/** Names of the versions of a section written together, each once. */
const joined = (sections: readonly ChartClip[]) => [...new Set(sections.map((s) => s.name.trim()))].filter(Boolean).join(', ');

function piecesOf(group: Group): Piece[] {
  const whole = (section: ChartClip): Piece => ({ section, from: 0, to: section.bars, name: section.name.trim() });
  const pieces = group.sections.map(whole);
  const { endings, shared } = group;
  if (endings && shared) pieces.push({ ...whole(endings[0].section), to: shared, name: joined(endings.map((e) => e.section)) });
  if (isRepeated(group)) pieces[0].repeat = true;
  if (!endings) {
    if (isRepeated(group)) pieces.at(-1)!.times = group.times;
    return pieces;
  }
  endings.forEach(({ section, label }, i) =>
    pieces.push({ ...whole(section), from: shared, ...(shared ? { name: '' } : {}), ending: label, ...(i < endings.length - 1 ? { times: 2 } : {}) }),
  );
  return pieces;
}

/** The pieces of a plan with its marks. */
function marked({ groups, coda, back }: Plan): Piece[] {
  const main = groups.map(piecesOf);
  const last = coda.flatMap(piecesOf);
  const pieces = main.flat();
  if (back) {
    // versions written together begin with the bars they share
    const index = groups.findIndex((g) => sectionsOf(g).includes(back.start));
    const start = main[index].find((p) => p.section === back.start && !(p.ending && groups[index].shared)) ?? main[index][groups[index].sections.length];
    const end = pieces.filter((p) => p.section === back.end).at(-1)!;
    const jumping = pieces.at(-1)!;
    const fromTop = start === pieces[0];
    if (!fromTop) start.segno = true;
    if (last.length) {
      end.toCoda = true;
      last[0].coda = true;
    } else if (end !== jumping) end.fine = true;
    const to = last.length ? 'coda' : end !== jumping ? 'fine' : undefined;
    jumping.jump = { from: fromTop ? 'D.C.' : 'D.S.', ...(to ? { to } : {}), ...(back.repeats ? { repeats: true } : {}) };
  }
  return [...pieces, ...last];
}

/**
 * The sections of a sequence as written, each once in the order they come: with the jumps when they give the route
 * back, else only with the repeats and the endings played in a row (the line of the form tells the rest). `passes` are
 * the ones to be told there too.
 */
export function writeRoute(route: readonly ChartClip[], shared: SharedBars): { pieces: Piece[]; passes?: Passes } {
  const plan = planOf(route, shared);
  return plan ? { pieces: marked(plan), passes: plan.passes } : { pieces: writeInOrder(route, shared, true) };
}

/** The sections one after the other, with the repeats and the endings of the ones in a row; `once`: not again when they come back. */
export function writeInOrder(sections: readonly ChartClip[], shared: SharedBars, once = false): Piece[] {
  const pieces: Piece[] = [];
  const written = new Set<ChartClip>();
  let at = 0;
  while (at < sections.length) {
    if (once && written.has(sections[at])) {
      at++;
      continue;
    }
    const [{ group, played }] = groupsAt(sections, at, once ? written : new Set(), shared, true, 1);
    for (const s of sectionsOf(group)) written.add(s);
    pieces.push(...piecesOf(group));
    at += played;
  }
  return pieces;
}
