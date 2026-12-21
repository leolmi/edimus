/** Drawing of a lead sheet from its ABC text, on the page and for the PDF: abcjs and the font of the texts, loaded only when needed. */

/** Name the font of the texts goes by, here and in the PDF: with ♭ and ♯, which the standard fonts of a PDF lack. */
export const SCORE_FONT = 'ScoreSans';
export const SCORE_FONT_FILES = { normal: 'fonts/DejaVuSans.ttf', italic: 'fonts/DejaVuSans-Oblique.ttf' } as const;

/** Width of a staff (px): the drawing is then scaled to the page. */
export const STAFF_WIDTH = 760;

const FORMAT = {
  titlefont: `${SCORE_FONT} 22`,
  subtitlefont: `${SCORE_FONT} 13`,
  composerfont: `${SCORE_FONT} 13`,
  infofont: `${SCORE_FONT} 13 italic`,
  partsfont: `${SCORE_FONT} 14`,
  tempofont: `${SCORE_FONT} 13`,
  gchordfont: `${SCORE_FONT} 14`,
  annotationfont: `${SCORE_FONT} 12 italic`,
  tripletfont: `${SCORE_FONT} 11 italic`,
  measurefont: `${SCORE_FONT} 11 italic`,
};

/**
 * Under a second title (the form) abcjs also leaves the room between two staves (46 pt), as if a staff were above:
 * taken away here, from the space over the music (5.67 pt).
 */
const spaced = (abc: string) => (/^T:.*\nT:/m.test(abc) ? abc.replace('\n', '\n%%musicspace -40\n') : abc);

export interface Engraver {
  /** Draws on the page, as wide as `target`. */
  show(target: HTMLElement, abc: string): void;
  /** The drawing in pieces that cannot be split by a page: the titles, then a staff each. Black, to be measured in the document. */
  pieces(target: HTMLElement, abc: string): SVGSVGElement[];
}

let loading: Promise<Engraver> | undefined;

async function load(): Promise<Engraver> {
  const [module] = await Promise.all([
    import('abcjs'),
    // the texts are measured while drawing: the font must be there
    ...Object.entries(SCORE_FONT_FILES).map(async ([style, url]) => {
      const font = new FontFace(SCORE_FONT, `url(${url})`, { style });
      document.fonts.add(await font.load());
    }),
  ]);
  const abcjs = module.default ?? module;
  return {
    show: (target, abc) => void abcjs.renderAbc(target, spaced(abc), { staffwidth: STAFF_WIDTH, responsive: 'resize', add_classes: true, format: FORMAT }),
    pieces: (target, abc) => {
      abcjs.renderAbc(target, spaced(abc), {
        staffwidth: STAFF_WIDTH,
        oneSvgPerLine: true,
        foregroundColor: '#000000',
        // a slanted first letter leans out
        paddingleft: 3,
        paddingright: 3,
        paddingtop: 0,
        paddingbottom: 0,
        format: FORMAT,
      });
      const pieces = [...target.querySelectorAll('svg')];
      for (const svg of pieces) {
        // the pieces are cut along the shapes, through the lines drawn around them
        const { x, y, width, height } = svg.viewBox.baseVal;
        svg.setAttribute('viewBox', `${x} ${y - 1.5} ${width} ${height + 3}`);
      }
      return pieces;
    },
  };
}

/** The engraver, loaded once; after a failure the next call tries again. */
export function loadEngraver(): Promise<Engraver> {
  loading ??= load().catch((err) => {
    loading = undefined;
    throw err;
  });
  return loading;
}
