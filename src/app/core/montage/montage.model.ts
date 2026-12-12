import type { Tempo } from '../audio/tempo';
import type { TrackEffect } from '../effects/effects';
import type { EnvelopePoint } from './envelope';

/** Extension of the montage project files. */
export const MONTAGE_EXTENSION = 'edimus';
/** Montage and copies of its sources in one zip file. */
export const BUNDLE_EXTENSION = 'edimuspack';
/**
 * 2: volume envelopes on the clips (in source time) and a single volume per track; 3: effects per track; 4: markers,
 * track pan and locked clips; 5: audio input of a track; 6: MIDI tracks (instrument) and MIDI clips.
 */
export const MONTAGE_VERSION = 6;

export const AUDIO_EXTENSIONS = ['wav', 'mp3', 'flac', 'ogg', 'oga', 'opus', 'm4a', 'aac', 'aif', 'aiff', 'wma'];

/** An original audio file referenced (never modified) by the montage. */
export interface AudioSource {
  id: string;
  /** Absolute path. */
  path: string;
  /** Path relative to the montage file, used when the absolute one no longer exists. */
  relativePath?: string;
  /**
   * Fingerprint of the file (see `fileFingerprint`), written on save: a missing source is
   * relinked to a file opened or dropped later with the same fingerprint.
   */
  fingerprint?: string;
  /** Tempo set by hand (otherwise detected at every opening). */
  tempo?: Tempo;
}

/** A portion of a source placed on a track; times in seconds. */
export interface Clip {
  id: string;
  sourceId: string;
  /** Position on the timeline. */
  start: number;
  /** Offset inside the source (source time). */
  offset: number;
  /** Length of the portion of the source (source time); 0 = up to the end of the source. */
  duration: number;
  /** Speed factor (2 = twice as fast, half the length on the timeline); default 1. */
  rate?: number;
  /** Pitch shift in semitones, independent of the speed; default 0. */
  pitch?: number;
  /**
   * Varispeed: the speed change also changes the pitch (like a tape or a turntable), with no
   * stretching artefacts; `pitch` is then an extra shift on top of it.
   */
  varispeed?: boolean;
  /**
   * Volume envelope (fades) in **source** time, sorted: it moves, splits, trims and stretches
   * with the clip; none = unity gain.
   */
  envelope?: EnvelopePoint[];
  /**
   * Locked against accidental edits: it keeps its place, length and timing (envelope and
   * track effects stay editable); an edit that would move, cut or remove it is refused.
   */
  locked?: boolean;
}

/**
 * A note of a MIDI clip, in musical time: it follows the tempo of the clip. Drums ignore `len`
 * (every hit sounds whole).
 */
export interface MidiNote {
  /** Position from the start of the clip, in beats (0.25 = a sixteenth in 4/4). */
  beat: number;
  /** MIDI note number (drums: the General MIDI map). */
  note: number;
  /** Velocity 1..127. */
  vel: number;
  /** Length in beats (the drums ignore it: their hits sound in full). */
  len?: number;
}

/** Kinds of virtual instrument. */
export type InstrumentType = 'drums' | 'bass';
export const INSTRUMENT_TYPES: readonly InstrumentType[] = ['drums', 'bass'];

/** Virtual instrument of a MIDI track. */
export interface Instrument {
  type: InstrumentType;
  /** Id of the kit of samples (folder in public/instruments/<type>). */
  kit: string;
}

/**
 * Notes played by the instrument of a MIDI track, with a constant tempo of their own: the grid
 * starts at `start`, which is always a downbeat. Length on the timeline: bars × beatsPerBar × 60 / bpm.
 * Beats are of the note of the meter (`beatUnit`): in 6/8 a beat is an eighth and `bpm` counts eighths.
 */
export interface MidiClip {
  kind: 'midi';
  id: string;
  /** Position on the timeline (s). */
  start: number;
  bpm: number;
  /** Meter (beats per bar). */
  beatsPerBar: number;
  /** Note of the beat (denominator of the meter): 8 for the x/8 meters; absent: 4. */
  beatUnit?: 8;
  /** Length in bars (whole). */
  bars: number;
  /** Sorted by beat, at most one per beat and note; only those inside the clip are kept. */
  notes: MidiNote[];
  /** 0..1: delays the off-beat sixteenths (0 straight, 1 triplet feel). */
  swing?: number;
  /** 0..1: small changes of timing and velocity, the same at every playback (seeded by the id). */
  humanize?: number;
  /** See `Clip.locked`. */
  locked?: boolean;
}

/** A clip of a track: audio (a portion of a source) or MIDI (notes for the instrument of the track). */
export type TrackClip = Clip | MidiClip;

export const isMidiClip = (clip: TrackClip): clip is MidiClip => (clip as MidiClip).kind === 'midi';
export const isAudioClip = (clip: TrackClip): clip is Clip => (clip as MidiClip).kind !== 'midi';

/** Audio clips of a track (none on a MIDI track). */
export const audioClips = (track: Track): Clip[] => track.clips.filter(isAudioClip);

/** Denominator of the meter of a MIDI clip. */
export const beatUnit = (clip: { beatUnit?: 4 | 8 }): 4 | 8 => clip.beatUnit ?? 4;

/** Meter of a MIDI clip as written, like `6/8`. */
export const meterLabel = (clip: { beatsPerBar: number; beatUnit?: 4 | 8 }) => `${clip.beatsPerBar}/${beatUnit(clip)}`;

/** Seconds of a beat of a MIDI clip. */
export const beatLength = (clip: MidiClip) => 60 / clip.bpm;

/** Length of a MIDI clip on the timeline (s). */
export const midiClipLength = (clip: MidiClip) => clip.bars * clip.beatsPerBar * beatLength(clip);

/** Speed factor of a clip. */
export const clipRate = (clip: Clip) => clip.rate ?? 1;

/** Timeline time of a source time of a clip. */
export const toTimeline = (clip: Clip, source: number) => clip.start + (source - clip.offset) / clipRate(clip);

/** Source time of a timeline time of a clip. */
export const toSource = (clip: Clip, time: number) => clip.offset + (time - clip.start) * clipRate(clip);

/** True when the clip plays its source altered (speed or pitch), through a rendered version. */
export const isProcessed = (clip: Clip) => clipRate(clip) !== 1 || (clip.pitch ?? 0) !== 0;

export interface Track {
  id: string;
  name: string;
  /** Kind of track; none = 'audio'. */
  kind?: 'audio' | 'midi';
  /** Instrument of a MIDI track. */
  instrument?: Instrument;
  /** Audio clips, or MIDI clips on a MIDI track. */
  clips: TrackClip[];
  muted?: boolean;
  solo?: boolean;
  /** Volume of the whole track (linear gain, up to MAX_GAIN); default 1. */
  volume?: number;
  /** Stereo position of the track, -1 (left) to 1 (right), after the volume; default 0 (centre). */
  pan?: number;
  /** Effects applied in order to the sum of the clips, before the volume (see effects.ts). */
  effects?: TrackEffect[];
  /** Audio input the track records from; none = the input chosen in the Settings, its first two channels. */
  input?: TrackInput;
}

/**
 * Audio input of a track: a device and its channels. The device id may change from a PC to another (or after a
 * driver update): the name finds it again.
 */
export interface TrackInput {
  deviceId: string;
  label: string;
  /** Channels recorded, 0-based: one (mono take) or two (stereo take); none = the first two of the device. */
  channels?: number[];
}

export const isMidiTrack = (track: Track) => track.kind === 'midi';

/** Volume of a track (linear gain). */
export const trackVolume = (track: Track) => track.volume ?? 1;

/** Stereo position of a track (-1 left, 0 centre, 1 right). */
export const trackPan = (track: Track) => Math.max(-1, Math.min(1, track.pan ?? 0));

/** Tracks heard in the mix: not muted and, when some track is soloed, soloed. */
export function audibleTracks(montage: Montage): Track[] {
  const soloing = montage.tracks.some((t) => t.solo);
  return montage.tracks.filter((t) => !t.muted && (!soloing || t.solo));
}

/** Non-destructive montage: tracks composed from references to the original files. */
export interface Montage {
  version: number;
  /** Output channels of the mixdown. */
  channels: 1 | 2;
  sources: AudioSource[];
  tracks: Track[];
  /** Named points of the timeline set by the user, to find passages again (none when absent). */
  markers?: Marker[];
}

/** A named point of the timeline (secondary marker: the start point of the stops is the primary one). */
export interface Marker {
  id: string;
  /** Timeline seconds. */
  time: number;
  name: string;
}

export function fileExtension(path: string): string {
  const name = fileName(path);
  const dot = name.lastIndexOf('.');
  return dot > 0 ? name.slice(dot + 1).toLowerCase() : '';
}

export function fileName(path: string): string {
  return path.split(/[\\/]/).pop() ?? path;
}

export function dirName(path: string): string {
  const index = Math.max(path.lastIndexOf('/'), path.lastIndexOf('\\'));
  return index >= 0 ? path.slice(0, index) : '';
}

export function baseName(path: string): string {
  return fileName(path).replace(/\.[^.]+$/, '');
}

/**
 * Name for a copy of a track: "<name> (n)" with the lowest n not used yet; a trailing "(n)"
 * of the original is replaced, so the copy of "Voice (1)" is "Voice (2)", not "Voice (1) (1)".
 */
export function copyName(name: string, existing: readonly string[]): string {
  const stem = name.replace(/\s*\(\d+\)$/, '');
  const taken = new Set(existing);
  let n = 1;
  while (taken.has(`${stem} (${n})`)) n++;
  return `${stem} (${n})`;
}

export const isBundleFile = (path: string) => fileExtension(path) === BUNDLE_EXTENSION;
export const isMontageFile = (path: string) => fileExtension(path) === MONTAGE_EXTENSION || isBundleFile(path);
export const isAudioFile = (path: string) => AUDIO_EXTENSIONS.includes(fileExtension(path));
