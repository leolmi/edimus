import { isKnownChord } from '../montage/chart-text';
import { isMinorKey, keyFifths, keyOf, pitchOf } from '../montage/keys';
import type { LeadSheetPart } from '../montage/montage.model';
import type { Score, ScoreBar, ScoreEvent } from './leadsheet';
import { FLAT_NAMES, LETTERS, SHARP_NAMES, type Spelled, spellNotes } from './spelling';

/** The parts of a lead sheet: how the same music is written for each. */

/** Writing of a part: semitones and letters above concert pitch (the same interval), sharps added to the key, clef. */
const PARTS: Record<LeadSheetPart, { semitones: number; letters: number; fifths: number; clef: 'treble' | 'bass' | 'perc' }> = {
  C: { semitones: 0, letters: 0, fifths: 0, clef: 'treble' },
  Bb: { semitones: 2, letters: 1, fifths: 2, clef: 'treble' },
  Eb: { semitones: 9, letters: 5, fifths: 3, clef: 'treble' },
  bass: { semitones: 0, letters: 0, fifths: 0, clef: 'bass' },
  // as played, on two staves
  piano: { semitones: 0, letters: 0, fifths: 0, clef: 'treble' },
  drums: { semitones: 0, letters: 0, fifths: 0, clef: 'perc' },
  slashes: { semitones: 0, letters: 0, fifths: 0, clef: 'perc' },
};

/** Clefs of the staves of a part; the hands and the feet of the drums count as two. */
export const clefsOf = (part: LeadSheetPart) => (part === 'piano' ? ['treble', 'bass'] : part === 'drums' ? ['perc', 'perc'] : [PARTS[part].clef]);

/** Lowest and highest line of a staff, in steps of the scale from C0. */
const STAVES = { treble: [30, 38], bass: [18, 26], perc: [30, 38] } as const;

/** Ledger lines a note needs. */
function ledgerLines({ letter, octave }: Spelled, clef: keyof typeof STAVES): number {
  const step = octave * 7 + LETTERS.indexOf(letter);
  const [low, high] = STAVES[clef];
  return Math.max(0, Math.floor((low - step) / 2), Math.floor((step - high) / 2));
}

/** A root moved by an interval, given in letters and semitones; the odd spellings (E#, Cb, F##) are made simple. */
function transposeRoot(root: string, letters: number, semitones: number): string {
  const pitch = (pitchOf(root) + semitones) % 12;
  const letter = LETTERS[(LETTERS.indexOf(root[0]) + letters) % 7];
  const accidental = ((pitch - pitchOf(letter) + 18) % 12) - 6;
  const name = letter + (accidental > 0 ? '#' : 'b').repeat(Math.abs(accidental));
  return Math.abs(accidental) > 1 || /^(E#|B#|Cb|Fb)$/.test(name) ? (accidental > 0 ? SHARP_NAMES : FLAT_NAMES)[pitch] : name;
}

/** A chord symbol moved by an interval, its bass too; the ones not known stay as they are. */
export function transposeChord(symbol: string, letters: number, semitones: number): string {
  if (!semitones || !isKnownChord(symbol)) return symbol;
  return symbol.replace(/^[A-G][#b♯♭]?|\/[A-G][#b♯♭]?$/g, (match) =>
    match[0] === '/' ? `/${transposeRoot(match.slice(1), letters, semitones)}` : transposeRoot(match, letters, semitones),
  );
}

/** A lead sheet in concert pitch written for a part: key, chords and notes with their names, the melody all in the octave with fewer ledger lines (a piano where it is played). */
export function scoreFor(score: Score, part: LeadSheetPart): Score {
  const { semitones, letters, fifths, clef } = PARTS[part];
  const sections = score.sections.map((section) => {
    let signature = keyFifths(section.key) + fifths;
    // past six sharps the flats are fewer: the same key by its other name, and the chords with it
    const other = fifths > 0 && signature > 6;
    if (other) signature -= 12;
    // no signature on the staff of the drums
    const key = clef === 'perc' ? 'C' : fifths ? keyOf(signature, isMinorKey(section.key)) : section.key;
    const chord = (symbol: string) => transposeChord(symbol, letters + (other ? 1 : 0), semitones);
    return { ...section, key, bars: section.bars.map((bar) => ({ ...bar, chords: bar.chords.map((c) => ({ ...c, symbol: chord(c.symbol) })) })) };
  });
  // the hits have their places (see drums.ts)
  if (clef === 'perc') return { ...score, part, sections };
  const inBar = (change: (event: ScoreEvent) => ScoreEvent) => (bar: ScoreBar): ScoreBar => ({ ...bar, staves: bar.staves.map((voices) => voices.map((events) => events.map(change))) });
  const move = inBar((event) => ({ ...event, notes: event.notes.map((n) => n + semitones) }));
  const moved = {
    ...(score.pickup ? { pickup: move(score.pickup) } : {}),
    sections: sections.map((s) => ({ ...s, bars: s.bars.map(move) })),
  };
  // the names do not depend on the octave
  const names = spellNotes(moved);
  const lines = (octaves: number) => [...names.values()].flat().reduce((sum, name) => sum + ledgerLines({ ...name, octave: name.octave + octaves }, clef), 0);
  const octaves = part === 'piano' ? 0 : [0, -1, 1, -2, 2, -3, 3].reduce((best, o) => (lines(o) < lines(best) ? o : best));
  const spell = inBar((event) => {
    const spelled = names.get(event)?.map((name) => ({ ...name, octave: name.octave + octaves }));
    return spelled ? { ...event, notes: event.notes.map((n) => n + 12 * octaves), spelled } : event;
  });
  return {
    ...score,
    part,
    ...(moved.pickup ? { pickup: spell(moved.pickup) } : {}),
    sections: moved.sections.map((s) => ({ ...s, bars: s.bars.map(spell) })),
  };
}
