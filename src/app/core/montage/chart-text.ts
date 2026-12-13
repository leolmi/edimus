import { MAX_SYMBOL } from './chart';
import { MAX_MIDI_BARS } from './midi';
import type { ChartChord, ChartClip, ChartNote } from './montage.model';

/**
 * Chords of a section as text: bars separated by `|` (a line end is a bar line too); `%` repeats the bar before;
 * the chords of a bar share it evenly, or `/` holds the one before for a beat (then every chord and `/` is a
 * beat); `"text"` is a remark on the bar; `N.C.` no chord; a bar left empty has nothing written.
 */

/**
 * What is wrong in a text: chords that do not share the beats evenly (`beats`), `%` in the first bar or a leading
 * `/` with no chord before (`nothingBefore`), `%` together with chords (`percent`), a remark without its closing
 * quote (`quote`), a symbol too long (`symbol`), more bars than a section can have (`bars`).
 */
export type ChartIssueKind = 'beats' | 'nothingBefore' | 'percent' | 'quote' | 'symbol' | 'bars';

/** An issue, with its bar (from 1) and the piece of text it is about. */
export interface ChartIssue {
  kind: ChartIssueKind;
  bar: number;
  text: string;
}

export interface ChartText {
  bars: number;
  chords: ChartChord[];
  notes: ChartNote[];
  /** With some, the rest is not to be used. */
  issues: ChartIssue[];
}

export const NO_CHORD = 'N.C.';

/**
 * A chord symbol as musicians write them: root, quality, extensions and alterations, bass. Anything else is
 * accepted too, only pointed out.
 */
const CHORD =
  /^[A-G][#b♯♭]?(?:maj|ma|min|mi|dim|aug|sus|add|alt|omit|no|m|M|Δ|△|°|º|ø|o(?!o)|\+|-|−|[#b♯♭]|1[0135]|[2-79]|\/9|[(),])*(?:\/[A-G][#b♯♭]?)?$/;

export const isKnownChord = (symbol: string) => symbol === NO_CHORD || CHORD.test(symbol);

/** Bars of a text, each with its words and its remark: quotes may hold any character but a line end. */
function splitBars(text: string): { words: string; note: string; open: boolean }[] {
  const bars: { words: string; note: string; open: boolean }[] = [];
  for (const line of text.replace(/[“”«»]/g, '"').split(/\r?\n/)) {
    if (!line.trim()) continue;
    const row: typeof bars = [];
    let bar = { words: '', note: '', open: false };
    const close = () => {
      row.push(bar);
      bar = { words: '', note: '', open: false };
    };
    for (let i = 0; i < line.length; i++) {
      const char = line[i];
      if (char === '"') {
        const end = line.indexOf('"', i + 1);
        if (end < 0) bar.open = true;
        const note = line.slice(i + 1, end < 0 ? undefined : end).trim();
        if (note) bar.note = bar.note ? `${bar.note} · ${note}` : note;
        bar.words += ' ';
        i = end < 0 ? line.length : end;
      } else if (char === '|') {
        // a double bar line is one
        while (line[i + 1] === '|') i++;
        close();
      } else bar.words += char;
    }
    close();
    // the bar lines around the row hold no bar
    const blank = (b?: (typeof row)[number]) => !!b && !b.words.trim() && !b.note && !b.open;
    if (row.length > 1 && blank(row[0])) row.shift();
    if (row.length > 1 && blank(row.at(-1)) && /\|\s*$/.test(line)) row.pop();
    bars.push(...row);
  }
  return bars;
}

/** Reads the text of a section in a meter of `perBar` beats. */
export function parseChart(text: string, perBar: number): ChartText {
  const result: ChartText = { bars: 0, chords: [], notes: [], issues: [] };
  /** Chords of the bar before, with their beat in the bar. */
  let before: ChartChord[] = [];
  splitBars(text).forEach(({ words, note, open }, index) => {
    const tokens = words.trim().split(/\s+/).filter(Boolean);
    const issue = (kind: ChartIssue['kind'], what = tokens.join(' ')) => result.issues.push({ kind, bar: index + 1, text: what });
    let chords: ChartChord[] = [];
    if (tokens.includes('%')) {
      if (tokens.length > 1) issue('percent');
      else if (index === 0) issue('nothingBefore');
      chords = before;
    } else if (tokens.includes('/')) {
      // beat by beat
      if (tokens.length !== perBar) issue('beats');
      tokens.forEach((token, beat) => {
        if (token !== '/') chords.push({ beat, symbol: token });
        else if (beat === 0) {
          const held = before.at(-1);
          if (held) chords.push({ beat, symbol: held.symbol });
          else issue('nothingBefore');
        }
      });
    } else if (tokens.length) {
      if (perBar % tokens.length) issue('beats');
      chords = tokens.map((symbol, i) => ({ beat: (i * perBar) / tokens.length, symbol }));
    }
    chords = chords.map((c) => (/^n\.?c\.?$/i.test(c.symbol) ? { ...c, symbol: NO_CHORD } : c));
    for (const c of chords) if (c.symbol.length > MAX_SYMBOL) issue('symbol', c.symbol);
    if (open) issue('quote', note);
    result.chords.push(...chords.map((c) => ({ ...c, beat: c.beat + index * perBar })));
    if (note) result.notes.push({ bar: index, text: note });
    before = chords;
    result.bars++;
  });
  if (result.bars > MAX_MIDI_BARS) result.issues.push({ kind: 'bars', bar: MAX_MIDI_BARS, text: '' });
  return result;
}

/** A bar as written, with the chords of the one before to repeat it with `%`. */
function formatBar(chords: readonly ChartChord[], before: readonly ChartChord[], perBar: number): string {
  if (!chords.length) return '';
  if (chords.length === before.length && chords.every((c, i) => c.beat === before[i].beat && c.symbol === before[i].symbol)) return '%';
  const step = perBar / chords.length;
  if (chords.every((c, i) => c.beat === i * step)) return chords.map((c) => c.symbol).join(' ');
  return Array.from({ length: perBar }, (_, beat) => chords.find((c) => c.beat === beat)?.symbol ?? '/').join(' ');
}

/** The text of a section (see above), `perLine` bars on each line. */
export function formatChart(clip: ChartClip, perLine = 4): string {
  const perBar = clip.beatsPerBar;
  const inBar = Array.from({ length: clip.bars }, () => [] as ChartChord[]);
  for (const c of clip.chords) inBar[Math.floor(c.beat / perBar)]?.push({ ...c, beat: c.beat % perBar });
  const bars = inBar.map((chords, i) => {
    const note = clip.notes?.find((n) => n.bar === i)?.text.replace(/"/g, "'");
    return [formatBar(chords, inBar[i - 1] ?? [], perBar), note ? `"${note}"` : ''].filter(Boolean).join(' ');
  });
  const lines: string[] = [];
  for (let i = 0; i < bars.length; i += perLine) {
    const row = bars.slice(i, i + perLine);
    const line = row.join(' | ');
    // an empty bar at an end shows only between bar lines
    lines.push(row[0] && row.at(-1) ? line : `| ${line} |`);
  }
  return lines.join('\n');
}

/** A section with the chords, the remarks and the bars of a text without issues. */
export function withChartText(clip: ChartClip, text: ChartText): ChartClip {
  const { notes: _, ...rest } = clip;
  return { ...rest, bars: Math.max(1, text.bars), chords: text.chords, ...(text.notes.length ? { notes: text.notes } : {}) };
}
