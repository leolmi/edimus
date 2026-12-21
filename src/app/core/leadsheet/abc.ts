import { keyFifths } from '../montage/keys';
import { DRUM_HEADS, drumPlace, isOpen, placeStep } from './drums';
import { QUARTER, SAME_TEMPO, Score, ScoreBar, ScoreEvent, ScoreMeter, ScoreSection, beatTicks, meterGroups } from './leadsheet';
import type { Jump } from './roadmap';
import { signatureOf } from './spelling';
import { clefsOf } from './transpose';

/** Bars on a line, as in the Real Book. */
const PER_LINE = 4;
/** The same for a section of the drums with more than `DENSE` strokes a bar: a groove in sixteenths. */
const PER_DENSE_LINE = 2;
const DENSE = 9;
/** Line of the text with the words of the jump (see engraver.ts). */
export const JUMP_TEXT = '%%edimus-jump';
/** The hands and the feet of the drums, on one staff (see engraver.ts). */
export const DRUM_STAFF = '%%score (1 2)';
/** Stands for the sign of a bar repeated, over a rest of the whole bar: ABC has none (see engraver.ts). */
export const BAR_REPEAT = '[simile]';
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
    // abcjs cannot begin a triplet with an invisible rest
    texts.set(event, names.length > 1 ? `[${names.join('')}]` : (names[0] ?? (event.hidden && !event.triplet ? 'x' : 'z')));
  }
  return texts;
}

/** Height of a step of the staff, in the units of the annotations placed by hand. */
const STEP = 3.875;

/** Highest step the beams of the hands reach, and the one of a rest of theirs: abcjs does not make room for the beams under the chord symbols. */
const BEAMS_TOP = 20;
const REST_STEP = 11;
/** More room for each row of remarks and names of pieces on a line: the chord symbols go under them. */
const REMARK_ROOM = 6;

/** Stands for the room over the first event of the hands on a line, until the line is whole; it holds the lowest step of the event. */
const headroom = ({ notes }: ScoreEvent) => `\u0001${notes.length ? Math.min(...notes.map((n) => placeStep(drumPlace(n).at))) : REST_STEP};`;

/** A line with its room for the beams: an empty annotation as high as they are. */
function withHeadroom(row: string): string {
  const remarks = Math.max(...row.split('|').map((bar) => [...bar.matchAll(/"([^"]*)"/g)].filter(([, text]) => text.startsWith('^')).length));
  return row.replace(/\u0001(\d+);/g, (_, lowest) => `"@0,${Math.round((BEAMS_TOP + remarks * REMARK_ROOM - Number(lowest) - 3) * STEP)}\u00a0"`);
}

/** Whether the bars of the drums are too full for four on a line. */
function isDense(bars: readonly ScoreBar[]): boolean {
  const strokes = bars.map((b) => new Set(b.staves.flat(2).flatMap((e) => (e.notes.length ? [e.tick] : []))).size).filter(Boolean);
  return strokes.reduce((sum, n) => sum + n, 0) > DENSE * strokes.length;
}

/** The hits of an event of the drums: parentheses around the ghost notes, accent and open hi-hat over the stem, the heads. */
function hitTexts({ notes, ghosts, accent }: ScoreEvent): { before: string; hits: string } {
  // two pieces in the same place are one
  const places = [...new Map(notes.map((n) => [drumPlace(n).at.replace(/^[_^=]/, ''), { ...drumPlace(n), ghost: !!ghosts?.includes(n) }])).values()];
  const steps = places.map((p) => placeStep(p.at));
  const lowest = Math.min(...steps);
  const before = places
    .map(({ ghost }, i) => {
      if (!ghost) return '';
      const y = Math.round((steps[i] - lowest) * STEP - 15);
      return `"@-7,${y}(""@10,${y})"`;
    })
    .join('');
  const heads = places.map((p) => p.at);
  return { before, hits: `${accent ? '!>!' : ''}${isOpen(notes) ? '!open!' : ''}${heads.length > 1 ? `[${heads.join('')}]` : heads[0]}` };
}

/** The heads of the drums, for the places in use: the plain one needs nothing. The sound (always the same) is not used. */
function headMap(score: Score): string[] {
  const bars = [...(score.pickup ? [score.pickup] : []), ...score.sections.flatMap((s) => s.bars)];
  const places = new Set(bars.flatMap((b) => b.staves.flat(2).flatMap((e) => e.notes.map((n) => drumPlace(n).at))));
  return [...places].flatMap((at) => (at[0] in DRUM_HEADS ? [`%%percmap ${at} 38 ${DRUM_HEADS[at[0] as keyof typeof DRUM_HEADS]}`] : [])).sort();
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

/** How a bar of the drums is written. */
interface DrumText {
  /** The same as the one before. */
  repeated?: boolean;
  /** The bar begins a line. */
  first?: boolean;
  /** The name of a piece, where it is to be written. */
  name: (note: number) => string;
}

/** A bar on one of the staves; the chord symbols and the remark are over the first. */
function barText(bar: ScoreBar, meter: ScoreMeter, fifths: number, staff = 0, drums?: DrumText): string {
  const barTicks = meter.beatsPerBar * beatTicks(meter);
  // the slashes of the drums are the ones of the hands
  if (drums && staff && !bar.staves.length) return `x${lengthText(barTicks)}`;
  if (drums?.repeated && staff) return `"@0,0${BAR_REPEAT}"z${lengthText(barTicks)}`;
  if (drums?.repeated) {
    const beats = Array.from({ length: meter.beatsPerBar }, (_, i): ScoreEvent => ({ tick: i * beatTicks(meter), len: beatTicks(meter), notes: [], hidden: true }));
    return barText({ ...bar, staves: [[beats]] }, meter, fifths, 0, { name: drums.name });
  }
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
      if (!i && first && !staff && drums?.first && voices) text += headroom(e);
      const hit = drums && voices && e.notes.length ? hitTexts(e) : undefined;
      // over the staff like the remarks: the names of both the hands and the feet
      const names = hit ? e.notes.map(drums!.name).filter(Boolean).join(', ') : '';
      if (hit) text += (names && quoted(`^${names}`)) + hit.before;
      if (e.triplet && (!list[i - 1]?.triplet || groupStarts.has(e.tick))) text += tripletMark(list, i);
      if (!voices) text += `!style=rhythm!z${lengthText(e.len)}`;
      else text += (hit?.hits ?? notes.get(e)) + lengthText(e.triplet ? (e.len * 3) / 2 : e.len) + (e.tie ? '-' : '');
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
 * a new one; the endings go on along the line, when there is room. A piano has two staves. `formLabel` goes before the form and `pieceName`
 * gives the name of a piece of the drums, in the language of the app.
 */
export function scoreToAbc(score: Score, formLabel = 'Form', pieceName: (name: string) => string = (name) => name): string {
  const [first] = score.sections;
  const clefs = clefsOf(score.part);
  /** The staves after the first go along with it: their bars, without what is written once over them. */
  const under = clefs.map((_, i) => i).slice(1);
  const named = new Set<string>();
  /** The name of an unusual piece, the first time it is played. */
  const name = (note: number) => {
    const piece = drumPlace(note).name;
    if (!piece || named.has(piece)) return '';
    named.add(piece);
    return pieceName(piece);
  };
  const drums = score.part === 'drums';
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
    ...(drums
      ? [...headMap(score), DRUM_STAFF, 'V:1 clef=perc stem=up', 'V:2 clef=perc stem=down', `K:${first.key}`]
      : under.length ? [`%%score {${clefs.map((_, i) => i + 1).join(' ')}}`, ...clefs.map((clef, i) => `V:${i + 1} clef=${clef}`), `K:${first.key}`] : [`K:${first.key} clef=${clefs[0]}`]),
  ];
  /** Line being written, on the first staff and on the others, and its bars. */
  let row = '';
  let rows = under.map(() => '');
  let inRow = 0;
  const endRow = () => {
    row = withHeadroom(row);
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
    // a section is as wide in its endings
    const dense = drums && isDense(score.sections.filter((s) => s.id === section.id).flatMap((s) => s.bars));
    const perLine = dense ? PER_DENSE_LINE : PER_LINE;
    // the first ending goes on from the bars before it; one more of a bar fits as the fifth
    const fifth = !dense && ending && before.ending && bars.length === 1 && inRow === PER_LINE;
    if (!(ending && (before.ending ? fifth || inRow + bars.length <= perLine : inRow < perLine))) endRow();
    const newMeter = before && meterText(before.meter) !== meterText(section.meter);
    const newTempo = before && (newMeter || Math.abs(before.bpm - section.bpm) > SAME_TEMPO);
    // the number of an ending belongs to the bar line before it, or stands alone at the start of a line
    if (ending) put(/^\d+$/.test(ending) ? `${row ? '' : '['}${ending} ` : `["${ending}" `, row ? ' ' : '');
    const { pickup } = score;
    const upbeat = section.repeat ? ' ' : ' | ';
    if (!index && pickup) {
      const text = (staff: number) => barText(pickup, section.meter, fifths, staff, drums ? { name } : undefined) + upbeat;
      put(text(0), text);
    }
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
      if (inRow >= perLine && !fifth) endRow();
      const last = i === bars.length - 1;
      const line = last ? close : '|';
      // along a line: every line begins with its hits written
      const repeated = drums && i > 0 && inRow > 0 && bar.staves.flat(2).some((e) => e.notes.length) && JSON.stringify(bar.staves) === JSON.stringify(bars[i - 1].staves);
      const text = (staff: number) => barText(bar, section.meter, fifths, staff, drums ? { repeated, first: !inRow, name } : undefined);
      put(`${text(0)} ${last ? endMarks(section) : ''}${line}`, (staff) => `${text(staff)} ${line}`);
      inRow++;
      // the next ending is written against the bar line
      if (!(last && next?.ending)) put(' ');
    });
  });
  endRow();
  return `${lines.map((l) => l.trimEnd()).join('\n')}\n`;
}
