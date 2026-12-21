import type { jsPDF } from 'jspdf';
import { SCORE_FONT, SCORE_FONT_FILES, loadEngraver } from './engraver';

/** A4 upright, in points. */
const PAGE = { width: 595.28, height: 841.89 };
const MARGIN = 40;
/** Space under a staff. */
const GAP = 4;

/** Bytes as base64, as jsPDF takes the files. */
async function base64(url: string): Promise<string> {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`${url}: ${response.status}`);
  const bytes = new Uint8Array(await response.arrayBuffer());
  let text = '';
  for (let i = 0; i < bytes.length; i += 0x8000) text += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(text);
}

/** A lead sheet as a PDF: `abc` is its text, `title` and `name` (its track and part) go at the top of the pages. */
export async function scorePdf(abc: string, title: string, name: string): Promise<ArrayBuffer> {
  const [engraver, { jsPDF: Pdf }, { svg2pdf }, normal, italic] = await Promise.all([
    loadEngraver(),
    import('jspdf'),
    import('svg2pdf.js'),
    base64(SCORE_FONT_FILES.normal),
    base64(SCORE_FONT_FILES.italic),
  ]);
  const pdf: jsPDF = new Pdf({ unit: 'pt', format: 'a4', compress: true });
  for (const [style, data] of [['normal', normal], ['italic', italic]]) {
    pdf.addFileToVFS(`${SCORE_FONT}-${style}.ttf`, data);
    pdf.addFont(`${SCORE_FONT}-${style}.ttf`, SCORE_FONT, style);
  }
  pdf.setProperties({ title: `${title} - ${name}`, creator: 'edimus' });

  // in the document, or nothing could be measured, but out of sight
  const desk = document.createElement('div');
  desk.style.cssText = 'position: absolute; left: -10000px; top: 0; width: 1000px;';
  desk.setAttribute('aria-hidden', 'true');
  document.body.appendChild(desk);
  try {
    const width = PAGE.width - 2 * MARGIN;
    let page = 1;
    let y = MARGIN;
    pdf.setFont(SCORE_FONT, 'normal');
    pdf.setFontSize(12);
    pdf.text(name, PAGE.width - MARGIN, MARGIN, { align: 'right' });
    for (const svg of engraver.pieces(desk, abc)) {
      const box = svg.viewBox.baseVal;
      const height = (box.height * width) / box.width;
      if (y + height > PAGE.height - MARGIN && y > MARGIN + 20) {
        pdf.addPage();
        page++;
        pdf.setFont(SCORE_FONT, 'normal');
        pdf.setFontSize(9);
        pdf.text(`${title} - ${name}`, MARGIN, MARGIN - 8);
        pdf.text(`${page}`, PAGE.width - MARGIN, MARGIN - 8, { align: 'right' });
        y = MARGIN + 6;
      }
      await svg2pdf(svg, pdf, { x: MARGIN, y, width, height });
      y += height + GAP;
    }
    return pdf.output('arraybuffer');
  } finally {
    desk.remove();
  }
}
