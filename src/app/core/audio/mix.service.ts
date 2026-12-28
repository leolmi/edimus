import { Injectable, computed, inject } from '@angular/core';
import { EffectChain, EffectSpectrum } from '../effects/effect-nodes';
import { TrackEffect, effectsTail } from '../effects/effects';
import { LoadedKit, InstrumentService } from '../instruments/instrument.service';
import { kitVoice, velocityLayer } from '../instruments/kit';
import { AttackShape, DEFAULT_RELEASE, attackShape, automateNote, playedVelocity } from '../instruments/sound';
import { midiHits, resolveTies } from '../montage/midi';
import { automate, clipEnvelopeOnTimeline, clipGainAt } from '../montage/envelope';
import {
  Clip,
  Montage,
  Track,
  TrackClip,
  audibleTracks,
  audioClips,
  clipRate,
  isAudioClip,
  soundingClips,
  isMidiClip,
  isMidiTrack,
  isProcessed,
  trackPan,
  mixVolume,
  beatUnit,
  masterVolume,
} from '../montage/montage.model';
import { MontageService } from '../montage/montage.service';
import { TimelineService } from '../timeline/timeline.service';
import { AudioLibraryService } from './audio-library.service';
import { ProcessedAudioService } from './processed-audio.service';
import { TempoService } from './tempo.service';

/** Level under which the mix counts as silence (-60 dBFS). */
const SILENCE = 0.001;
/** Length of the blocks scanned for the audible span (10 ms). */
const BLOCK = 0.01;

/** Span of the mix that is heard, in timeline seconds. */
export interface AudibleRange {
  start: number;
  end: number;
}

/** Tempo the echoes follow when the track has none. */
const DEFAULT_BPM = 120;

/** Nodes of a track in a scheduled mix, changed live (volume, pan, effect values). */
interface ScheduledTrack {
  volume: GainNode;
  pan: Balance;
  effects: EffectChain;
  /** Tempo its echoes follow. */
  bpm: number;
}

/** Gains of the two sides for a pan: the side the track moves away from is lowered (-3 dB at half way), the other stays. */
function sideGains(pan: number): [number, number] {
  const away = Math.cos((Math.abs(pan) * Math.PI) / 2);
  return pan < 0 ? [1, away] : [away, 1];
}

/**
 * Pan as a balance of the two sides: always stereo (a mono track is spread on both sides first),
 * the centre leaves the sound as it is and no side is ever raised. A StereoPannerNode would move
 * a side into the other, up to +6 dB on a full side.
 */
class Balance {
  readonly input: GainNode;
  readonly output: ChannelMergerNode;
  private readonly sides: GainNode[];

  constructor(ctx: BaseAudioContext, pan: number) {
    this.input = new GainNode(ctx, { channelCount: 2, channelCountMode: 'explicit' });
    const splitter = ctx.createChannelSplitter(2);
    this.output = ctx.createChannelMerger(2);
    this.input.connect(splitter);
    this.sides = sideGains(pan).map((gain, channel) => {
      const side = new GainNode(ctx, { gain });
      splitter.connect(side, channel);
      side.connect(this.output, 0, channel);
      return side;
    });
  }

  set(pan: number): void {
    sideGains(pan).forEach((gain, i) => this.sides[i].gain.setTargetAtTime(gain, this.input.context.currentTime, 0.015));
  }

  disconnect(): void {
    this.input.disconnect();
    this.output.disconnect();
    for (const side of this.sides) side.disconnect();
  }
}

/** How far ahead (s) the hits of the MIDI tracks are scheduled during the playback (see `MixService.pump`). */
export const MIDI_LOOKAHEAD = 1.5;
/** Time constant (s) of the fade of a voice cut by a choke (silent within ~0.1 s). */
const CHOKE_FADE = 0.02;

/**
 * A hit of an instrument ready to be scheduled: montage time, sample, gain and speed of the sample (pitched
 * kits); a held note has the montage time it is released at and the fade then.
 */
interface PreparedHit {
  time: number;
  buffer: AudioBuffer;
  gain: number;
  rate: number;
  /** Stretch of the sample (s) repeated until `end`. */
  loop?: { start: number; end: number };
  end?: number;
  release?: number;
  /** Attack of the track, when not the one of the sample. */
  attack?: AttackShape;
  group?: string;
  chokes?: string[];
}

/** Hits of a MIDI track still to schedule, and the voices sounding that a choke may cut. */
interface MidiSchedule {
  input: AudioNode;
  /** The track as scheduled (on a sequence, unrolled) and the span of its hits, to prepare them again with another sound. */
  track: Track;
  from: number;
  until: number;
  hits: PreparedHit[];
  next: number;
  ringing: { group: string; gain: GainNode; start: number; end: number }[];
}

/** Nodes of a scheduled mix, to stop and release them. */
export interface ScheduledMix {
  sources: AudioBufferSourceNode[];
  gains: GainNode[];
  tracks: Map<string, ScheduledTrack>;
  /** MIDI tracks, scheduled a little at a time in the playback. */
  midi: MidiSchedule[];
  /** Montage time `from` played at context time `when`, up to `until`. */
  from: number;
  when: number;
  until: number;
  context: BaseAudioContext;
}

/**
 * Hits of the MIDI clips of a track in `[from, until)`, with their samples (none when the kit is not loaded).
 * A pitched kit plays one note at a time, like a bass line or a trumpet: a note ends at its length or when a later one
 * starts (notes struck together, a chord, ring together). In a polyphonic one (piano) every note lasts its
 * length, or until the pedal comes up, cut only by the same note struck again. The sound of the track (attack, release,
 * dynamics) never changes which hits there are nor their order.
 */
function prepareHits(track: Track, kit: LoadedKit, from: number, until: number): PreparedHit[] {
  const hits: (PreparedHit & { note: number; duration?: number })[] = [];
  const clips = track.clips.filter(isMidiClip).filter((c) => !c.muted);
  const sound = track.instrument?.sound;
  const ties = kit.kit.pitched ? resolveTies(clips, kit.kit.polyphonic) : undefined;
  for (const clip of clips) {
    for (const hit of midiHits(clip, from, until, kit.kit.polyphonic, ties?.get(clip))) {
      const voice = kitVoice(kit.kit, hit.note);
      if (!voice) continue;
      const { layer, gainDb } = velocityLayer(voice.piece, playedVelocity(hit.vel, sound));
      const buffer = kit.samples.get(layer.samples[hit.index % layer.samples.length]);
      if (!buffer) continue;
      // a loop needs an end to stop at, and to fit in the sample
      const loop = layer.loop && hit.duration !== undefined && layer.loop.start < layer.loop.end && layer.loop.end <= buffer.duration ? layer.loop : undefined;
      hits.push({ time: hit.time, note: hit.note, loop, buffer, gain: 10 ** (gainDb / 20), rate: voice.rate, duration: hit.duration, group: voice.piece.group, chokes: voice.piece.chokes });
    }
  }
  hits.sort((a, b) => a.time - b.time);
  if (!kit.kit.pitched) return hits;
  const kitRelease = kit.kit.release ?? DEFAULT_RELEASE;
  const ownRelease = sound?.release ?? kitRelease;
  const attack = attackShape(sound);
  return hits.map((h, i) => {
    let end = h.time + (h.duration ?? Infinity);
    let release = ownRelease;
    for (let j = i + 1; j < hits.length && hits[j].time < end + release; j++) {
      const next = hits[j];
      if (next.time <= h.time + 1e-4 || (kit.kit.polyphonic && next.note !== h.note)) continue;
      end = Math.min(end, next.time);
      // one note at a time: a long release of the track gives way to the next note, as fast as the kit does
      release = Math.min(release, next.time - end + kitRelease);
      break;
    }
    const { duration: _, note: __, ...hit } = h;
    return { ...hit, attack, ...(Number.isFinite(end) ? { end, release } : {}) };
  });
}

/** Montage time a hit stops sounding. */
const soundEnd = (h: PreparedHit) => Math.min(h.loop ? Infinity : h.time + h.buffer.duration / h.rate, h.end === undefined ? Infinity : h.end + (h.release ?? 0));

/** Where the last of some hits stops sounding (0 when none). */
const lastSound = (hits: readonly PreparedHit[]) => hits.reduce((end, h) => Math.max(end, soundEnd(h)), 0);

/** Where to start a sample `played` seconds (of the sample) after its attack: inside its loop once past the end of it. */
const sampleOffset = (played: number, loop: PreparedHit['loop']) =>
  loop && played >= loop.end ? loop.start + ((played - loop.start) % (loop.end - loop.start)) : played;

/** Longest sound of a kit (s): how long a hit may still sound after it was struck (pitched kits play their samples up to a fifth slower); a looped note as long as it is held. */
const longestSample = (kit: LoadedKit) =>
  Object.values(kit.kit.notes).some((p) => p.layers.some((l) => l.loop)) ? Infinity : Math.max(0, ...[...kit.samples.values()].map((b) => b.duration)) * (kit.kit.pitched ? 1.5 : 1);

const sameChain = (a: readonly TrackEffect[] = [], b: readonly TrackEffect[] = []) =>
  a.length === b.length && a.every((e, i) => e.id === b[i].id && e.type === b[i].type);

/**
 * True when `b` differs from `a` only in what a scheduled mix changes live (volumes of tracks, groups and master,
 * values and bypass of the effects, sound of the instruments): no need to schedule it again.
 */
export function differsOnlyLive(a: Montage, b: Montage): boolean {
  if (a.sources !== b.sources || a.channels !== b.channels || a.tracks.length !== b.tracks.length) return false;
  if (!sameChain(a.master?.effects, b.master?.effects)) return false;
  // mute and solo, of the tracks and of their groups
  const heard = audibleTracks(a);
  const after = audibleTracks(b);
  if (heard.length !== after.length || heard.some((t, i) => t.id !== after[i].id)) return false;
  return a.tracks.every((t, i) => {
    const u = b.tracks[i];
    return t.id === u.id && t.clips === u.clips && t.instrument?.type === u.instrument?.type && t.instrument?.kit === u.instrument?.kit && t.route === u.route && sameChain(t.effects, u.effects);
  });
}

/**
 * Builds the audio graph of the montage on a context: for each audible track, one buffer source
 * per clip (through a gain automated by the clip's envelope when it has one) into the chain of
 * its effects, then a gain node with its volume and the balance of its pan. Used by both the live
 * playback and the offline render of the export, so they sound the same.
 */
@Injectable({ providedIn: 'root' })
export class MixService {
  private readonly montages = inject(MontageService);
  private readonly library = inject(AudioLibraryService);
  private readonly timeline = inject(TimelineService);
  private readonly processed = inject(ProcessedAudioService);
  private readonly tempos = inject(TempoService);
  private readonly instruments = inject(InstrumentService);

  /**
   * Schedules the montage from montage time `from` (up to `until`, default the end), played at
   * context time `when`. `tap` gives, per track, a node that also receives its output (the
   * level meters of the playback). `montage`: the one to play instead of the current one (unrolled along a sequence);
   * its times are the ones of `from` and `until`.
   */
  schedule(
    ctx: BaseAudioContext,
    destination: AudioNode,
    from: number,
    when: number,
    until = Infinity,
    tap?: (trackId: string) => AudioNode | undefined,
    montage = this.montages.montage(),
  ): ScheduledMix {
    const mix: ScheduledMix = { sources: [], gains: [], tracks: new Map(), midi: [], from, when, until, context: ctx };
    for (const track of audibleTracks(montage)) {
      const pan = new Balance(ctx, trackPan(track));
      pan.output.connect(destination);
      const meter = tap?.(track.id);
      if (meter) pan.output.connect(meter);
      const volume = ctx.createGain();
      volume.connect(pan.input);
      volume.gain.value = mixVolume(montage, track);
      mix.gains.push(volume);
      const bpm = this.trackBpm(track);
      const effects = new EffectChain(ctx, track.effects ?? [], bpm);
      effects.output.connect(volume);
      mix.tracks.set(track.id, { volume, pan, effects, bpm });
      const input = effects.input;
      if (isMidiTrack(track)) {
        const kit = track.instrument && this.instruments.ready(track.instrument);
        // the hits struck a little before `from` still sound
        if (kit) {
          const since = from - longestSample(kit);
          mix.midi.push({ input, track, from: since, until, hits: prepareHits(track, kit, since, until), next: 0, ringing: [] });
        }
        continue;
      }
      for (const clip of soundingClips(track)) {
        const buffer = this.bufferOf(clip);
        const length = this.timeline.clipLength(clip);
        if (!buffer || clip.start + length <= from || clip.start >= until) continue;
        const node = ctx.createBufferSource();
        node.buffer = buffer;
        if (clip.envelope?.length) {
          // the fades of the clip, on its own gain
          const fades = ctx.createGain();
          automate(fades.gain, clipEnvelopeOnTimeline(clip), from, when);
          fades.connect(input);
          mix.gains.push(fades);
          node.connect(fades);
        } else {
          node.connect(input);
        }
        const delay = Math.max(0, clip.start - from);
        const skip = Math.max(0, from - clip.start);
        const play = Math.min(length, until - clip.start) - skip;
        // processed clips play their portion of the rendered source (rendered time = source time / rate)
        node.start(when + delay, clip.offset / clipRate(clip) + skip, play);
        mix.sources.push(node);
      }
    }
    // offline: all at once; live: the first stretch, the rest from `pump`
    this.pump(mix, ctx instanceof OfflineAudioContext ? Infinity : when + MIDI_LOOKAHEAD);
    return mix;
  }

  /**
   * The live input of a track heard as the track sounds (its effects, volume and pan), at the listening volume
   * `level`: what is played while recording. `input`: the channels of the track (one is heard on both sides).
   */
  monitor(ctx: BaseAudioContext, input: AudioNode, track: Track, level: number): void {
    const effects = new EffectChain(ctx, track.effects ?? [], this.trackBpm(track));
    const volume = new GainNode(ctx, { gain: mixVolume(this.montages.montage(), track) });
    const pan = new Balance(ctx, trackPan(track));
    const listening = new GainNode(ctx, { gain: level });
    input.connect(effects.input);
    effects.output.connect(volume);
    volume.connect(pan.input);
    pan.output.connect(listening);
    listening.connect(ctx.destination);
  }

  /** Schedules the hits of the MIDI tracks of a mix up to context time `horizon`. */
  pump(mix: ScheduledMix, horizon: number): void {
    const ctx = mix.context;
    const stopAt = mix.when + (mix.until - mix.from);
    for (const track of mix.midi) {
      while (track.next < track.hits.length) {
        const hit = track.hits[track.next];
        const at = mix.when + (hit.time - mix.from);
        if (at >= horizon) break;
        track.next++;
        // struck before the start of the playback: its tail from where it is
        const skip = Math.max(0, mix.when - at);
        if (at + (soundEnd(hit) - hit.time) <= mix.when) continue;
        const start = Math.max(at, mix.when);
        if (hit.chokes) {
          for (const voice of track.ringing) {
            if (voice.end > start && voice.start < start + 1e-4 && hit.chokes.includes(voice.group)) {
              voice.gain.gain.setTargetAtTime(0, start, CHOKE_FADE);
            }
          }
          track.ringing = track.ringing.filter((v) => v.end > start);
        }
        const node = new AudioBufferSourceNode(ctx, { buffer: hit.buffer, playbackRate: hit.rate });
        const gain = new GainNode(ctx);
        if (hit.loop) {
          node.loop = true;
          node.loopStart = hit.loop.start;
          node.loopEnd = hit.loop.end;
        }
        node.connect(gain);
        gain.connect(track.input);
        // the offset is in the time of the buffer, played `rate` times faster
        node.start(start, sampleOffset(skip * hit.rate, hit.loop));
        // a held note is released at its end with a fade
        const release = hit.release ?? 0;
        const off = hit.end === undefined ? undefined : Math.max(start, at + (hit.end - hit.time));
        automateNote(gain.gain, hit.gain, at, start, hit.attack, off, release);
        const stop = off === undefined ? stopAt : Math.min(stopAt, off + release);
        if (Number.isFinite(stop)) node.stop(stop);
        mix.sources.push(node);
        mix.gains.push(gain);
        if (hit.group) track.ringing.push({ group: hit.group, gain, start, end: start + hit.buffer.duration - skip });
      }
    }
  }

  /**
   * Renders the mix offline from montage time `from`, for `duration` seconds: the same sound as the playback, as
   * a single buffer (export, base of a recording). `montage`: see `schedule`.
   */
  async render(
    from: number,
    duration: number,
    channels: number,
    sampleRate: number,
    onProgress?: (fraction: number) => void,
    montage = this.montages.montage(),
  ): Promise<AudioBuffer> {
    const ctx = new OfflineAudioContext({ numberOfChannels: channels, length: Math.max(1, Math.ceil(duration * sampleRate)), sampleRate });
    this.scheduleMastered(ctx, from, montage);
    const timer = onProgress && setInterval(() => onProgress(Math.min(1, ctx.currentTime / duration)), 200);
    return ctx.startRendering().finally(() => clearInterval(timer));
  }

  /** Master channel of `montage` on a context: the tracks go into its `input`, its `output` is the mix. */
  masterStrip(ctx: BaseAudioContext, montage = this.montages.montage()): MasterStrip {
    return new MasterStrip(ctx, montage, this.masterBpm(montage));
  }

  /** The whole mix offline from montage time `from`, through the master channel, to the destination of `ctx`. */
  scheduleMastered(ctx: OfflineAudioContext, from: number, montage = this.montages.montage()): void {
    const master = this.masterStrip(ctx, montage);
    master.output.connect(ctx.destination);
    this.schedule(ctx, master.input, from, 0, Infinity, undefined, montage);
  }

  /** Tempo the echoes of the master follow: the one of the track that starts first. */
  masterBpm(montage = this.montages.montage()): number {
    let first: Track | undefined;
    let start = Infinity;
    for (const track of audibleTracks(montage)) {
      for (const clip of track.clips) {
        if (clip.start < start) {
          start = clip.start;
          first = track;
        }
      }
    }
    return first ? this.trackBpm(first) : DEFAULT_BPM;
  }

  /** Applies to a scheduled mix the live changes of `montage` (see `differsOnlyLive`). */
  update(mix: ScheduledMix, montage: Montage): void {
    for (const track of audibleTracks(montage)) {
      const scheduled = mix.tracks.get(track.id);
      if (!scheduled) continue;
      scheduled.volume.gain.setTargetAtTime(mixVolume(montage, track), scheduled.volume.context.currentTime, 0.015);
      scheduled.pan.set(trackPan(track));
      scheduled.effects.update(track.effects ?? [], scheduled.bpm);
      // the notes not scheduled yet take the new sound: the same hits in the same order, so `next` stays good
      const midi = mix.midi.find((m) => m.track.id === track.id);
      const kit = track.instrument && this.instruments.ready(track.instrument);
      if (!midi || !kit || midi.track.instrument === track.instrument) continue;
      midi.track = { ...midi.track, instrument: track.instrument };
      midi.hits = prepareHits(midi.track, kit, midi.from, midi.until);
    }
  }

  /**
   * Seconds the audible tracks keep sounding after the end of the montage: the effects, and the
   * hits of the instruments struck near the end. `montage`: the one played, with its `end` (see `schedule`).
   */
  tail(montage = this.montages.montage(), end = this.timeline.duration()): number {
    const tracks = Math.max(
      0,
      ...audibleTracks(montage).map((t) => effectsTail(t.effects, this.trackBpm(t)) + Math.max(0, this.midiEnd(t) - end)),
    );
    // the echoes and reverbs of the master go on after the last sound of the tracks
    return tracks + effectsTail(montage.master?.effects, this.masterBpm(montage));
  }

  /** End of the last hit of a MIDI track sounding (montage time); 0 when none or the kit is not loaded. */
  private midiEnd(track: Track): number {
    const kit = isMidiTrack(track) && track.instrument && this.instruments.ready(track.instrument);
    return kit ? lastSound(prepareHits(track, kit, -Infinity, Infinity)) : 0;
  }

  /** Tempo the echoes of a track follow: the one heard in its first clip. */
  trackBpm(track: Track): number {
    const first = track.clips.reduce<TrackClip | undefined>((a, c) => (!a || c.start < a.start ? c : a), undefined);
    // in x/8 the bpm of a clip counts eighths: the echoes want quarters
    if (first && isMidiClip(first)) return (first.bpm * 4) / beatUnit(first);
    return (first && isAudioClip(first) && this.tempos.clipBpm(first)) || DEFAULT_BPM;
  }

  /**
   * Span of the mix that is heard: from the first to the last 10 ms block above -60 dBFS of the
   * audible clips, envelopes and track volumes included (the leading and trailing silences
   * left out, as a trim would). Null when nothing is heard or some audio is not ready yet.
   */
  readonly audibleRange = computed<AudibleRange | null>(() => {
    const montage = this.montages.montage();
    const tracks = audibleTracks(montage);
    let start = Infinity;
    let end = -Infinity;
    for (const track of tracks) {
      if (isMidiTrack(track)) {
        // the hits as struck: the level of the samples is not scanned
        const kit = track.instrument && this.instruments.ready(track.instrument);
        if (!kit) {
          if (track.clips.length) return null;
          continue;
        }
        const hits = prepareHits(track, kit, -Infinity, Infinity);
        if (!hits.length || mixVolume(montage, track) <= 0) continue;
        start = Math.min(start, hits[0].time);
        end = Math.max(end, lastSound(hits));
        continue;
      }
      for (const clip of soundingClips(track)) {
        const buffer = this.bufferOf(clip);
        if (!buffer) return null;
        const length = this.timeline.clipLength(clip);
        const level = (t: number) => this.blockPeak(buffer, clip, t) * mixVolume(montage, track) * clipGainAt(clip, t + BLOCK / 2);
        // from each end towards the middle, stopping where another clip already did better
        for (let t = clip.start; t < Math.min(clip.start + length, start); t += BLOCK) {
          if (level(t) >= SILENCE) {
            start = t;
            break;
          }
        }
        for (let t = clip.start + length - BLOCK; t >= clip.start && t + BLOCK > end; t -= BLOCK) {
          if (level(t) >= SILENCE) {
            end = Math.min(clip.start + length, t + BLOCK);
            break;
          }
        }
      }
    }
    return end > start ? { start, end } : null;
  });

  /** Peak of the samples of a clip in the block starting at timeline time `t`. */
  private blockPeak(buffer: AudioBuffer, clip: Clip, t: number): number {
    // position in the buffer as played (see schedule): rendered time for processed clips
    const from = Math.max(0, Math.floor((clip.offset / clipRate(clip) + t - clip.start) * buffer.sampleRate));
    const to = Math.min(buffer.length, from + Math.ceil(BLOCK * buffer.sampleRate));
    let peak = 0;
    for (let c = 0; c < buffer.numberOfChannels; c++) {
      const data = buffer.getChannelData(c);
      for (let i = from; i < to; i++) {
        const v = Math.abs(data[i]);
        if (v > peak) peak = v;
      }
    }
    return peak;
  }

  /** True when every clip has its audio ready (decoded, and rendered when processed; the kit of its instrument loaded). */
  isComplete(): boolean {
    return this.montages
      .montage()
      .tracks.every((t) =>
        isMidiTrack(t)
          ? !t.clips.length || !t.instrument || !!this.instruments.ready(t.instrument)
          : soundingClips(t).every((c) => this.bufferOf(c) !== undefined),
      );
  }

  /** Highest sample rate among the sources and the kits used (the natural rate of the mixdown). */
  sampleRate(): number {
    const montage = this.montages.montage();
    const kits = montage.tracks.flatMap((t) => (isMidiTrack(t) && t.instrument ? [this.instruments.ready(t.instrument)?.kit.sampleRate ?? 0] : []));
    const rates = montage.sources
      .map((s) => this.library.ready(s.id)?.buffer.sampleRate ?? 0)
      .concat(kits)
      .filter((r) => r > 0);
    return rates.length ? Math.max(...rates) : 44100;
  }

  private bufferOf(clip: Clip): AudioBuffer | undefined {
    return isProcessed(clip) ? this.processed.ready(clip)?.buffer : this.library.ready(clip.sourceId)?.buffer;
  }
}

/**
 * Master channel on a context: `input` (the sum of the tracks) through its effects, then its volume, to `output`.
 * Kept by the playback across its mixes (the passes of a loop go through the same effects); values, bypass and
 * volume change live, a different chain needs a new strip.
 */
export class MasterStrip {
  readonly input: GainNode;
  readonly output: GainNode;
  private readonly effects: EffectChain;
  /** Effects as built (ids and types), to tell when the chain must be built again. */
  private readonly chain: readonly TrackEffect[];

  constructor(ctx: BaseAudioContext, montage: Montage, private bpm: number) {
    this.chain = montage.master?.effects ?? [];
    this.effects = new EffectChain(ctx, this.chain, bpm);
    this.input = this.effects.input;
    this.output = new GainNode(ctx, { gain: masterVolume(montage) });
    this.effects.output.connect(this.output);
  }

  /** True when the effects of `montage` are the ones of this strip (only their values may differ). */
  fits(montage: Montage): boolean {
    return sameChain(this.chain, montage.master?.effects);
  }

  update(montage: Montage, bpm: number): void {
    this.bpm = bpm;
    this.output.gain.setTargetAtTime(masterVolume(montage), this.output.context.currentTime, 0.015);
    this.effects.update(montage.master?.effects ?? [], this.bpm);
  }

  reduction(effectId: string): number {
    return this.effects.reduction(effectId);
  }

  spectrum(effectId: string): EffectSpectrum | null {
    return this.effects.spectrum(effectId);
  }

  disconnect(): void {
    this.effects.disconnect();
    this.output.disconnect();
  }
}

/** Stops and disconnects the nodes of a mix. */
export function releaseMix(mix: ScheduledMix): void {
  for (const node of mix.sources) {
    try {
      node.stop();
    } catch {
      // never started
    }
    node.disconnect();
  }
  for (const gain of mix.gains) gain.disconnect();
  for (const track of mix.tracks.values()) {
    track.effects.disconnect();
    track.pan.disconnect();
  }
}

