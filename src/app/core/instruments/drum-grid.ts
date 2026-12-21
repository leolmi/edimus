import { MidiClip, MidiNote, PedalSpan, beatUnit, meterLabel } from '../montage/montage.model';
import { MAX_MIDI_BARS, normalizeNotes, withPedal } from '../montage/midi';
import { erasePedal, pressPedal } from '../montage/pedal';
import { DrumKit, kitNotes, noteName, parseNoteName, usualNotes } from './kit';

/**
 * Text grid of the notes of a MIDI clip, read and written by the AI (see docs/instruments.md):
 * one row per piece (per note for a pitched instrument, `=` holding a note), one character per step,
 * a space between beats and `|` between bars.
 */

/** Steps per whole note allowed: resolution / 4 steps per beat (resolution / 8 in the x/8 meters). */
export const GRID_RESOLUTIONS = [4, 8, 12, 16, 24, 32, 48];
/**
 * Tried in this order when no resolution is asked: the first one holding every note (finer grids are
 * hard to read, the notes off these are listed apart). In x/8 the eighth is the beat: no triplets of it.
 */
const AUTO_RESOLUTIONS = { 4: [16, 12, 24], 8: [16, 24] } as const;

/** Velocity of each symbol of the grid. */
export const GRID_SYMBOLS: Record<string, number> = { x: 96, X: 120, '>': 64, g: 40 };
/** Open hi-hat, on the row of the closed one. */
const OPEN = { o: 96, O: 120 } as Record<string, number>;
const HH = 42;
const HH_OPEN = 46;

export const GRID_LEGEND = '. or - nothing · x hit (vel 96) · X accent (120) · > soft (64) · g ghost note (40) · o / O open hi-hat on the hh row';
/** Holds the note before on its row for one more step (pitched instruments). */
const HOLD = '=';
export const PITCHED_LEGEND =
  '. or - nothing · x note (vel 96) · X accent (120) · > soft (64) · g ghost note (40) · = holds the note one more step (a note without = lasts one step) · rows are notes, C4 = 60';
/** Row of the sustain pedal of a polyphonic kit (the piano). */
const PEDAL_ROW = 'pedal';
export const PIANO_LEGEND = `${PITCHED_LEGEND} · row ${PEDAL_ROW}: x presses the sustain pedal (again: changes it), = keeps it down, . up`;

/** The legend of the grid of a kit. */
export const gridLegend = (kit: DrumKit) => (kit.polyphonic ? PIANO_LEGEND : kit.pitched ? PITCHED_LEGEND : GRID_LEGEND);

/** Order of the rows (drum notation from the bottom up); the other pieces follow by note number. */
const ROW_ORDER = [36, 35, 38, 40, 37, 41, 43, 45, 47, 48, 50, 42, 44, 46, 51, 53, 59, 49, 57, 55, 52];

/** Place of a note among the rows (smaller first). */
export function rowOrder(note: number): number {
  const i = ROW_ORDER.indexOf(note);
  return i < 0 ? ROW_ORDER.length + note : i;
}

/** Name of the row of a note in a kit (`n<number>` for the notes without a name; the note name for a pitched kit). */
export const rowName = (kit: DrumKit, note: number) => (kit.pitched ? noteName(note) : (kit.notes[note]?.name ?? `n${note}`));

/** Note of a row name: a name of the kit, `n<number>` or a plain number; for a pitched kit a note name (E1, F#2, Bb1). */
export function rowNote(kit: DrumKit, name: string): number {
  if (kit.pitched) {
    const note = parseNoteName(name) ?? (/^n?(\d{1,3})$/i.test(name) ? Number(name.replace(/^n/i, '')) : undefined);
    const range = kit.range ?? { lo: 0, hi: 127 };
    if (note === undefined || note > 127) throw new Error(`Unknown note "${name}": write a note name like E1, F#2, Bb1 (C4 = 60) or a MIDI number`);
    if (note < range.lo || note > range.hi) throw new Error(`Note ${name} is outside the range of ${kit.name}: ${noteName(range.lo)}-${noteName(range.hi)}`);
    return note;
  }
  const lower = name.toLowerCase();
  for (const [note, piece] of Object.entries(kit.notes)) if (piece.name.toLowerCase() === lower) return Number(note);
  const number = /^n?(\d{1,3})$/i.exec(name);
  if (number && Number(number[1]) <= 127) return Number(number[1]);
  const names = Object.values(kit.notes).map((p) => p.name);
  throw new Error(`Unknown instrument "${name}"; the kit ${kit.id} has: ${names.join(', ')} (or a MIDI note as n<number>)`);
}

/** Steps of a beat, whose note is `unit` (4 a quarter, 8 an eighth). */
const stepsPerBeat = (resolution: number, unit: 4 | 8 = 4) => resolution / unit;

/** Resolutions with a whole number of steps per beat. */
export const gridResolutions = (unit: 4 | 8 = 4) => GRID_RESOLUTIONS.filter((r) => Number.isInteger(stepsPerBeat(r, unit)));

function checkResolution(resolution: number, unit: 4 | 8 = 4): void {
  const allowed = gridResolutions(unit);
  if (!allowed.includes(resolution)) throw new Error(`resolution must be one of ${allowed.join(', ')}${unit === 8 ? ' in a x/8 meter' : ''}`);
}

const fits = (beat: number, resolution: number, unit: 4 | 8) => {
  const step = beat * stepsPerBeat(resolution, unit);
  return Math.abs(step - Math.round(step)) < 1e-6;
};

/** The first resolution of `AUTO_RESOLUTIONS` holding every note (16 when none does). */
export const autoResolution = (notes: readonly MidiNote[], unit: 4 | 8 = 4) =>
  AUTO_RESOLUTIONS[unit].find((r) => notes.every((n) => fits(n.beat, r, unit))) ?? 16;

const round = (value: number) => Math.round(value * 1000) / 1000;

/** Symbol of a velocity (the nearest of the grid). */
function symbol(vel: number, open: boolean): string {
  if (open) return vel >= 108 ? 'O' : 'o';
  return vel >= 108 ? 'X' : vel >= 80 ? 'x' : vel >= 52 ? '>' : 'g';
}

/** A note of a clip in the words of a musician: bar and beat from 1. */
export interface GridEvent {
  bar: number;
  beat: number;
  name: string;
  note: number;
  vel: number;
  len?: number;
  tie?: boolean;
}

export function toEvent(clip: MidiClip, kit: DrumKit, n: MidiNote): GridEvent {
  const bar = Math.floor(n.beat / clip.beatsPerBar + 1e-9);
  return {
    bar: bar + 1,
    beat: round(n.beat - bar * clip.beatsPerBar + 1),
    name: rowName(kit, n.note),
    note: n.note,
    vel: n.vel,
    ...(n.len ? { len: n.len } : {}),
    ...(n.tie ? { tie: true } : {}),
  };
}

/** Notes of the bars `[from, to)` (from 0). */
export const notesIn =(clip: MidiClip, from: number, to: number) =>
  clip.notes.filter((n) => n.beat >= from * clip.beatsPerBar - 1e-9 && n.beat < to * clip.beatsPerBar - 1e-9);

/** Presses of the pedal in the bars `[from, to)` (from 0), also the ones begun before. */
export const pedalIn = (clip: MidiClip, from: number, to: number) =>
  (clip.pedal ?? []).filter((s) => s.beat + s.len > from * clip.beatsPerBar + 1e-9 && s.beat < to * clip.beatsPerBar - 1e-9);

/** A press of the pedal of a clip, bar and beat from 1. */
export function toPedalEvent(clip: MidiClip, s: PedalSpan): { bar: number; beat: number; len: number } {
  const bar = Math.floor(s.beat / clip.beatsPerBar + 1e-9);
  return { bar: bar + 1, beat: round(s.beat - bar * clip.beatsPerBar + 1), len: round(s.len) };
}

/**
 * The bars `[from, to)` (from 0) of a clip as a grid: a header, the rows in blocks of `barsPerLine`
 * bars, then the notes that do not sit on the grid with their exact place. Without a resolution, the
 * first one of `AUTO_RESOLUTIONS` holding every note.
 */
export function formatPattern(clip: MidiClip, kit: DrumKit, from: number, to: number, resolution?: number, barsPerLine = 4): string {
  const notes = notesIn(clip, from, to);
  const unit = beatUnit(clip);
  resolution ??= autoResolution(notes, unit);
  checkResolution(resolution, unit);
  const perBeat = stepsPerBeat(resolution, unit);
  const perBar = clip.beatsPerBar * perBeat;
  const first = from * clip.beatsPerBar;

  // the open hi-hat goes on the row of the closed one when the kit has both
  const folds = !kit.pitched && !!kit.notes[HH] && !!kit.notes[HH_OPEN];
  const rowOf = (note: number) => (folds && note === HH_OPEN ? HH : note);
  const rows = new Map<number, string[]>();
  const extra: MidiNote[] = [];
  const total = (to - from) * perBar;
  for (const n of notes) {
    const step = (n.beat - first) * perBeat;
    const cell = Math.round(step);
    const row = rowOf(n.note);
    if (!rows.has(row)) rows.set(row, Array<string>(total).fill('.'));
    const cells = rows.get(row)!;
    if (Math.abs(step - cell) > 1e-6 || (cells[cell] !== '.' && cells[cell] !== HOLD)) {
      extra.push(n);
      continue;
    }
    // the same note struck again while held: the one before ends there
    for (let i = cell; i < total && cells[i] === HOLD; i++) cells[i] = '.';
    cells[cell] = symbol(n.vel, n.note === HH_OPEN && row === HH);
    if (kit.pitched && n.len) {
      // held: one = per step after the first, up to the next note of the row
      const steps = n.len * perBeat;
      if (Math.abs(steps - Math.round(steps)) > 1e-6) extra.push(n);
      for (let i = 1; i < Math.round(steps) && cell + i < total && cells[cell + i] === '.'; i++) cells[cell + i] = HOLD;
    }
  }
  // an empty clip shows the usual rows to fill (of a pitched instrument see `usualNotes`)
  if (!rows.size) for (const note of kit.pitched ? usualNotes(kit) : [36, 38, HH]) if (kit.pitched || kit.notes[note]) rows.set(note, Array<string>(total).fill('.'));

  // the pedal, under the notes: kept down from before the first bar it starts with =
  const pedalCells = Array<string>(total).fill('.');
  const pedalExtra: PedalSpan[] = [];
  const pedal = kit.polyphonic ? pedalIn(clip, from, to) : [];
  for (const s of pedal) {
    const start = (s.beat - first) * perBeat;
    const end = start + s.len * perBeat;
    const off = (step: number) => Math.abs(step - Math.round(step)) > 1e-6;
    if (off(start) || off(end)) pedalExtra.push(s);
    if (off(start) && start > 0) continue;
    for (let i = Math.max(0, Math.round(start)); i < Math.min(total, Math.round(end)); i++) pedalCells[i] = HOLD;
    if (start > -1e-6) pedalCells[Math.round(start)] = 'x';
  }

  // pitched: the highest note on top
  const sorted = [...rows.keys()].sort((a, b) => (kit.pitched ? b - a : rowOrder(a) - rowOrder(b)));
  const table = sorted.map((note) => ({ name: rowName(kit, note), cells: rows.get(note)! }));
  if (pedal.length) table.push({ name: PEDAL_ROW, cells: pedalCells });
  const width = Math.max(4, ...table.map((r) => r.name.length)) + 2;

  const details = [`${clip.bpm} BPM`, meterLabel(clip), to - from > 1 ? `bars ${from + 1}-${to}` : `bar ${to}`,`resolution ${resolution}`];
  if (clip.swing) details.push(`swing ${clip.swing}`);
  if (clip.humanize) details.push(`humanize ${clip.humanize}`);
  const lines = [`# clip ${clip.id} · ${details.join(' · ')}`];
  for (let block = from; block < to; block += barsPerLine) {
    const end = Math.min(to, block + barsPerLine);
    if (to - from > barsPerLine) lines.push(`# bars ${block + 1}-${end}`);
    for (const { name, cells } of table) {
      const bars: string[] = [];
      for (let bar = block; bar < end; bar++) {
        const beats: string[] = [];
        for (let beat = 0; beat < clip.beatsPerBar; beat++) {
          const at = (bar - from) * perBar + beat * perBeat;
          beats.push(cells.slice(at, at + perBeat).join(''));
        }
        bars.push(beats.join(' '));
      }
      lines.push(`${(name + ':').padEnd(width)}${bars.join(' | ')}`);
    }
  }
  if (extra.length || pedalExtra.length) {
    lines.push('# not on the grid (bar and beat from 1, exact):');
    for (const n of extra) {
      const e = toEvent(clip, kit, n);
      lines.push(`#   ${e.name} bar ${e.bar} beat ${e.beat} vel ${e.vel}${e.len ? ` len ${round(e.len)}` : ''}`);
    }
    for (const s of pedalExtra) {
      const e = toPedalEvent(clip, s);
      lines.push(`#   ${PEDAL_ROW} bar ${e.bar} beat ${e.beat} len ${e.len}`);
    }
  }
  const tied = notes.filter((n) => n.tie).map((n) => toEvent(clip, kit, n));
  // the grid has no symbol for it: a row written again loses the tie
  if (tied.length) lines.push(`# tied to the next clip (tie of the events): ${tied.map((e) => `${e.name} bar ${e.bar} beat ${e.beat}`).join(', ')}`);
  lines.push(`# ${gridLegend(kit)}`);
  return lines.join('\n');
}

/** Notes of some pieces over a span of beats, replaced by a pattern. */
export interface Cover {
  notes: number[];
  from: number;
  to: number;
}

/** A press of the pedal of a pattern; `joins`: it goes on from one ending right there, if any. */
export interface PatternPedal extends PedalSpan {
  joins?: boolean;
}

export interface Pattern {
  notes: MidiNote[];
  covers: Cover[];
  pedal: PatternPedal[];
  /** Spans where the pattern says what the pedal does. */
  pedalCovers: { from: number; to: number }[];
}

/**
 * Reads a grid into notes (beats from the start of the clip). Rows start at `firstBar` (from 0) or at
 * the bar of the last `bars N` line before them; lines without `name:` (headers, `#` comments) are
 * skipped. Each row covers its own bars: `.` there means no note of that piece (the hh row covers the
 * open hi-hat too).
 */
export function parsePattern(text: string, kit: DrumKit, beatsPerBar: number, resolution: number, firstBar = 0, unit: 4 | 8 = 4): Pattern {
  checkResolution(resolution, unit);
  const perBeat = stepsPerBeat(resolution, unit);
  const perBar = beatsPerBar * perBeat;
  const notes: MidiNote[] = [];
  const covers: Cover[] = [];
  const pedal: PatternPedal[] = [];
  const pedalCovers: Pattern['pedalCovers'] = [];
  let blockBar = firstBar;
  let seen = new Set<number>();
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    const block = /^#?\s*bars?\s+(\d+)/i.exec(line);
    if (block) {
      blockBar = Math.max(0, Number(block[1]) - 1);
      seen = new Set();
      continue;
    }
    const row = /^([A-Za-z][\w#-]*|\d+)\s*:\s*(.*)$/.exec(line);
    if (!line || line.startsWith('#')) continue;
    if (!row) {
      // a row the AI meant but mistyped must not be skipped silently
      if (line.includes(':')) throw new Error(`Unreadable line "${line}": rows are "name: steps", comments start with #`);
      continue;
    }
    const isPedal = !!kit.polyphonic && row[1].toLowerCase() === PEDAL_ROW;
    const note = isPedal ? -1 : rowNote(kit, row[1]);
    if (seen.has(note)) throw new Error(`Row ${row[1]} written twice for the same bars (start a new block with a "bars N" line)`);
    seen.add(note);
    const content = row[2].replace(/\s+/g, '').replace(/^\|+|\|+$/g, '');
    if (!content) continue;
    const segments = content.split('|');
    if (segments.length > 1) {
      segments.forEach((s, i) => {
        if (s.length !== perBar) throw new Error(`Row ${row[1]}, bar ${blockBar + i + 1}: ${s.length} steps, expected ${perBar} (${beatsPerBar} beats × ${perBeat})`);
      });
    }
    const cells = segments.join('');
    if (cells.length % perBar) throw new Error(`Row ${row[1]}: ${cells.length} steps, not a whole number of bars of ${perBar} steps`);
    const start = blockBar * beatsPerBar;
    if (isPedal) {
      let down: PatternPedal | null = null;
      [...cells].forEach((c, i) => {
        if (c === HOLD && (down || i === 0)) {
          // = on the first step: still down from the bar before
          if (!down) pedal.push((down = { beat: start, len: 0, joins: true }));
        } else if (c === '.' || c === '-') down = null;
        else if (c === HOLD) throw new Error(`Row ${row[1]}: "=" at step ${i + 1} keeps no pedal down (put x before it)`);
        else if (c in GRID_SYMBOLS) pedal.push((down = { beat: start + i / perBeat, len: 0 }));
        else throw new Error(`Row ${row[1]}: unknown symbol "${c}" (${gridLegend(kit)})`);
        if (down) down.len = Math.round((start + (i + 1) / perBeat - down.beat) * 1e6) / 1e6;
      });
      pedalCovers.push({ from: start, to: start + cells.length / perBeat });
      continue;
    }
    // pitched: the note a = holds
    let held: MidiNote | null = null;
    [...cells].forEach((c, i) => {
      if (kit.pitched && c === HOLD) {
        if (!held) throw new Error(`Row ${row[1]}: "=" at step ${i + 1} holds no note (put x before it)`);
        held.len = Math.round(((held.len ?? 0) + 1 / perBeat) * 1e6) / 1e6;
        return;
      }
      held = null;
      if (c === '.' || c === '-') return;
      const beat = start + i / perBeat;
      if (c in GRID_SYMBOLS) {
        const n: MidiNote = { beat, note, vel: GRID_SYMBOLS[c] };
        if (kit.pitched) {
          n.len = 1 / perBeat;
          held = n;
        }
        notes.push(n);
      } else if (c in OPEN && note === HH && !kit.pitched) notes.push({ beat, note: HH_OPEN, vel: OPEN[c] });
      else throw new Error(`Row ${row[1]}: unknown symbol "${c}" (${gridLegend(kit)})`);
    });
    // pitched: a row covers every note of those bars (a bass line or the chords of a piano are replaced as a whole)
    const covered = kit.pitched ? kitNotes(kit) : note === HH ? [HH, HH_OPEN] : [note];
    covers.push({ notes: covered, from: start, to: start + cells.length / perBeat });
  }
  if (!covers.length && !pedalCovers.length) throw new Error(`No rows in the pattern: write lines like ${kit.pitched ? `"${noteName(usualNotes(kit)[1])}: x=== .... x.x. ...."` : '"kick: x... x... x... x..."'}`);
  return { notes, covers, pedal, pedalCovers };
}

/** A pattern repeated `times` times one after the other (its length: from its first to its last bar). */
export function repeatPattern(pattern: Pattern, beatsPerBar: number, times: number): Pattern {
  if (times <= 1) return pattern;
  const all = [...pattern.covers, ...pattern.pedalCovers];
  const from = Math.min(...all.map((c) => c.from));
  const to = Math.max(...all.map((c) => c.to));
  const length = Math.ceil((to - from) / beatsPerBar - 1e-9) * beatsPerBar;
  const notes: MidiNote[] = [];
  const covers: Cover[] = [];
  const pedal: PatternPedal[] = [];
  const pedalCovers: Pattern['pedalCovers'] = [];
  for (let i = 0; i < times; i++) {
    notes.push(...pattern.notes.map((n) => ({ ...n, beat: n.beat + i * length })));
    covers.push(...pattern.covers.map((c) => ({ ...c, from: c.from + i * length, to: c.to + i * length })));
    pedal.push(...pattern.pedal.map((s) => ({ ...s, beat: s.beat + i * length })));
    pedalCovers.push(...pattern.pedalCovers.map((c) => ({ from: c.from + i * length, to: c.to + i * length })));
  }
  return { notes, covers, pedal, pedalCovers };
}

/**
 * Writes a pattern into a clip. `replace`: the notes of the pieces of each row go away in the bars the
 * row covers; `overwrite`: every note goes away in the bars the pattern covers; `merge`: nothing goes
 * away (a new note on the place of an old one wins). The pedal goes by itself in the same way: a pattern that
 * does not write it leaves the one there (`overwrite` lifts it). The clip grows to hold the pattern.
 */
export function applyPattern(clip: MidiClip, pattern: Pattern, mode: 'replace' | 'merge' | 'overwrite'): MidiClip {
  const end = Math.max(0, ...[...pattern.covers, ...pattern.pedalCovers].map((c) => c.to), ...pattern.notes.map((n) => n.beat + 1e-6));
  const bars = Math.min(MAX_MIDI_BARS, Math.max(clip.bars, Math.ceil(end / clip.beatsPerBar - 1e-9)));
  const inside = (beat: number, c: Cover) => beat >= c.from - 1e-9 && beat < c.to - 1e-9;
  const kept = clip.notes.filter((n) => {
    if (mode === 'merge') return true;
    if (mode === 'overwrite') return !pattern.covers.some((c) => inside(n.beat, c));
    return !pattern.covers.some((c) => c.notes.includes(n.note) && inside(n.beat, c));
  });
  let pedal: PedalSpan[] = clip.pedal ?? [];
  const lifted = mode === 'merge' ? [] : mode === 'replace' ? pattern.pedalCovers : [...pattern.covers, ...pattern.pedalCovers];
  for (const c of lifted) pedal = erasePedal(pedal, c.from, c.to);
  for (const s of pattern.pedal) pedal = pressPedal(pedal, s, s.joins);
  return withPedal({ ...clip, bars, notes: normalizeNotes([...kept, ...pattern.notes], bars * clip.beatsPerBar) }, pedal);
}
