import { keyFifths } from '../montage/keys';
import { QUARTER, SAME_TEMPO, Score, ScoreBar, ScoreEvent, ScoreMeter, ScoreSection, beatTicks, meterGroups } from './leadsheet';
import type { Jump } from './roadmap';
import { signatureOf } from './spelling';
import { clefsOf } from './transpose';

/** Bars on a line, as in the Real Book. */
const PER_LINE = 4;
/** Line of the text with the words of the jump (see engraver.ts). */
export const JUMP_TEXT = '%%edimus-jump';
/** Ticks of the unit length (`L:1/8`). */
const UNIT = QUARTER / 2;

/** A length in unit lengths: `` (1), `2`, `3/2`, `/2`. */
function lengthText(ticks: number): string {
  const sixteenths = Math.round((ticks * 2) / UNIT);
  if (sixteenths % 2 === 0) return sixteenths === 2 ? '' : `${sixteenths / 2}`;
  return sixteenths === 1 ? '/2' : `${sixteenths}/2`;
}

/** Text of a field: one line, without what ABC would read as a comment or the end of an inline field. */
const field = (text: string) => text.replace(/\s+/g, ' ').replace(/%/g, '\\%').replace(/\]/g, ')').replace(/\[/g, '(').trim();

/** Text between quotes: a chord symbol, or a remark after its `^`. */
const quoted = (text: string) => `"${text.replace(/\s+/g, ' ').replace(/"/g, "'").replace(/%/g, '\\%')}"`;

/** A chord symbol: a first character ABC reads as a placement is dropped. */
const chordText = (symbol: string) => quoted(symbol.replace(/^[\^_<>@]+/, ''));

/** The notes of the voices of a staff in a bar with only the accidentals they need: a voice reads the ones of the other too. */
function noteTexts(voices: readonly (readonly ScoreEvent[])[], fifths: number): Map<ScoreEvent, string> {
  /** Accidentals in force in the bar, by letter and octave. */
  const inForce = new Map<string, number>();
  const texts = new Map<ScoreEvent, string>();
  for (const event of voices.flat().sort((a, b) => a.tick - b.tick)) {
    const names = (event.spelled ?? []).map(({ letter, accidental, octave }) => {
      const place = `${letter}${octave}`;
      let sign = '';
      // a tied note keeps the accidental of the bar before
      if (!event.tied && (inForce.get(place) ?? signatureOf(letter, fifths)) !== accidental) {
        sign = accidental > 0 ? '^' : accidental < 0 ? '_' : '=';
        inForce.set(place, accidental);
      }
      return sign + (octave >= 5 ? letter.toLowerCase() + "'".repeat(octave - 5) : letter + ','.repeat(4 - octave));
    });
    texts.set(event, names.length > 1 ? `[${names.join('')}]` : (names[0] ?? (event.hidden ? 'x' : 'z')));
  }
  return texts;
}

/** The slashes of a bar without notes: one per beat, or per group in the x/8 meters. */
function slashes(meter: ScoreMeter): ScoreEvent[] {
  let tick = 0;
  return meterGroups(meter).map((len) => {
    const event = { tick, len, notes: [] };
    tick += len;
    return event;
  });
}

/** A bar on one of the staves; the chord symbols and the remark are over the first. */
function barText(bar: ScoreBar, meter: ScoreMeter, fifths: number, staff = 0): string {
  const voices = bar.staves[staff];
  const events = voices?.[0] ?? slashes(meter);
  const notes = noteTexts(voices ?? [], fifths);
  const groupStarts = new Set<number>();
  meterGroups(meter).reduce((at, len) => (groupStarts.add(at), at + len), 0);
  const chords = staff ? [] : bar.chords;
  // a chord changing under a held note goes on an invisible voice of its own
  const aligned = chords.every((c) => events.some((e) => e.tick === c.tick));
  const chordAt = (tick: number) => chords.find((c) => c.tick === tick);
  const remark = bar.remark && !staff ? quoted(`^${bar.remark}`) : '';
  const voiceText = (list: readonly ScoreEvent[], first: boolean) => {
    let text = '';
    list.forEach((e, i) => {
      // the space ends a beam
      if (i && groupStarts.has(e.tick)) text += ' ';
      const chord = first && aligned ? chordAt(e.tick) : undefined;
      if (chord) text += chordText(chord.symbol);
      if (!i && first) text += remark;
      if (e.triplet && (!list[i - 1]?.triplet || groupStarts.has(e.tick))) text += tripletMark(list, i);
      if (!voices) text += `!style=rhythm!z${lengthText(e.len)}`;
      else text += notes.get(e) + lengthText(e.triplet ? (e.len * 3) / 2 : e.len) + (e.tie ? '-' : '');
    });
    return text;
  };
  const texts = [voiceText(events, true), ...(voices ?? []).slice(1).map((v) => voiceText(v, false))];
  if (!aligned) {
    // beat by beat: a longer rest would not leave room for the symbols
    const under = Array.from({ length: meter.beatsPerBar }, (_, beat) => {
      const chord = chordAt(beat * beatTicks(meter));
      return `${chord ? chordText(chord.symbol) : ''}x${lengthText(beatTicks(meter))}`;
    });
    texts.push(under.join(' '));
  }
  return texts.join(' & ');
}

/** Start of the triplet of a beat: three in the time of two, over the notes it is made of. */
function tripletMark(events: readonly ScoreEvent[], from: number): string {
  let ticks = 0;
  let count = 0;
  for (let i = from; ticks < QUARTER && events[i]?.triplet; i++) {
    ticks += events[i].len;
    count++;
  }
  return count === 3 ? '(3' : `(3:2:${count}`;
}

const meterText = (meter: ScoreMeter) => `${meter.beatsPerBar}/${meter.beatUnit}`;

/** Tempo mark: the quarter, or the dotted quarter in the meters counted in eighths by three. */
function tempoText({ meter, bpm }: ScoreSection): string {
  if (meter.beatUnit === 4) return `1/4=${Math.round(bpm)}`;
  return meter.beatsPerBar % 3 === 0 ? `3/8=${Math.round(bpm / 3)}` : `1/8=${Math.round(bpm)}`;
}

/** Words of a jump: `D.S. al Coda con ripetizione`. */
const jumpText = ({ from, to, repeats }: Jump) => [from, to && `al ${to === 'coda' ? 'Coda' : 'Fine'}`, repeats && 'con ripetizione'].filter(Boolean).join(' ');

/** What is written over the bar line at the end of a section: the last is the highest. */
function endMarks({ toCoda, fine, jump, times, ending }: ScoreSection): string {
  return [
    times && times > 2 && !ending ? `"<×${times}"` : '',
    toCoda ? '!coda!' : '',
    fine ? '!fine!' : '',
    jump ? `!${jump.from}${jump.to ? `al${jump.to}` : ''}!` : '',
  ].join('');
}

/**
 * The lead sheet as ABC text (https://abcnotation.com/wiki/abc:standard:v2.1), four bars a line and every section on
 * a new one; the endings go on along the line, when there is room. A piano has two staves. `formLabel` goes before the form, in the language of the app.
 */
export function scoreToAbc(score: Score, formLabel = 'Form'): string {
  const [first] = score.sections;
  const clefs = clefsOf(score.part);
  /** The staves after the first go along with it: their bars, without what is written once over them. */
  const under = clefs.map((_, i) => i).slice(1);
  const jump = score.sections.find((s) => s.jump)?.jump;
  const lines = [
    'X:1',
    '%%partsbox 1',
    '%%stretchlast 1',
    // not of ABC: the words the engraver writes at the jump (abcjs has only the plain ones)
    ...(jump ? [`${JUMP_TEXT} ${jumpText(jump)}`] : []),
    `T:${field(score.title)}`,
    ...(score.form ? [`T:${field(`${formLabel}: ${score.form}`)}`] : []),
    ...(score.composer ? [`C:${field(score.composer)}`] : []),
    ...(score.style ? [`R:${field(score.style)}`] : []),
    `M:${meterText(first.meter)}`,
    'L:1/8',
    `Q:${tempoText(first)}`,
    ...(under.length ? [`%%score {${clefs.map((_, i) => i + 1).join(' ')}}`, ...clefs.map((clef, i) => `V:${i + 1} clef=${clef}`), `K:${first.key}`] : [`K:${first.key} clef=${clefs[0]}`]),
  ];
  /** Line being written, on the first staff and on the others, and its bars. */
  let row = '';
  let rows = under.map(() => '');
  let inRow = 0;
  const endRow = () => {
    if (row) lines.push(...(under.length ? [row, ...rows].map((text, i) => `[V:${i + 1}] ${text}`) : [row]));
    row = '';
    rows = under.map(() => '');
    inRow = 0;
  };
  /** The same on every staff, or another text on the ones under. */
  const put = (text: string, other: string | ((staff: number) => string) = text) => {
    row += text;
    rows = rows.map((r, i) => r + (typeof other === 'string' ? other : other(under[i])));
  };
  score.sections.forEach((section, index) => {
    const fifths = keyFifths(section.key);
    const before = score.sections[index - 1];
    const next = score.sections[index + 1];
    const { bars, ending } = section;
    // the first ending goes on from the bars before it; one more of a bar fits as the fifth
    const fifth = ending && before.ending && bars.length === 1 && inRow === PER_LINE;
    if (!(ending && (before.ending ? fifth || inRow + bars.length <= PER_LINE : inRow < PER_LINE))) endRow();
    const newMeter = before && meterText(before.meter) !== meterText(section.meter);
    const newTempo = before && (newMeter || Math.abs(before.bpm - section.bpm) > SAME_TEMPO);
    // the number of an ending belongs to the bar line before it, or stands alone at the start of a line
    if (ending) put(/^\d+$/.test(ending) ? `${row ? '' : '['}${ending} ` : `["${ending}" `, row ? ' ' : '');
    const { pickup } = score;
    const upbeat = section.repeat ? ' ' : ' | ';
    if (!index && pickup) put(barText(pickup, section.meter, fifths) + upbeat, (staff) => barText(pickup, section.meter, fifths, staff) + upbeat);
    const start = [
      newMeter ? `[M:${meterText(section.meter)}]` : '',
      before && keyFifths(before.key) !== fifths ? `[K:${section.key}]` : '',
    ];
    const spaced = (texts: readonly string[]) => texts.map((s) => s && `${s} `).join('');
    const repeat = section.repeat ? '|:' : '';
    put(
      spaced([...start, newTempo ? `[Q:${tempoText(section)}]` : '', repeat, section.name ? `[P:${field(section.name)}]` : '']) + (section.segno ? '!segno!' : '') + (section.coda ? '!coda!' : ''),
      spaced([...start, repeat]),
    );
    const close = section.times ? ':|' : !next ? '|]' : next.ending && !ending ? '|' : '||';
    bars.forEach((bar, i) => {
      if (inRow >= PER_LINE && !fifth) endRow();
      const last = i === bars.length - 1;
      const line = last ? close : '|';
      put(`${barText(bar, section.meter, fifths)} ${last ? endMarks(section) : ''}${line}`, (staff) => `${barText(bar, section.meter, fifths, staff)} ${line}`);
      inRow++;
      // the next ending is written against the bar line
      if (!(last && next?.ending)) put(' ');
    });
  });
  endRow();
  return `${lines.map((l) => l.trimEnd()).join('\n')}\n`;
}
