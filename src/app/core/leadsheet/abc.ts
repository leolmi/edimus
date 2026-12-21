import { keyFifths } from '../montage/keys';
import { QUARTER, SAME_TEMPO, Score, ScoreBar, ScoreEvent, ScoreMeter, ScoreSection, beatTicks, meterGroups } from './leadsheet';
import { clefOf, signatureOf, spell } from './transpose';

/** Bars on a line, as in the Real Book. */
const PER_LINE = 4;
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

/** Writes the notes of a bar with only the accidentals it needs. */
function noteWriter(fifths: number) {
  /** Accidentals in force in the bar, by letter and octave. */
  const inForce = new Map<string, number>();
  return (event: ScoreEvent): string => {
    if (event.note === null) return 'z';
    const { letter, accidental, octave } = spell(event.note, fifths);
    const place = `${letter}${octave}`;
    let sign = '';
    // a tied note keeps the accidental of the bar before
    if (!event.tied && (inForce.get(place) ?? signatureOf(letter, fifths)) !== accidental) {
      sign = accidental > 0 ? '^' : accidental < 0 ? '_' : '=';
      inForce.set(place, accidental);
    }
    const name = octave >= 5 ? letter.toLowerCase() + "'".repeat(octave - 5) : letter + ','.repeat(4 - octave);
    return sign + name;
  };
}

/** The slashes of a bar without melody: one per beat, or per group in the x/8 meters. */
function slashes(meter: ScoreMeter): ScoreEvent[] {
  let tick = 0;
  return meterGroups(meter).map((len) => {
    const event = { tick, len, note: null };
    tick += len;
    return event;
  });
}

function barText(bar: ScoreBar, meter: ScoreMeter, melody: boolean, fifths: number): string {
  const events = melody ? bar.events : slashes(meter);
  const write = noteWriter(fifths);
  const groupStarts = new Set<number>();
  meterGroups(meter).reduce((at, len) => (groupStarts.add(at), at + len), 0);
  // a chord changing under a held note goes on an invisible voice of its own
  const aligned = bar.chords.every((c) => events.some((e) => e.tick === c.tick));
  const chordAt = (tick: number) => bar.chords.find((c) => c.tick === tick);
  const remark = bar.remark ? quoted(`^${bar.remark}`) : '';
  let text = '';
  events.forEach((e, i) => {
    // the space ends a beam
    if (i && groupStarts.has(e.tick)) text += ' ';
    const chord = aligned ? chordAt(e.tick) : undefined;
    if (chord) text += chordText(chord.symbol);
    if (!i) text += remark;
    if (e.triplet && !events[i - 1]?.triplet) text += tripletMark(events, i);
    else if (e.triplet && groupStarts.has(e.tick)) text += tripletMark(events, i);
    if (!melody) text += `!style=rhythm!z${lengthText(e.len)}`;
    else text += write(e) + lengthText(e.triplet ? (e.len * 3) / 2 : e.len) + (e.tie ? '-' : '');
  });
  if (aligned) return text;
  // beat by beat: a longer rest would not leave room for the symbols
  const under = Array.from({ length: meter.beatsPerBar }, (_, beat) => {
    const chord = chordAt(beat * beatTicks(meter));
    return `${chord ? chordText(chord.symbol) : ''}x${lengthText(beatTicks(meter))}`;
  });
  return `${text} & ${under.join(' ')}`;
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

/**
 * The lead sheet as ABC text (https://abcnotation.com/wiki/abc:standard:v2.1), four bars a line and every section on
 * a new one. `formLabel` goes before the form, in the language of the app.
 */
export function scoreToAbc(score: Score, formLabel = 'Form'): string {
  const [first] = score.sections;
  const lines = [
    'X:1',
    '%%partsbox 1',
    '%%stretchlast 1',
    `T:${field(score.title)}`,
    ...(score.form ? [`T:${field(`${formLabel}: ${score.form}`)}`] : []),
    ...(score.composer ? [`C:${field(score.composer)}`] : []),
    ...(score.style ? [`R:${field(score.style)}`] : []),
    `M:${meterText(first.meter)}`,
    'L:1/8',
    `Q:${tempoText(first)}`,
    `K:${first.key} clef=${clefOf(score.part)}`,
  ];
  score.sections.forEach((section, index) => {
    const fifths = keyFifths(section.key);
    const before = score.sections[index - 1];
    const newMeter = before && meterText(before.meter) !== meterText(section.meter);
    const newTempo = before && (newMeter || Math.abs(before.bpm - section.bpm) > SAME_TEMPO);
    const start = [
      !index && score.pickup ? barText(score.pickup, section.meter, true, fifths) + (section.times > 1 ? '' : ' |') : '',
      newMeter ? `[M:${meterText(section.meter)}]` : '',
      before && keyFifths(before.key) !== fifths ? `[K:${section.key}]` : '',
      newTempo ? `[Q:${tempoText(section)}]` : '',
      section.times > 1 ? '|:' : '',
      section.name ? `[P:${field(section.name)}]` : '',
    ].filter(Boolean);
    const close = `${section.times > 1 ? ':' : ''}${section.times > 1 ? '|' : index === score.sections.length - 1 ? '|]' : '||'}`;
    const bars = section.bars.map((bar) => barText(bar, section.meter, section.melody, fifths));
    for (let i = 0; i < bars.length; i += PER_LINE) {
      const row = bars.slice(i, i + PER_LINE).join(' | ');
      lines.push(`${i ? '' : start.map((s) => `${s} `).join('')}${row} ${i + PER_LINE >= bars.length ? close : '|'}`);
    }
  });
  return `${lines.join('\n')}\n`;
}
