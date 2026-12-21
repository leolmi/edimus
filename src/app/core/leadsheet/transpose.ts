import { isKnownChord } from '../montage/chart-text';
import { FIFTHS, isMinorKey, keyFifths, keyOf, pitchOf } from '../montage/keys';
import type { LeadSheetPart } from '../montage/montage.model';
import type { Score } from './leadsheet';

/** The parts of a lead sheet: how the same music is written for each, and how notes are spelled in a key. */

const LETTERS = 'CDEFGAB';
const FLAT_NAMES = ['C', 'Db', 'D', 'Eb', 'E', 'F', 'Gb', 'G', 'Ab', 'A', 'Bb', 'B'];
const SHARP_NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];

/** Accidental of a letter in a signature: 1 sharp, -1 flat. */
export function signatureOf(letter: string, fifths: number): number {
  const place = FIFTHS.indexOf(letter);
  if (fifths > 0) return place < fifths ? 1 : 0;
  return 6 - place < -fifths ? -1 : 0;
}

/** A written note: letter, accidental (1 sharp, -1 flat) and octave (4 holds the middle C). */
export interface Spelled {
  letter: string;
  accidental: number;
  octave: number;
}

/** Spells a MIDI note: as in the signature when it belongs to it, else flat in C and the flat keys, sharp in the others. */
export function spell(note: number, fifths: number): Spelled {
  const pitch = ((note % 12) + 12) % 12;
  let letter = [...LETTERS].find((l) => (pitchOf(l) + signatureOf(l, fifths) + 12) % 12 === pitch);
  let accidental = letter ? signatureOf(letter, fifths) : 0;
  if (!letter) {
    const name = (fifths > 0 ? SHARP_NAMES : FLAT_NAMES)[pitch];
    letter = name[0];
    accidental = name[1] === '#' ? 1 : name[1] === 'b' ? -1 : 0;
  }
  // Cb and B# are written in the octave of their letter
  return { letter, accidental, octave: Math.floor((note - accidental) / 12) - 1 };
}

/** Writing of a part: semitones and letters above concert pitch (the same interval), sharps added to the key, clef. */
const PARTS: Record<LeadSheetPart, { semitones: number; letters: number; fifths: number; clef: 'treble' | 'bass' }> = {
  C: { semitones: 0, letters: 0, fifths: 0, clef: 'treble' },
  Bb: { semitones: 2, letters: 1, fifths: 2, clef: 'treble' },
  Eb: { semitones: 9, letters: 5, fifths: 3, clef: 'treble' },
  bass: { semitones: 0, letters: 0, fifths: 0, clef: 'bass' },
};

export const clefOf = (part: LeadSheetPart) => PARTS[part].clef;

/** Lowest and highest line of a staff, in steps of the scale from C0. */
const STAVES = { treble: [30, 38], bass: [18, 26] } as const;

/** Ledger lines a note needs. */
function ledgerLines({ letter, octave }: Spelled, clef: 'treble' | 'bass'): number {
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

/** A lead sheet in concert pitch written for a part: key, chords and notes, the melody all in the octave with fewer ledger lines. */
export function scoreFor(score: Score, part: LeadSheetPart): Score {
  const { semitones, letters, fifths, clef } = PARTS[part];
  const sections = score.sections.map((section) => {
    let signature = keyFifths(section.key) + fifths;
    // past six sharps the flats are fewer: the same key by its other name, and the chords with it
    const other = fifths > 0 && signature > 6;
    if (other) signature -= 12;
    const key = fifths ? keyOf(signature, isMinorKey(section.key)) : section.key;
    const chord = (symbol: string) => transposeChord(symbol, letters + (other ? 1 : 0), semitones);
    return { ...section, key, bars: section.bars.map((bar) => ({ ...bar, chords: bar.chords.map((c) => ({ ...c, symbol: chord(c.symbol) })) })) };
  });
  const notes = [
    ...(score.pickup?.events ?? []).map((e) => ({ note: e.note, key: sections[0].key })),
    ...sections.flatMap((s) => s.bars.flatMap((b) => b.events.map((e) => ({ note: e.note, key: s.key })))),
  ];
  const lines = (octaves: number) =>
    notes.reduce((sum, n) => (n.note === null ? sum : sum + ledgerLines(spell(n.note + semitones + 12 * octaves, keyFifths(n.key)), clef)), 0);
  const octaves = [0, -1, 1, -2, 2, -3, 3].reduce((best, o) => (lines(o) < lines(best) ? o : best));
  const move = <T extends { note: number | null }>(event: T): T => (event.note === null ? event : { ...event, note: event.note + semitones + 12 * octaves });
  return {
    ...score,
    part,
    ...(score.pickup ? { pickup: { ...score.pickup, events: score.pickup.events.map(move) } } : {}),
    sections: sections.map((s) => ({ ...s, bars: s.bars.map((b) => ({ ...b, events: b.events.map(move) })) })),
  };
}
