import { isKnownChord } from '../montage/chart-text';
import { FIFTHS, keyFifths, pitchOf } from '../montage/keys';
import { QUARTER, Score, ScoreBar, ScoreEvent, beatTicks, pickupTicks } from './leadsheet';

/** How the notes are written: which letter and accidental a pitch gets, from the chord, the key and the next note. */

export const LETTERS = 'CDEFGAB';
export const FLAT_NAMES = ['C', 'Db', 'D', 'Eb', 'E', 'F', 'Gb', 'G', 'Ab', 'A', 'Bb', 'B'];
export const SHARP_NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];

/** A written note: letter, accidental (1 sharp, -1 flat) and octave (4 holds the middle C). */
export interface Spelled {
  letter: string;
  accidental: number;
  octave: number;
}

type Name = Omit<Spelled, 'octave'>;

const pitchClass = (note: number) => ((note % 12) + 12) % 12;

/** Accidental of a letter in a signature: 1 sharp, -1 flat. */
export function signatureOf(letter: string, fifths: number): number {
  const place = FIFTHS.indexOf(letter);
  if (fifths > 0) return place < fifths ? 1 : 0;
  return 6 - place < -fifths ? -1 : 0;
}

/** Name of a pitch in the signature; none when it does not belong to it. */
function inSignature(pitch: number, fifths: number): Name | null {
  const letter = [...LETTERS].find((l) => pitchClass(pitchOf(l) + signatureOf(l, fifths)) === pitch);
  return letter ? { letter, accidental: signatureOf(letter, fifths) } : null;
}

/** A pitch written on a letter; none when it takes a double accidental. */
function onLetter(pitch: number, letterIndex: number): Name | null {
  const letter = LETTERS[((letterIndex % 7) + 7) % 7];
  const accidental = ((pitch - pitchOf(letter) + 18) % 12) - 6;
  return Math.abs(accidental) <= 1 ? { letter, accidental } : null;
}

/** Names a player does not expect: E#, B#, Cb, Fb. */
const isOdd = ({ letter, accidental }: Name) => (accidental > 0 && /[EB]/.test(letter)) || (accidental < 0 && /[CF]/.test(letter));

/** A chord as letters above its root, by semitones: its own notes, and how the others are most often heard on it. */
interface ChordNames {
  root: string;
  tones: Map<number, number>;
  diminished: boolean;
  others: readonly number[];
}

function chordNames(symbol: string): ChordNames | null {
  const match = isKnownChord(symbol) && /^([A-G][#b♯♭]?)([^/]*)/.exec(symbol);
  if (!match) return null;
  const rest = match[2].replace(/♯/g, '#').replace(/♭/g, 'b').replace(/−/g, '-');
  const diminished = /^(dim|°|º|o)/.test(rest);
  const minor = /^(m(?!a)|mi|-)/.test(rest);
  const flatFifth = diminished || /ø|[b-]5/.test(rest);
  const lowThird = diminished || minor || /^ø/.test(rest);
  const tones = new Map([[0, 0]]);
  if (/sus/.test(rest)) tones.set(/sus2/.test(rest) ? 2 : 5, /sus2/.test(rest) ? 1 : 3);
  else tones.set(lowThird ? 3 : 4, 2);
  tones.set(flatFifth ? 6 : /^(aug|\+)|[#+]5/.test(rest) ? 8 : 7, 4);
  if (diminished) tones.set(9, 6);
  else if (/maj|ma|M|Δ|△/.test(rest)) tones.set(11, 6);
  else if (/7|9|11|13/.test(rest)) tones.set(10, 6);
  else if (/6/.test(rest)) tones.set(9, 5);
  // the sharp ninth is written as a minor third, as it is read
  for (const [name, semitones, letters] of [['b9', 1, 1], ['#9', 3, 2], ['#11', 6, 3], ['#4', 6, 3], ['b13', 8, 5], ['b6', 8, 5]] as const) {
    if (rest.includes(name) && !tones.has(semitones)) tones.set(semitones, letters);
  }
  return { root: match[1].replace('♯', '#').replace('♭', 'b'), tones, diminished, others: [0, 1, 1, 2, 2, 3, lowThird ? 4 : 3, 4, 5, 5, 6, 6] };
}

/**
 * Name of a pitch: the one of its chord, else of the signature, else on the letter beside the next note when it goes
 * there by a semitone, else as it is heard on the chord; without a chord flat in C and the flat keys, sharp in the others.
 */
function nameOf(note: number, fifths: number, chord: ChordNames | null, next: { note: number; name: Name } | undefined): Name {
  const pitch = pitchClass(note);
  const own = inSignature(pitch, fifths);
  const degree = chord ? pitchClass(pitch - pitchOf(chord.root)) : 0;
  const above = (letters: number) => onLetter(pitch, LETTERS.indexOf(chord!.root[0]) + letters);
  const tone = chord?.tones.get(degree);
  const inChord = tone === undefined ? null : above(tone);
  // on a diminished chord nobody expects a Cb
  if (inChord && !(isOdd(inChord) && (own || chord!.diminished))) return inChord;
  if (own) return own;
  if (next && next.note === note) return next.name;
  if (next && Math.abs(next.note - note) === 1) {
    const beside = onLetter(pitch, LETTERS.indexOf(next.name.letter) + (note - next.note));
    if (beside && !isOdd(beside)) return beside;
  }
  const heard = chord && above(chord.others[degree]);
  if (heard && !isOdd(heard)) return heard;
  const name = (fifths > 0 ? SHARP_NAMES : FLAT_NAMES)[pitch];
  return { letter: name[0], accidental: name[1] === '#' ? 1 : name[1] === 'b' ? -1 : 0 };
}

/** Cb and B# are written in the octave of their letter. */
const withOctave = (note: number, name: Name): Spelled => ({ ...name, octave: Math.floor((note - name.accidental) / 12) - 1 });

/** A note or a chord as heard: its ties make one of more events. */
interface Sounding {
  notes: readonly number[];
  fifths: number;
  from: number;
  to: number;
  events: ScoreEvent[];
}

/** The names of the notes of a lead sheet, by event: each voice on its own. */
export function spellNotes(score: Pick<Score, 'pickup' | 'sections'>): Map<ScoreEvent, Spelled[]> {
  const names = new Map<ScoreEvent, Spelled[]>();
  for (const [staff, voices] of [2, 2].entries()) for (let voice = 0; voice < voices; voice++) spellVoice(score, staff, voice, names);
  return names;
}

function spellVoice(score: Pick<Score, 'pickup' | 'sections'>, staff: number, voice: number, names: Map<ScoreEvent, Spelled[]>): void {
  const notes: Sounding[] = [];
  const chords: { at: number; chord: ChordNames | null }[] = [];
  let at = 0;
  const add = (bar: ScoreBar, fifths: number, length: number) => {
    for (const c of bar.chords) chords.push({ at: at + c.tick, chord: chordNames(c.symbol) });
    for (const e of bar.staves[staff]?.[voice] ?? []) {
      if (!e.notes.length) continue;
      const last = notes.at(-1);
      const to = at + e.tick + e.len;
      if (e.tied && last && `${last.notes}` === `${e.notes}`) {
        last.to = to;
        last.events.push(e);
      } else notes.push({ notes: e.notes, fifths, from: at + e.tick, to, events: [e] });
    }
    at += length;
  };
  const [first] = score.sections;
  if (score.pickup) add(score.pickup, keyFifths(first.key), pickupTicks(score.pickup));
  for (const s of score.sections) for (const bar of s.bars) add(bar, keyFifths(s.key), s.meter.beatsPerBar * beatTicks(s.meter));

  let after: { note: number; name: Name }[] = [];
  for (const n of notes.reverse()) {
    // a note a little ahead of a chord, held into it, belongs to it
    const chord = chords.filter((c) => c.at <= n.from || (c.at <= n.from + QUARTER / 2 && c.at < n.to)).at(-1)?.chord ?? null;
    // in a chord every note goes to the nearest of the next one
    const own = n.notes.map((note) => {
      const next = after.reduce<(typeof after)[number] | undefined>((best, o) => (best && Math.abs(best.note - note) <= Math.abs(o.note - note) ? best : o), undefined);
      return { note, name: nameOf(note, n.fifths, chord, next) };
    });
    for (const e of n.events) names.set(e, own.map(({ note, name }) => withOctave(note, name)));
    after = own;
  }
}
