import type { ChartClip } from './montage.model';

/** Keys as written on the sections and on the lead sheet: `Bb`, `F#m`. */

/** Letters in the order the sharps are added to a signature (the flats go the other way). */
export const FIFTHS = 'FCGDAEB';

const KEY = /^([A-Ga-g])\s*([#b♯♭]?)\s*(maj|M|min|m|-|−)?$/;

/** A key as the app writes it, from what was typed (`Bb`, `F♯m`, `d-`); null when it is not a key with a signature. */
export function normalizeKey(text: string): string | null {
  const match = KEY.exec(text.trim());
  if (!match) return null;
  const accidental = /[#♯]/.test(match[2]) ? '#' : match[2] ? 'b' : '';
  const key = `${match[1].toUpperCase()}${accidental}${/^(min|m|-|−)$/.test(match[3] ?? '') ? 'm' : ''}`;
  return Math.abs(fifthsOf(key)) <= 7 ? key : null;
}

const fifthsOf = (key: string) => FIFTHS.indexOf(key[0]) - 1 + (key[1] === '#' ? 7 : key[1] === 'b' ? -7 : 0) - (isMinorKey(key) ? 3 : 0);

export const isMinorKey = (key: string) => key.endsWith('m');

/** Sharps (positive) or flats (negative) in the signature of a key; none for a text that is not one. */
export function keyFifths(key: string): number {
  const valid = normalizeKey(key);
  return valid ? fifthsOf(valid) : 0;
}

/** The key with a signature. */
export function keyOf(fifths: number, minor: boolean): string {
  const place = fifths + 1 + (minor ? 3 : 0);
  const accidental = Math.floor(place / 7);
  return FIFTHS[((place % 7) + 7) % 7] + (accidental > 0 ? '#' : accidental < 0 ? 'b' : '') + (minor ? 'm' : '');
}

const PITCHES: Record<string, number> = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };
/** Pitch class of a letter with its accidentals. */
export const pitchOf = (name: string) =>
  (PITCHES[name[0]] + [...name.slice(1)].reduce((sum, c) => sum + (/[#♯]/.test(c) ? 1 : /[b♭]/.test(c) ? -1 : 0), 0) + 12) % 12;

type Quality = 'major' | 'minor' | 'dominant' | 'diminished';

/** What a chord symbol says about the key: its root and its kind. */
function readChord(symbol: string): { root: number; quality: Quality } | null {
  const match = /^([A-G][#b♯♭]?)([^/]*)/.exec(symbol);
  if (!match) return null;
  const rest = match[2];
  const quality: Quality = /^(dim|°|º|o|ø)/.test(rest) || (/^(m(?!a)|mi|min|-|−)/.test(rest) && /[b♭-]5/.test(rest))
    ? 'diminished'
    : /^(maj|ma|M|Δ|△)/.test(rest)
      ? 'major'
      : /^(m|mi|min|-|−)/.test(rest)
        ? 'minor'
        : /^\(?(7|9|1[13])/.test(rest)
          ? 'dominant'
          : 'major';
  return { root: pitchOf(match[1]), quality };
}

/** Chords of the degrees (semitones from the tonic) of the two modes. */
const MAJOR: Record<number, Quality[]> = { 0: ['major'], 2: ['minor'], 4: ['minor'], 5: ['major'], 7: ['dominant', 'major'], 9: ['minor'], 11: ['diminished'] };
const MINOR: Record<number, Quality[]> = {
  0: ['minor'],
  2: ['diminished'],
  3: ['major'],
  5: ['minor'],
  7: ['dominant', 'minor', 'major'],
  8: ['major'],
  10: ['dominant', 'major'],
};

/**
 * The key that explains most of the chords of some sections (by their length), with a preference for the one whose
 * tonic is heard most, also arrived at from its dominant, and ends the piece; null without chords.
 */
export function guessKey(sections: readonly ChartClip[]): string | null {
  const chords = sections.flatMap((s) =>
    s.chords.flatMap((c, i) => {
      const chord = readChord(c.symbol);
      const end = Math.min(s.chords[i + 1]?.beat ?? Infinity, (Math.floor(c.beat / s.beatsPerBar) + 1) * s.beatsPerBar);
      return chord ? [{ ...chord, length: (end - c.beat) / s.beatsPerBar }] : [];
    }),
  );
  if (!chords.length) return null;
  const total = chords.reduce((sum, c) => sum + c.length, 0);
  let best: { key: string; score: number } | null = null;
  for (const minor of [false, true]) {
    for (let tonic = 0; tonic < 12; tonic++) {
      const degrees = minor ? MINOR : MAJOR;
      let score = 0;
      chords.forEach((c, i) => {
        const degree = (c.root - tonic + 12) % 12;
        const kinds = degrees[degree];
        if (kinds) score += c.length * (kinds.includes(c.quality) ? 1 : 0.25);
        if (degree !== 0 || !kinds.includes(c.quality)) return;
        score += c.length / 2;
        const before = chords[i - 1];
        if (before?.quality === 'dominant' && (before.root - tonic + 12) % 12 === 7) score += 0.5;
        if (i === chords.length - 1) score += total / 20;
      });
      // the signature with fewer accidentals, flats when even
      const fifths = [-6, -5, -4, -3, -2, -1, 0, 1, 2, 3, 4, 5].find((f) => pitchOf(keyOf(f, minor).replace('m', '')) === tonic)!;
      if (!best || score > best.score + 1e-9) best = { key: keyOf(fifths, minor), score };
    }
  }
  return best!.key;
}
