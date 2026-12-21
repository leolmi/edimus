/**
 * The part of the drums (see docs/leadsheet.md): where each piece goes on the staff, with which note head, and which
 * hits stand out. Pure functions on General MIDI notes.
 */

/** Note heads other than the plain one, by the accidental that tells them apart in the ABC text: a drum has no accidentals (see `%%percmap` in abc.ts). */
export const DRUM_HEADS = { '^': 'x', _: 'harmonic', '=': 'triangle' } as const;

interface DrumPlace {
  /** ABC pitch, as on a treble staff, after the accidental of its head. */
  at: string;
  /** Played by a foot: in the lower voice. */
  foot?: boolean;
  /** Name of the piece (`drum.*` in the translations), written the first time: its place is not one every drummer knows. */
  name?: string;
}

const PLACES: Record<number, DrumPlace> = {
  35: { at: 'F', foot: true },
  36: { at: 'F', foot: true },
  44: { at: '^D', foot: true },
  37: { at: '^c' },
  38: { at: 'c' },
  40: { at: 'c' },
  41: { at: 'A' },
  43: { at: 'A' },
  45: { at: 'd' },
  47: { at: 'd' },
  48: { at: 'e' },
  50: { at: 'e' },
  42: { at: '^g' },
  46: { at: '^g' },
  51: { at: '^f' },
  59: { at: '^f' },
  53: { at: '_f' },
  49: { at: '^a' },
  52: { at: "^c'", name: 'china' },
  55: { at: '^b', name: 'splash' },
  57: { at: '^b', name: 'sizzle' },
  // percussion: triangles, and diamonds for the skins played with the hands
  54: { at: '=d', name: 'tambourine' },
  56: { at: '=e', name: 'cowbell' },
  60: { at: '_e', name: 'bongohi' },
  61: { at: '_d', name: 'bongolo' },
  62: { at: '_c', name: 'congamute' },
  63: { at: '_B', name: 'conga' },
  64: { at: '_A', name: 'tumba' },
  69: { at: '=f', name: 'cabasa' },
  70: { at: '=g', name: 'shaker' },
  82: { at: '=g', name: 'shaker' },
  75: { at: '=c', name: 'claves' },
  80: { at: '=a', name: 'trianglemute' },
  81: { at: '=b', name: 'triangle' },
};

const OPEN_HIHAT = 46;
/** Hits up to this velocity on the snare and on the toms are ghost notes. */
const GHOST = 50;
const GHOSTED = new Set([37, 38, 40, 41, 43, 45, 47, 48, 50]);
/** An accent is at least this loud, and stands out this much from the usual hit of its piece. */
const ACCENT = 105;
const ACCENT_STEP = 15;

/** Where a piece is written; one not known has a place of its own, with the number of its note. */
export const drumPlace = (note: number): DrumPlace => PLACES[note] ?? { at: '=A', name: `n${note}` };

export const isFoot = (note: number) => !!drumPlace(note).foot;
export const isOpen = (notes: readonly number[]) => notes.includes(OPEN_HIHAT);

/** Steps of the scale of a place from the middle C. */
export function placeStep(at: string): number {
  const letter = at.replace(/[^A-Ga-g]/g, '');
  return 'CDEFGAB'.indexOf(letter.toUpperCase()) + (letter === letter.toLowerCase() ? 7 : 0) + (at.endsWith("'") ? 7 : 0);
}

/** Tells the accents and the ghost notes of a track: a piece always hit hard has no accents, nor have the feet. */
export function drumMarks(hits: readonly { note: number; vel: number }[]): (hit: { note: number; vel: number }) => 'accent' | 'ghost' | undefined {
  const isGhost = ({ note, vel }: { note: number; vel: number }) => vel <= GHOST && GHOSTED.has(note);
  const byNote = new Map<number, number[]>();
  for (const hit of hits) if (!isGhost(hit)) byNote.set(hit.note, [...(byNote.get(hit.note) ?? []), hit.vel]);
  const usual = new Map([...byNote].map(([note, vels]) => [note, vels.sort((a, b) => a - b)[Math.floor((vels.length - 1) / 2)]]));
  return (hit) => {
    if (isGhost(hit)) return 'ghost';
    // over the staff they would be read as accents of the hands
    if (isFoot(hit.note)) return undefined;
    return hit.vel >= ACCENT && hit.vel >= (usual.get(hit.note) ?? 0) + ACCENT_STEP ? 'accent' : undefined;
  };
}
