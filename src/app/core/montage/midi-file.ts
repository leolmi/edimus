import { MAX_MIDI_BARS, MAX_MIDI_BPM, MIN_MIDI_BPM, normalizeNotes, resolveTies, swungBeat, withPedal } from './midi';
import { pedaledEnd } from './pedal';
import { InstrumentType, MidiClip, MidiNote, beatLength, beatUnit, fileExtension, midiClipLength } from './montage.model';

/** Extensions of the Standard MIDI Files. */
export const MIDI_EXTENSIONS = ['mid', 'midi'];
export const isMidiFile = (path: string) => MIDI_EXTENSIONS.includes(fileExtension(path));

/** MIDI channel of the drums (channel 10 in the General MIDI numbering from 1). */
export const DRUM_CHANNEL = 9;

/** General MIDI programs (0-based) of the basses: Acoustic Bass .. Synth Bass 2. */
export const GM_BASSES = { lo: 32, hi: 39 };
/** Program written for the bass tracks: Electric Bass (finger). */
export const GM_BASS_PROGRAM = 33;
/** General MIDI programs (0-based) of the pianos: Acoustic Grand .. Clavinet. */
export const GM_PIANOS = { lo: 0, hi: 7 };
/** General MIDI programs (0-based) of the trumpets: Trumpet, Muted Trumpet. */
export const GM_TRUMPETS = [56, 59];
/** General MIDI program (0-based) of the trombone. */
export const GM_TROMBONE = 57;
/** General MIDI programs (0-based) of the saxophones: Soprano, Alto, Tenor, Baritone. */
export const GM_SAXES = { lo: 64, hi: 67 };

/** Program written for the tracks of each instrument (the drums have their channel): Acoustic Grand Piano is 0, Trumpet 56, Tenor Sax 66. */
export const GM_PROGRAMS: Partial<Record<InstrumentType, number>> = { bass: GM_BASS_PROGRAM, piano: 0, trumpet: GM_TRUMPETS[0], trombone: GM_TROMBONE, sax: 66 };

/**
 * Instrument of the app a part of a file plays: the drums on channel 10, the bass, the piano, the trumpet, the trombone or the sax for one of their
 * programs (or, without a program, a track named after them); undefined when the app has none for it.
 */
export function partInstrument(part: MidiFilePart): InstrumentType | undefined {
  if (part.channel === DRUM_CHANNEL) return 'drums';
  const { program, name = '' } = part;
  if (program !== undefined) {
    if (program >= GM_BASSES.lo && program <= GM_BASSES.hi) return 'bass';
    if (GM_TRUMPETS.includes(program)) return 'trumpet';
    if (program === GM_TROMBONE) return 'trombone';
    if (program >= GM_SAXES.lo && program <= GM_SAXES.hi) return 'sax';
    return program >= GM_PIANOS.lo && program <= GM_PIANOS.hi ? 'piano' : undefined;
  }
  if (/drum/i.test(name)) return undefined;
  if (/bass/i.test(name)) return 'bass';
  if (/trumpet|tromba/i.test(name)) return 'trumpet';
  if (/trombon/i.test(name)) return 'trombone';
  if (/sax/i.test(name)) return 'sax';
  return /piano/i.test(name) ? 'piano' : undefined;
}

/** Ticks per quarter note of the files written. */
const PPQ = 480;

/** A note of a MIDI file, in ticks. */
export interface MidiFileNote {
  tick: number;
  note: number;
  vel: number;
  /** Length in ticks. */
  ticks: number;
}

/** Controller of the sustain pedal: down from 64 up. */
const SUSTAIN = 64;

/** A press of the sustain pedal of a MIDI file, in ticks. */
export interface MidiFilePedal {
  tick: number;
  ticks: number;
}

/** The notes of a channel of a track of a MIDI file. */
export interface MidiFilePart {
  /** Track of the file (0-based). */
  track: number;
  channel: number;
  /** Name of the track in the file. */
  name?: string;
  /** First program change of the channel (0-based General MIDI instrument). */
  program?: number;
  notes: MidiFileNote[];
  /** Presses of the sustain pedal. */
  pedal?: MidiFilePedal[];
}

/** A Standard MIDI File as read: tempo map, meters and the notes by track and channel. */
export interface MidiFile {
  /** Ticks per quarter note. */
  ppq: number;
  /** Tempo changes, quarter notes per minute (none: 120). */
  tempos: { tick: number; qpm: number }[];
  /** Meter changes as written (none: 4/4). */
  meters: { tick: number; num: number; den: number }[];
  /** Parts with notes. */
  parts: MidiFilePart[];
}

// --- reading -----------------------------------------------------------------------------------

/** Reads a Standard MIDI File (format 0 or 1); throws on a file that is not one. */
export function readMidiFile(data: ArrayBuffer): MidiFile {
  const view = new DataView(data);
  const bytes = new Uint8Array(data);
  const tag = (at: number) => String.fromCharCode(...bytes.subarray(at, at + 4));
  if (bytes.length < 14 || tag(0) !== 'MThd') throw new Error('not a MIDI file');
  const headerLength = view.getUint32(4);
  const trackCount = view.getUint16(10);
  const division = view.getUint16(12);
  if (division & 0x8000) throw new Error('MIDI files timed in SMPTE frames are not supported');
  const file: MidiFile = { ppq: division || PPQ, tempos: [], meters: [], parts: [] };
  const pedals: PedalEvent[] = [];
  let at = 8 + headerLength;
  for (let track = 0; track < trackCount && at + 8 <= bytes.length; track++) {
    const length = view.getUint32(at + 4);
    if (tag(at) === 'MTrk') readTrack(bytes.subarray(at + 8, Math.min(bytes.length, at + 8 + length)), track, file, pedals);
    at += 8 + length;
  }
  file.tempos.sort((a, b) => a.tick - b.tick);
  file.meters.sort((a, b) => a.tick - b.tick);
  for (const part of file.parts) {
    // the hands of a piano are often two tracks on one channel, with the pedal on one of them only
    const channel = pedals.filter((p) => p.channel === part.channel);
    const own = channel.filter((p) => p.track === part.track);
    const pedal = pedalSpans(own.length ? own : channel);
    if (pedal.length) part.pedal = pedal;
  }
  return file;
}

/** The sustain pedal going down or up; `down` undefined: the end of its track. */
interface PedalEvent {
  track: number;
  channel: number;
  tick: number;
  down?: boolean;
}

/** Presses from the events of the pedal of a channel; one never released lasts up to the end of the track. */
function pedalSpans(events: readonly PedalEvent[]): MidiFilePedal[] {
  const spans: MidiFilePedal[] = [];
  let pressed: number | undefined;
  for (const e of [...events].sort((a, b) => a.tick - b.tick)) {
    if (e.down) pressed ??= e.tick;
    else if (pressed !== undefined) {
      if (e.tick > pressed) spans.push({ tick: pressed, ticks: e.tick - pressed });
      pressed = undefined;
    }
  }
  return spans;
}

function readTrack(bytes: Uint8Array, track: number, file: MidiFile, pedals: PedalEvent[]): void {
  let at = 0;
  const varLength = () => {
    let value = 0;
    for (let i = 0; i < 4 && at < bytes.length; i++) {
      const b = bytes[at++];
      value = (value << 7) | (b & 0x7f);
      if (!(b & 0x80)) break;
    }
    return value;
  };
  let tick = 0;
  let status = 0;
  let name: string | undefined;
  const parts = new Map<number, MidiFilePart>();
  const programs = new Map<number, number>();
  const pedalChannels = new Set<number>();
  // notes sounding, by channel and note: the first started is the first ended
  const open = new Map<number, { tick: number; vel: number; part: MidiFilePart; index: number }[]>();
  const part = (channel: number) => {
    let p = parts.get(channel);
    if (!p) parts.set(channel, (p = { track, channel, notes: [] }));
    return p;
  };
  const end = (channel: number, note: number) => {
    const started = open.get(channel * 128 + note)?.shift();
    if (started) started.part.notes[started.index].ticks = Math.max(1, tick - started.tick);
  };
  while (at < bytes.length) {
    tick += varLength();
    let byte = bytes[at];
    if (byte & 0x80) {
      at++;
    } else {
      // running status
      byte = status;
    }
    if (byte === 0xff) {
      const type = bytes[at++];
      const length = varLength();
      const data = bytes.subarray(at, at + length);
      at += length;
      // rounded: microseconds per quarter turn 90 BPM into 89.99995
      const us = length >= 3 ? (data[0] << 16) | (data[1] << 8) | data[2] : 0;
      if (type === 0x51 && us > 0) file.tempos.push({ tick, qpm: Math.round(60_000_000_000 / us) / 1000 });
      else if (type === 0x58 && length >= 2) file.meters.push({ tick, num: data[0], den: 2 ** data[1] });
      else if (type === 0x03 && name === undefined) name = new TextDecoder('latin1').decode(data).trim() || undefined;
      else if (type === 0x2f) break;
      continue;
    }
    if (byte === 0xf0 || byte === 0xf7) {
      at += varLength();
      continue;
    }
    if (byte < 0x80) break; // running status without a status: broken track
    status = byte;
    const channel = byte & 0x0f;
    const kind = byte & 0xf0;
    const a = bytes[at++];
    const b = kind === 0xc0 || kind === 0xd0 ? 0 : bytes[at++];
    if (kind === 0x90 && b > 0) {
      const p = part(channel);
      const key = channel * 128 + a;
      const list = open.get(key) ?? [];
      list.push({ tick, vel: b, part: p, index: p.notes.length });
      open.set(key, list);
      p.notes.push({ tick, note: a, vel: b, ticks: 0 });
    } else if (kind === 0x80 || kind === 0x90) {
      end(channel, a);
    } else if (kind === 0xb0 && a === SUSTAIN) {
      pedals.push({ track, channel, tick, down: b >= 64 });
      pedalChannels.add(channel);
    } else if (kind === 0xc0 && !programs.has(channel)) {
      programs.set(channel, a);
    }
  }
  // notes never ended last up to the end of the track
  for (const list of open.values()) for (const n of list) n.part.notes[n.index].ticks = Math.max(1, tick - n.tick);
  for (const channel of pedalChannels) pedals.push({ track, channel, tick });
  for (const p of parts.values()) {
    if (!p.notes.length) continue;
    p.name = name;
    if (programs.has(p.channel)) p.program = programs.get(p.channel);
    file.parts.push(p);
  }
}

/** A meter of a file as one of a MIDI clip: x/4 or x/8, else the same length of bar in quarters or eighths, else 4/4. */
export function clipMeter(num: number, den: number): { beatsPerBar: number; beatUnit: 4 | 8 } {
  const fits = (n: number) => Number.isInteger(n) && n >= 1 && n <= 16;
  if (den === 4 && fits(num)) return { beatsPerBar: num, beatUnit: 4 };
  if (den === 8 && fits(num)) return { beatsPerBar: num, beatUnit: 8 };
  if (fits((num * 4) / den)) return { beatsPerBar: (num * 4) / den, beatUnit: 4 };
  if (fits((num * 8) / den)) return { beatsPerBar: (num * 8) / den, beatUnit: 8 };
  return { beatsPerBar: 4, beatUnit: 4 };
}

/** A stretch of a file with one tempo and one meter, starting on a downbeat. */
interface Segment {
  tick: number;
  qpm: number;
  beatsPerBar: number;
  beatUnit: 4 | 8;
}

/**
 * Stretches of steady tempo and meter of a file. A meter change starts a new one; a tempo change too when it
 * falls on a bar line of the current one (as DAWs write them), else it is ignored and the notes keep their
 * beats: `approximated` says so (a gradual tempo change becomes steps, bar by bar).
 */
function segments(file: MidiFile): { list: Segment[]; approximated: boolean } {
  const ticks = [...new Set([0, ...file.tempos.map((t) => t.tick), ...file.meters.map((m) => m.tick)])].sort((a, b) => a - b);
  const at = <T extends { tick: number }>(list: T[], tick: number) => list.filter((e) => e.tick <= tick).at(-1);
  const list: Segment[] = [];
  let approximated = false;
  for (const tick of ticks) {
    const tempo = at(file.tempos, tick);
    const meter = at(file.meters, tick);
    const next: Segment = { tick, qpm: tempo?.qpm ?? 120, ...clipMeter(meter?.num ?? 4, meter?.den ?? 4) };
    const current = list.at(-1);
    if (!current) {
      list.push(next);
      continue;
    }
    const sameMeter = next.beatsPerBar === current.beatsPerBar && next.beatUnit === current.beatUnit;
    if (sameMeter && Math.abs(next.qpm - current.qpm) < 0.005) continue;
    const bar = (current.beatsPerBar * 4 * file.ppq) / current.beatUnit;
    const inBar = (tick - current.tick) % bar;
    const onBarLine = Math.min(inBar, bar - inBar) <= file.ppq / 32;
    if (!sameMeter || onBarLine) list.push(next);
    else approximated = true;
  }
  return { list, approximated };
}

/**
 * MIDI clips of notes of a file: one per stretch of steady tempo and meter holding notes (see `segments`),
 * placed as in the file from 0 s. Drums keep no length. Notes in beats rounded to 1e-6. `pedal`: the presses of
 * the sustain pedal, cut where a clip ends.
 */
export function midiFileClips(
  file: MidiFile,
  notes: readonly MidiFileNote[],
  drums: boolean,
  pedal: readonly MidiFilePedal[] = [],
): { clips: MidiClip[]; approximated: boolean } {
  const { list, approximated } = segments(file);
  const sorted = [...notes].sort((a, b) => a.tick - b.tick);
  const clips: MidiClip[] = [];
  let seconds = 0;
  list.forEach((segment, i) => {
    const endTick = list[i + 1]?.tick ?? Infinity;
    const bpm = Math.min(MAX_MIDI_BPM, Math.max(MIN_MIDI_BPM, (segment.qpm * segment.beatUnit) / 4));
    const beatsPerTick = segment.beatUnit / 4 / file.ppq;
    const toBeat = (ticks: number) => Math.round(ticks * beatsPerTick * 1e6) / 1e6;
    const own = sorted.filter((n) => n.tick >= segment.tick && n.tick < endTick);
    const segmentBeats = toBeat(endTick - segment.tick);
    if (own.length) {
      const clipNotes: MidiNote[] = own.map((n) => {
        const note: MidiNote = { beat: toBeat(n.tick - segment.tick), note: n.note, vel: Math.max(1, Math.min(127, n.vel)) };
        if (!drums) note.len = Math.max(1e-3, toBeat(n.ticks));
        return note;
      });
      const spans = pedal
        .filter((p) => p.tick < endTick && p.tick + p.ticks > segment.tick)
        .map((p) => ({ beat: toBeat(p.tick - segment.tick), len: toBeat(p.ticks) }));
      // the bars hold the notes as long as they sound
      const last = Math.max(...clipNotes.map((n) => Math.max(n.beat, pedaledEnd(spans, n.beat + (n.len ?? 0)) - 1e-6)));
      const fill = Number.isFinite(segmentBeats) ? Math.ceil(segmentBeats / segment.beatsPerBar - 1e-6) : Infinity;
      const bars = Math.max(1, Math.min(MAX_MIDI_BARS, fill, Math.floor(last / segment.beatsPerBar + 1e-9) + 1));
      const clip: MidiClip = {
        kind: 'midi',
        id: crypto.randomUUID(),
        start: Math.round(seconds * 1e6) / 1e6,
        bpm,
        beatsPerBar: segment.beatsPerBar,
        ...(segment.beatUnit === 8 ? { beatUnit: 8 as const } : {}),
        bars,
        notes: normalizeNotes(clipNotes, bars * segment.beatsPerBar),
      };
      clips.push(withPedal(clip, spans));
    }
    if (Number.isFinite(segmentBeats)) seconds += (segmentBeats * 60) / bpm;
  });
  return { clips, approximated };
}

// --- writing -----------------------------------------------------------------------------------

/** A track of a MIDI file to write: its clips and how they play. */
export interface MidiFileTrack {
  name: string;
  /** On the drum channel, with short notes. */
  drums: boolean;
  /** General MIDI instrument (0-based), written as a program change; none for the drums. */
  program?: number;
  /** The instrument has the sustain pedal: the one of the clips is written (controller 64). */
  pedal?: boolean;
  clips: readonly MidiClip[];
}

const varLengthBytes = (value: number): number[] => {
  const out = [value & 0x7f];
  while ((value >>= 7)) out.unshift((value & 0x7f) | 0x80);
  return out;
};

const textBytes = (text: string) => [...new TextEncoder().encode(text)];

/** Events of a track as bytes (`events` sorted by tick), with the end of track at `endTick`. */
function trackChunk(events: { tick: number; data: number[] }[], endTick: number): number[] {
  const out: number[] = [];
  let tick = 0;
  for (const e of events) {
    out.push(...varLengthBytes(e.tick - tick), ...e.data);
    tick = e.tick;
  }
  out.push(...varLengthBytes(Math.max(0, endTick - tick)), 0xff, 0x2f, 0x00);
  const length = out.length;
  return [0x4d, 0x54, 0x72, 0x6b, (length >>> 24) & 0xff, (length >>> 16) & 0xff, (length >>> 8) & 0xff, length & 0xff, ...out];
}

/**
 * A Standard MIDI File (format 1) of MIDI clips: a first track with the tempo map (a tempo and a meter where
 * each clip starts, the later start winning) and a track for each `tracks`. Time 0 of the file is the start of
 * the earliest clip, so the file starts on its downbeat. The swing is written into the timing, humanize is not.
 */
export function writeMidiFile(tracks: readonly MidiFileTrack[]): ArrayBuffer {
  const clips = tracks.flatMap((t) => t.clips);
  if (!clips.length) throw new Error('no MIDI clips to write');
  const origin = Math.min(...clips.map((c) => c.start));
  // tempo map: steady from each clip start, by start time
  const map: { sec: number; qpm: number; num: number; den: number; tick: number }[] = [];
  for (const c of [...clips].sort((a, b) => a.start - b.start)) {
    const entry = { sec: c.start - origin, qpm: (c.bpm * 4) / beatUnit(c), num: c.beatsPerBar, den: beatUnit(c), tick: 0 };
    const last = map.at(-1);
    if (last && Math.abs(last.sec - entry.sec) < 1e-6) map[map.length - 1] = { ...entry, tick: last.tick };
    else if (!last || last.qpm !== entry.qpm || last.num !== entry.num || last.den !== entry.den) {
      if (last) entry.tick = Math.round(last.tick + ((entry.sec - last.sec) * last.qpm * PPQ) / 60);
      map.push(entry);
    }
  }
  const toTick = (time: number) => {
    const sec = time - origin;
    const e = map.filter((m) => m.sec <= sec + 1e-9).at(-1) ?? map[0];
    return Math.max(0, Math.round(e.tick + ((sec - e.sec) * e.qpm * PPQ) / 60));
  };
  const endTick = Math.max(...clips.map((c) => toTick(c.start + midiClipLength(c))));

  const conductor = map.flatMap((m, i) => {
    const us = Math.round(60_000_000 / m.qpm);
    const events = [{ tick: m.tick, data: [0xff, 0x51, 0x03, (us >>> 16) & 0xff, (us >>> 8) & 0xff, us & 0xff] }];
    const before = map[i - 1];
    if (!before || before.num !== m.num || before.den !== m.den) {
      events.push({ tick: m.tick, data: [0xff, 0x58, 0x04, m.num, Math.log2(m.den), m.den === 8 ? 12 : 24, 8] });
    }
    return events;
  });
  const chunks = [trackChunk(conductor, endTick)];
  let melodic = 0;
  for (const track of tracks) {
    // drums on channel 10, the other instruments on the others in turn
    const channel = track.drums ? DRUM_CHANNEL : [0, 1, 2, 3, 4, 5, 6, 7, 8, 10, 11, 12, 13, 14, 15][melodic++ % 15];
    const ties = track.drums ? undefined : resolveTies(track.clips);
    const notes = track.clips.flatMap((c) =>
      c.notes.filter((n) => !ties?.get(c)?.continued.has(n)).map((n) => {
        const at = c.start + swungBeat(c, n.beat) * beatLength(c);
        const tick = toTick(at);
        const end = track.drums ? tick + PPQ / 4 : toTick(ties?.get(c)?.ends.get(n) ?? c.start + swungBeat(c, n.beat + (n.len ?? 0.25)) * beatLength(c));
        return { tick, end: Math.max(tick + 1, end), note: n.note, vel: n.vel };
      }),
    );
    notes.sort((a, b) => a.tick - b.tick || a.note - b.note);
    // a note ends before the same note starts again
    notes.forEach((n, i) => {
      const next = notes.slice(i + 1).find((m) => m.note === n.note);
      if (next && next.tick > n.tick) n.end = Math.min(n.end, next.tick);
    });
    const events: { tick: number; data: number[]; order: number }[] = [
      { tick: 0, data: [0xff, 0x03, ...varLengthBytes(textBytes(track.name).length), ...textBytes(track.name)], order: 0 },
    ];
    if (track.program !== undefined && !track.drums) events.push({ tick: 0, data: [0xc0 | channel, track.program & 0x7f], order: 1 });
    // at the same tick: note offs, pedal up, pedal down (a change of pedal), note ons
    for (const n of notes) {
      events.push({ tick: n.end, data: [0x80 | channel, n.note, 0], order: 2 });
      events.push({ tick: n.tick, data: [0x90 | channel, n.note, n.vel], order: 5 });
    }
    for (const c of track.pedal ? track.clips : []) {
      for (const s of c.pedal ?? []) {
        const tick = (beat: number) => toTick(c.start + swungBeat(c, beat) * beatLength(c));
        events.push({ tick: tick(s.beat + s.len), data: [0xb0 | channel, SUSTAIN, 0], order: 3 });
        events.push({ tick: tick(s.beat), data: [0xb0 | channel, SUSTAIN, 127], order: 4 });
      }
    }
    events.sort((a, b) => a.tick - b.tick || a.order - b.order);
    chunks.push(trackChunk(events, endTick));
  }
  const header = [0x4d, 0x54, 0x68, 0x64, 0, 0, 0, 6, 0, 1, (chunks.length >>> 8) & 0xff, chunks.length & 0xff, (PPQ >>> 8) & 0xff, PPQ & 0xff];
  return new Uint8Array([...header, ...chunks.flat()]).buffer;
}
