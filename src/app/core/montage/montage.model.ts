import type { Tempo } from '../audio/tempo';
import type { TrackEffect } from '../effects/effects';
import type { EnvelopePoint } from './envelope';

/** Extension of the montage project files. */
export const MONTAGE_EXTENSION = 'edimus';
/** Montage and copies of its sources in one zip file. */
export const BUNDLE_EXTENSION = 'edimuspack';
/**
 * 2: volume envelopes on the clips (in source time) and a single volume per track; 3: effects per track; 4: markers,
 * track pan and locked clips; 5: audio input of a track; 6: MIDI tracks (instrument) and MIDI clips;
 * 7: structure track (chart clips); 8: piano, with its pedal; 9: trumpet; 10: sequences (route tracks), tracks in any order;
 * 11: takes (several recordings of a passage on a track, one heard); 12: master channel (volume and effects of the mix);
 * 13: muted clips; 14: trombone and sax; 15: lead sheet and key of the sections, notes tied between clips;
 * 16: groups of clips; 17: parametric equalizer; 18: sound of the instruments (attack, release, dynamics).
 */
export const MONTAGE_VERSION = 19;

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
  /** Muted by the user: it stays in place but is not heard (playback and export). */
  muted?: boolean;
  /** One of the takes of the same passage, recorded again on the track (see takes.ts); none = a plain clip. */
  take?: ClipTake;
  /** Id shared by the clips of a group (see groups.ts): selected, moved and copied as one; none = not grouped. */
  group?: string;
}

/**
 * Place of an audio clip among the takes of a passage: the takes of a group overlap on their track and only the
 * active one plays; the others stay silent, drawn small under it.
 */
export interface ClipTake {
  /** Id shared by the takes of the passage (on one track). */
  group: string;
  /** Number of the take in its group, from 1, never changed: the one people remember ("take 3"). */
  n: number;
  /** The take that plays: exactly one per group. */
  active?: boolean;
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
  /**
   * Tied to the clip that follows on the track, for a note lasting up to the end of its clip: when that clip begins
   * with the same note the two sound as one (see `resolveTies`), else the tie has no effect.
   */
  tie?: boolean;
}

/**
 * A press of the sustain pedal, in beats from the start of the clip: the notes released while it is down sound
 * until it comes up. A press starting where another ends is a change of pedal.
 */
export interface PedalSpan {
  beat: number;
  len: number;
}

/** Kinds of virtual instrument. */
export type InstrumentType = 'drums' | 'bass' | 'piano' | 'trumpet' | 'trombone' | 'sax';
export const INSTRUMENT_TYPES: readonly InstrumentType[] = ['drums', 'bass', 'piano', 'trumpet', 'trombone', 'sax'];

/** Virtual instrument of a MIDI track. */
export interface Instrument {
  type: InstrumentType;
  /** Id of the kit of samples (folder in public/instruments/<type>). */
  kit: string;
  /** How the track plays the kit; absent: as the kit is. */
  sound?: InstrumentSound;
}

/** Changes a track makes to the sound of its kit (see sound.ts); a value absent is the one of the kit. The attack and the release are for the pitched kits. */
export interface InstrumentSound {
  /** -1..1: below 0 the notes fade in (softer), above 0 their beginning stands out; 0 as recorded. */
  attack?: number;
  /** Fade (s) of a note when it ends. */
  release?: number;
  /** 0..2: how much the velocities count: 0 all the same, 1 as written, 2 twice as far from the middle one. */
  dynamics?: number;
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
  /** Sustain pedal of a piano (the other instruments ignore it): sorted, inside the clip, never overlapping. */
  pedal?: PedalSpan[];
  /** 0..1: delays the off-beat sixteenths (0 straight, 1 triplet feel). */
  swing?: number;
  /** 0..1: small changes of timing and velocity, the same at every playback (seeded by the id). */
  humanize?: number;
  /**
   * Only in a montage unrolled along a sequence (see `unroll`), never saved: the beats played, when the route
   * enters or leaves in the middle of the clip. The notes are all there, so their humanize stays the same.
   */
  played?: { from: number; to: number };
  /** See `Clip.locked`. */
  locked?: boolean;
  /** See `Clip.muted`. */
  muted?: boolean;
  /** See `Clip.group`. */
  group?: string;
}

/** A chord of a chart clip. */
export interface ChartChord {
  /** Position from the start of the clip, in beats (whole). */
  beat: number;
  /** Symbol as written (`Bm9`, `F#7(b13)`, `N.C.`). */
  symbol: string;
}

/** A remark on a bar of a chart clip (one per bar). */
export interface ChartNote {
  /** Bar of the clip, from 0. */
  bar: number;
  text: string;
}

/**
 * A section of the piece (intro, A, B…) with its chords and remarks: written, never played. The grid is its own,
 * copied from a clip when the section is made: bars × beatsPerBar at `bpm` from `start`, or the bar lines in
 * `barStarts` when that clip had a variable tempo.
 */
export interface ChartClip {
  kind: 'chart';
  id: string;
  /** Name of the section (may be empty). */
  name: string;
  /** Position on the timeline (s): always a downbeat. */
  start: number;
  bpm: number;
  beatsPerBar: number;
  /** See `MidiClip.beatUnit`. */
  beatUnit?: 8;
  /** Length in bars (whole). */
  bars: number;
  /**
   * Bar lines of a variable tempo, in seconds from `start` (the first is 0). They may go on after the last bar, so
   * that a section made longer, or the one after it, still follows the same grid; past them the last bar repeats.
   */
  barStarts?: number[];
  /** Key of its own (`Bb`, `F#m`, see keys.ts), for the lead sheet; absent: the one of the piece. */
  key?: string;
  /** Sorted by beat, one per beat. A bar has no chords or a chord on its first beat. */
  chords: ChartChord[];
  /** Remarks, sorted by bar. */
  notes?: ChartNote[];
  /** See `Clip.locked`. */
  locked?: boolean;
}

/** A clip of a track: audio (a portion of a source), MIDI (notes for the instrument of the track) or chart (a section of the structure). */
export type TrackClip = Clip | MidiClip | ChartClip;

export const isMidiClip = (clip: TrackClip): clip is MidiClip => (clip as MidiClip).kind === 'midi';
export const isChartClip = (clip: TrackClip): clip is ChartClip => (clip as ChartClip).kind === 'chart';
export const isAudioClip = (clip: TrackClip): clip is Clip => !isMidiClip(clip) && !isChartClip(clip);
/** Kind of the track a clip belongs on. */
export const clipKind = (clip: TrackClip): TrackKind => (isAudioClip(clip) ? 'audio' : clip.kind);

/** Audio clips of a track (none on a MIDI track nor on the structure track). */
export const audioClips = (track: Track): Clip[] => track.clips.filter(isAudioClip);

/** False for a take that is not the active one of its group: it stays silent. */
export const isHeard = (clip: Clip) => !clip.take || !!clip.take.active;

/** Audio clips of a track that play: the silent takes left out. */
export const heardClips = (track: Track): Clip[] => audioClips(track).filter(isHeard);

/** Audio clips of a track that sound: the heard ones not muted by the user. */
export const soundingClips = (track: Track): Clip[] => heardClips(track).filter((c) => !c.muted);

/** Clips that can be muted: those that play sound (audio and MIDI, not the sections of the structure). */
export const canMute = (clip: TrackClip): clip is Clip | MidiClip => !isChartClip(clip);

/** Denominator of the meter of a MIDI clip (or of a section). */
export const beatUnit = (clip: { beatUnit?: 4 | 8 }): 4 | 8 => clip.beatUnit ?? 4;

/** Compound meters (6/8, 9/8, 12/8): the eighths go in groups of three. */
export const isCompound = (clip: { beatsPerBar: number; beatUnit?: 4 | 8 }) => beatUnit(clip) === 8 && clip.beatsPerBar % 3 === 0 && clip.beatsPerBar > 3;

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

/**
 * Kind of a track: audio clips, notes for an instrument, the structure of the piece (written, never played), or a
 * sequence: the order its sections are played in.
 */
export type TrackKind = 'audio' | 'midi' | 'chart' | 'route';

export interface Track {
  id: string;
  name: string;
  /** Kind of track; none = 'audio'. */
  kind?: TrackKind;
  /** Instrument of a MIDI track. */
  instrument?: Instrument;
  /** Clips of the kind of the track (none on a sequence). */
  clips: TrackClip[];
  /** Sequence: the sections of the structure (ids) in the order they are played (see route.ts). */
  route?: string[];
  /** Group of tracks it is in (id, see `TrackGroup`); none = on its own. */
  group?: string;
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

/** Tracks shown together (their `group`), with a mute, a solo and a volume in common (see track-groups.ts). */
export interface TrackGroup {
  id: string;
  name: string;
  muted?: boolean;
  solo?: boolean;
  /** Linear gain on top of the volume of each track, up to MAX_GAIN; default 1. */
  volume?: number;
}

export const trackKind = (track: Pick<Track, 'kind'>): TrackKind => track.kind ?? 'audio';
export const isMidiTrack = (track: Track) => track.kind === 'midi';
/** The structure track: sections, chords and remarks. One per montage, never in the mix. */
export const isChartTrack = (track: Track) => track.kind === 'chart';
/** A sequence: a route along the sections of the structure (any number per montage). */
export const isRouteTrack = (track: Track) => track.kind === 'route';
/** Tracks with a sound: the structure and the sequences are only written. */
export const isSoundTrack = (track: Track) => !isChartTrack(track) && !isRouteTrack(track);

/** Volume of a track, or of a group, of its own (linear gain). */
export const trackVolume = (track: Pick<Track, 'volume'>) => track.volume ?? 1;

/** The group a track is in, if any. */
export const trackGroupOf = (montage: Montage, track: Track): TrackGroup | undefined => (track.group ? montage.trackGroups?.find((g) => g.id === track.group) : undefined);

/** Volume a track has in the mix (linear gain): its own times the one of its group. */
export const mixVolume = (montage: Montage, track: Track) => trackVolume(track) * (trackGroupOf(montage, track)?.volume ?? 1);

/** Stereo position of a track (-1 left, 0 centre, 1 right). */
export const trackPan = (track: Track) => Math.max(-1, Math.min(1, track.pan ?? 0));

/**
 * Tracks heard in the mix: not muted, on their own or with their group, and, when some track or group is soloed, soloed
 * in either way (never the structure nor the sequences).
 */
export function audibleTracks(montage: Montage): Track[] {
  const tracks = montage.tracks.filter(isSoundTrack).map((track) => ({ track, group: trackGroupOf(montage, track) }));
  const soloing = tracks.some(({ track, group }) => track.solo || group?.solo);
  return tracks.filter(({ track, group }) => !track.muted && !group?.muted && (!soloing || track.solo || group?.solo)).map(({ track }) => track);
}

/** Non-destructive montage: tracks composed from references to the original files. */
export interface Montage {
  version: number;
  /**
   * Title given by the user, only in the file and only when it is not the file name (see
   * `MontageService.title`: the montage being edited never has it, or an undo would take it back).
   */
  title?: string;
  /**
   * Sequence being followed when it was saved (id of its track), absent for the normal play mode. Only in the file, like
   * the title (see `MontageService.playedRoute`): choosing how to listen is not an edit.
   */
  playedRoute?: string;
  /** Groups of tracks shown closed (ids), absent when none. Only in the file, like `playedRoute` (see `MontageService.closedGroups`). */
  closedGroups?: string[];
  /** Output channels of the mixdown. */
  channels: 1 | 2;
  sources: AudioSource[];
  tracks: Track[];
  /** Groups of tracks (none when absent). */
  trackGroups?: TrackGroup[];
  /** Named points of the timeline set by the user, to find passages again (none when absent). */
  markers?: Marker[];
  /** Master channel: the sum of the tracks goes through it (none = unity gain, no effects). */
  master?: MasterChannel;
  /** Choices for the lead sheet (none = never made). */
  leadSheet?: LeadSheet;
}

/** Parts of the lead sheet: in concert pitch, for the instruments in B♭ and in E♭, in bass clef, for the piano (all its notes, on two staves), for the drums (their hits, or form and chords only with rhythm slashes). */
export type LeadSheetPart = 'piano' | 'C' | 'Bb' | 'Eb' | 'bass' | 'drums' | 'slashes';
export const LEAD_SHEET_PARTS: readonly LeadSheetPart[] = ['piano', 'C', 'Bb', 'Eb', 'bass', 'drums', 'slashes'];

/** What the montage does not know of its lead sheet (see docs/leadsheet.md). A track no longer there counts as absent. */
export interface LeadSheet {
  composer?: string;
  style?: string;
  /** Key of the sections without one of their own (`Bb`, `Gm`), in concert pitch; absent: worked out from the chords. */
  key?: string;
  /** Sequence giving the form; absent: the sections in time order. */
  routeTrackId?: string;
  /** The ones to save; none until they are chosen. */
  sheets: LeadSheetItem[];
}

/** The lead sheet of a track. */
export interface LeadSheetItem {
  /** MIDI track of the player; absent: chords only. */
  trackId?: string;
  part: LeadSheetPart;
}

/** Master channel: effects applied in order to the sum of the tracks, then the volume, before the listening volume. */
export interface MasterChannel {
  /** Linear gain, up to MAX_GAIN; default 1. */
  volume?: number;
  effects?: TrackEffect[];
}

/**
 * Id the master channel goes by where a track id is expected (effect edits, side panel, meters, MCP): never the id
 * of a track (those are UUIDs).
 */
export const MASTER_ID = 'master';

/** Volume of the master channel (linear gain). */
export const masterVolume = (montage: Montage) => montage.master?.volume ?? 1;

/** Montage with a master channel changed: an empty one is dropped (the file stays as before). */
export function withMaster(montage: Montage, master: MasterChannel): Montage {
  const { master: _, ...rest } = montage;
  const clean: MasterChannel = {
    ...(master.volume !== undefined && master.volume !== 1 ? { volume: master.volume } : {}),
    ...(master.effects?.length ? { effects: master.effects } : {}),
  };
  return clean.volume !== undefined || clean.effects ? { ...rest, master: clean } : rest;
}

/** Highest volume of the master channel (dB), as for a track. */
export const MAX_MASTER_DB = 6;
/** Lowest of the fader (dB), as for a track. */
export const MIN_MASTER_DB = -30;

/** Montage with the master volume set in dB (kept within the range of the fader). */
export function withMasterVolume(montage: Montage, db: number): Montage {
  const clamped = Math.max(MIN_MASTER_DB, Math.min(MAX_MASTER_DB, db));
  return withMaster(montage, { ...montage.master, volume: clamped === 0 ? undefined : Math.pow(10, clamped / 20) });
}

/** Master volume in dB, rounded to half a dB. */
export const masterVolumeDb = (montage: Montage) => {
  const volume = masterVolume(montage);
  return volume <= 0 ? MIN_MASTER_DB : Math.max(MIN_MASTER_DB, Math.round(40 * Math.log10(volume)) / 2);
};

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
