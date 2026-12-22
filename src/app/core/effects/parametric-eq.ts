import type { TranslationKey } from '../i18n/it';
import { TrackEffect, effectDescriptor, formatParam, numberParam, paramValue } from './effects';

/** A band of the parametric equalizer, with the ids of its parameters. */
export interface EqBand {
  id: 'lowCut' | 'low' | 'mid1' | 'mid2' | 'high' | 'highCut';
  label: TranslationKey;
  /** 'on' | 'off'. */
  on: string;
  freq: string;
  /** Shelves and bells. */
  gain?: string;
  /** Bells: width. */
  q?: string;
  /** Cuts: dB per octave. */
  slope?: string;
}

export const EQ_BANDS: readonly EqBand[] = [
  { id: 'lowCut', label: 'fx.band.lowCut', on: 'lowCutOn', freq: 'lowCut', slope: 'lowCutSlope' },
  { id: 'low', label: 'fx.band.low', on: 'lowOn', freq: 'lowFreq', gain: 'low' },
  { id: 'mid1', label: 'fx.band.mid1', on: 'mid1On', freq: 'mid1Freq', gain: 'mid1', q: 'mid1Q' },
  { id: 'mid2', label: 'fx.band.mid2', on: 'mid2On', freq: 'mid2Freq', gain: 'mid2', q: 'mid2Q' },
  { id: 'high', label: 'fx.band.high', on: 'highOn', freq: 'highFreq', gain: 'high' },
  {
    id: 'highCut',
    label: 'fx.band.highCut',
    on: 'highCutOn',
    freq: 'highCut',
    slope: 'highCutSlope',
  },
];

/** The bands at work with their values: "Medi 1 +3.0 dB 800 Hz". */
export function describeBands(
  effect: TrackEffect,
  label: (key: TranslationKey) => string,
): string[] {
  const text = (id: string) =>
    formatParam(
      effectDescriptor('peq').params.find((p) => p.id === id)!,
      numberParam(effect, id),
    );
  return EQ_BANDS.filter(
    (b) => bandOn(effect, b) && (!b.gain || numberParam(effect, b.gain) !== 0),
  ).map((b) => [label(b.label), ...(b.gain ? [text(b.gain)] : []), text(b.freq)].join(' '));
}

/** Settings of a biquad node, in the units of Web Audio. */
export interface EqSection {
  type: 'highpass' | 'lowshelf' | 'peaking' | 'highshelf' | 'lowpass';
  frequency: number;
  gain: number;
  /** dB for the cuts, plain for the bells, unused by the shelves. */
  q: number;
}

/** Resonance (dB) of the two sections of a cut without a bump at the corner (Butterworth). */
const CUT_Q: Record<string, readonly [number, number]> = {
  '12': [-3.01, -3.01],
  '24': [-5.33, 2.32],
};

export const bandOn = (effect: TrackEffect, band: EqBand): boolean =>
  choice(effect, band.on) === 'on';

function choice(effect: TrackEffect, id: string): string {
  const param = effectDescriptor(effect.type).params.find((p) => p.id === id);
  return param ? String(paramValue(effect, param)) : '';
}

/**
 * The equalizer as a fixed row of filters, the same for the audio nodes and for the drawn curve: two
 * for each cut (the second one works at 24 dB per octave) and one for each other band. A filter that
 * does nothing stays in the row, open or at 0 dB: switching a band on never rebuilds the chain.
 */
export function eqSections(effect: TrackEffect, sampleRate: number): EqSection[] {
  return EQ_BANDS.flatMap((band): EqSection[] => {
    const on = bandOn(effect, band);
    const frequency = numberParam(effect, band.freq);
    if (band.slope) {
      const type = band.id === 'lowCut' ? 'highpass' : 'lowpass';
      const open = type === 'highpass' ? 0 : sampleRate / 2;
      const slope = choice(effect, band.slope);
      const [first, second] = CUT_Q[slope];
      return [
        { type, frequency: on ? frequency : open, gain: 0, q: first },
        { type, frequency: on && slope === '24' ? frequency : open, gain: 0, q: second },
      ];
    }
    const gain = on ? numberParam(effect, band.gain!) : 0;
    if (band.q) return [{ type: 'peaking', frequency, gain, q: numberParam(effect, band.q) }];
    return [{ type: band.id === 'low' ? 'lowshelf' : 'highshelf', frequency, gain, q: 0 }];
  });
}

/** Response (dB) of a filter at a frequency: the formulas of the Web Audio biquads. */
function sectionDb(s: EqSection, frequency: number, sampleRate: number): number {
  if (s.type === 'highpass' && s.frequency <= 0) return 0;
  if (s.type === 'lowpass' && s.frequency >= sampleRate / 2) return 0;
  const w0 = (2 * Math.PI * s.frequency) / sampleRate;
  const cos = Math.cos(w0);
  const sin = Math.sin(w0);
  const a = 10 ** (s.gain / 40);
  let b: [number, number, number];
  let d: [number, number, number];
  if (s.type === 'peaking') {
    const alpha = sin / (2 * s.q);
    b = [1 + alpha * a, -2 * cos, 1 - alpha * a];
    d = [1 + alpha / a, -2 * cos, 1 - alpha / a];
  } else if (s.type === 'lowshelf' || s.type === 'highshelf') {
    const k = 2 * Math.sqrt(a) * (sin / 2) * Math.SQRT2;
    const c = s.type === 'lowshelf' ? cos : -cos;
    const sign = s.type === 'lowshelf' ? 1 : -1;
    b = [
      a * (a + 1 - (a - 1) * c + k),
      sign * 2 * a * (a - 1 - (a + 1) * c),
      a * (a + 1 - (a - 1) * c - k),
    ];
    d = [a + 1 + (a - 1) * c + k, sign * -2 * (a - 1 + (a + 1) * c), a + 1 + (a - 1) * c - k];
  } else {
    const alpha = sin / (2 * 10 ** (s.q / 20));
    const c = s.type === 'lowpass' ? 1 - cos : 1 + cos;
    b = [c / 2, s.type === 'lowpass' ? c : -c, c / 2];
    d = [1 + alpha, -2 * cos, 1 - alpha];
  }
  const w = (2 * Math.PI * frequency) / sampleRate;
  const power = ([x, y, z]: [number, number, number]) =>
    (x + y * Math.cos(w) + z * Math.cos(2 * w)) ** 2 + (y * Math.sin(w) + z * Math.sin(2 * w)) ** 2;
  return 10 * Math.log10(Math.max(1e-12, power(b) / power(d)));
}

/** Response of the whole equalizer (dB) at each frequency, output level left out. */
export function eqResponse(
  effect: TrackEffect,
  frequencies: readonly number[],
  sampleRate = 48000,
): number[] {
  const sections = eqSections(effect, sampleRate);
  return frequencies.map((f) => sections.reduce((sum, s) => sum + sectionDb(s, f, sampleRate), 0));
}
