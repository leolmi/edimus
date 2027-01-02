import { Injectable, computed, effect, inject, signal, untracked } from '@angular/core';
import { MontageService } from '../montage/montage.service';
import { RoutePlan, toMontageTime, toRouteTime } from '../montage/route';
import { RouteService } from '../route.service';
import { SettingsService } from '../settings.service';
import { TimelineService } from '../timeline/timeline.service';
import { AudioDevicesService } from './audio-devices.service';
import { AudioLibraryService } from './audio-library.service';
import { CountInService } from './count-in.service';
import { playTicks } from './metronome';
import { InstrumentService, KitRef } from '../instruments/instrument.service';
import { kitVoice, velocityLayer } from '../instruments/kit';
import { DEFAULT_RELEASE, attackShape, automateNote, playedVelocity } from '../instruments/sound';
import type { EffectSpectrum } from '../effects/effect-nodes';
import { MASTER_ID } from '../montage/montage.model';
import { MIDI_LOOKAHEAD, MasterStrip, MixService, ScheduledMix, differsOnlyLive, releaseMix } from './mix.service';
import { ProcessedAudioService } from './processed-audio.service';

/** Distance (s) from the start point within which the playhead counts as on it. */
const CUE_TOLERANCE = 0.001;
/** Shortest range (s) the loop repeats. */
const MIN_LOOP = 0.05;
/** Interval (ms) of the scheduling of the instrument hits ahead of the playback (a timer: it goes on also with the window hidden). */
const PUMP_INTERVAL = 250;
/** Samples read by a level meter (about 40 ms). */
const METER_WINDOW = 2048;
/** Wait (ms) after a change of the audio devices before reopening the context (they come in bursts). */
const RENEW_DELAY = 500;
/** Interval (ms) of the check of the output while playing (see checkOutput). */
const CHECK_INTERVAL = 2000;
/** Longest wait (ms) for a context to start running. */
const RESUME_TIMEOUT = 1000;
/** Least time (ms) between two repairs asked by the checks: a failure a repair cannot fix must not loop. */
const REPAIR_COOLDOWN = 10000;
/** Share of the audio not delivered to the device, between two checks, above which the output counts as lost. */
const MAX_FALLBACK = 0.5;
/**
 * Time (ms) without sound after which the context is closed: a silent stream can be parked by the web view (after about
 * 30 s) or by the device, and come back mute with the context still running. Kept below that.
 */
const IDLE_CLOSE = 15000;

/** Plays the montage, scheduling its mix (see MixService) on a shared AudioContext. */
@Injectable({ providedIn: 'root' })
export class PlaybackService {
  private readonly montages = inject(MontageService);
  private readonly library = inject(AudioLibraryService);
  private readonly timeline = inject(TimelineService);
  private readonly processed = inject(ProcessedAudioService);
  private readonly mixer = inject(MixService);
  private readonly settings = inject(SettingsService);
  private readonly instruments = inject(InstrumentService);
  private readonly routes = inject(RouteService);
  private readonly devices = inject(AudioDevicesService);
  private readonly countIn = inject(CountInService);

  readonly playing = signal(false);
  /** Playhead position (seconds of the montage, also while a sequence is followed: see `routeTime`). */
  readonly position = signal(0);
  /** Time of the route last reached or asked: tells the passes of a section apart. */
  private readonly routeAt = signal(0);
  /**
   * Position along the sequence followed: the playhead in the pass it is in (moved elsewhere, the first pass going
   * through it). Null when no sequence is followed or it never plays that point.
   */
  readonly routeTime = computed<number | null>(() => {
    const plan = this.routes.active();
    if (!plan) return null;
    const at = this.routeAt();
    const position = this.position();
    return at <= plan.duration && Math.abs(toMontageTime(plan, at) - position) < CUE_TOLERANCE ? at : toRouteTime(plan, position, at);
  });

  private context?: AudioContext;
  /** Time (Date.now) until which the context is kept without playing (see keepAwake). */
  private awakeUntil = 0;
  private idleTimer?: ReturnType<typeof setTimeout>;
  /** Listening volume. */
  private master?: GainNode;
  /** Sum of the tracks, into the master channel. */
  private bus?: GainNode;
  /** Master channel (effects and volume of the mix), rebuilt when its chain changes. */
  private strip?: MasterStrip;
  /** The mix out of the master channel, before the listening volume: what the master meter reads (and the export gets). */
  private busMeter?: Meter;
  /** Scheduled mixes: one, or the passes of the loop queued ahead. */
  private mixes: ScheduledMix[] = [];
  /** Context time and time played (of the montage, or of the route followed) at the start of the playback. */
  private startedAt = { context: 0, position: 0 };
  /** Silences the count-in of the running playback (the montage starts after it, at `startedAt`). */
  private stopCount?: () => void;
  /** Loop of the running playback, with the context time of the last pass scheduled. */
  private looping: { start: number; end: number; lastPassAt: number } | null = null;
  /** Sequence followed by the running playback, as it was scheduled. */
  private following: RoutePlan | null = null;
  /** Start point fixed by a click on the ruler: every stop goes back there (see stop). */
  readonly cue = signal<number | null>(null);
  /** Pass of the sequence the start point is in (a time of the route). */
  private cueAt = 0;
  private frame = 0;
  private pumpTimer?: ReturnType<typeof setInterval>;
  private checkTimer?: ReturnType<typeof setInterval>;
  private checking = false;
  /** Output device on which a context did not start or failed: left for the default until the devices or the choice change. */
  private badOutput = '';
  /** Time (Date.now) of the last repair asked by the checks of the output. */
  private lastRepair = 0;
  /** Playout statistics read by the last check, for the context they belong to. */
  private lastStats?: { ctx: AudioContext; fallback: number; total: number };

  constructor() {
    // edits or sources decoded while playing: reschedule; volumes and effect values change live
    let previous = this.montages.montage();
    effect(() => {
      const montage = this.montages.montage();
      this.library.sources();
      this.processed.renders();
      this.instruments.kits();
      untracked(() => {
        const before = previous;
        previous = montage;
        if (!this.playing()) return;
        if (montage !== before && differsOnlyLive(before, montage)) {
          for (const mix of this.mixes) this.mixer.update(mix, montage);
          this.strip?.update(montage, this.mixer.masterBpm(montage));
        } else {
          this.resume();
        }
      });
    });
    // play mode or what the loop repeats changed while playing: reschedule
    effect(() => {
      this.routes.mode();
      this.loopRange();
      untracked(() => {
        if (this.playing()) this.resume();
      });
    });
    // output device chosen in the settings: a new context on it (a context moved with setSinkId after its device
    // was missing can stay mute, and no check sees it)
    const outputId = computed(() => this.settings.audioOutput()?.id ?? '');
    effect(() => {
      outputId();
      untracked(() => {
        this.badOutput = '';
        this.renewContext();
      });
    });
    // a device plugged, unplugged or woken up can leave the context running on a dead output: open a new one
    let renewTimer: ReturnType<typeof setTimeout> | undefined;
    navigator.mediaDevices?.addEventListener('devicechange', () => {
      clearTimeout(renewTimer);
      renewTimer = setTimeout(
        () =>
          void this.devices.readPresent().then(() => {
            this.badOutput = '';
            this.renewContext();
          }),
        RENEW_DELAY,
      );
    });
    // listening volume on the master gain (short ramp to avoid clicks)
    effect(() => {
      const gain = this.settings.muted() ? 0 : this.settings.volume();
      if (this.master && this.context) this.master.gain.setTargetAtTime(gain, this.context.currentTime, 0.015);
    });
    // the view keeps the playhead reachable, also past the end of the montage
    effect(() => this.timeline.playhead.set(this.position()));
    // a new montage resets the playback
    effect(() => {
      this.montages.generation();
      untracked(() => {
        this.cue.set(null);
        this.stop();
      });
    });
  }

  toggle(): void {
    if (this.playing()) this.pause();
    else this.start();
  }

  /** Play asked by the user: after a bar of metronome, when it is on. */
  start(from?: number): void {
    this.play(from, undefined, this.settings.playCountIn());
  }

  /**
   * Starts playing from `from` (default: the playhead; from the start when it is at the end).
   * In loop, a playhead before the range plays up to it and then repeats it; past its end, it starts from the range start.
   * Along a sequence it starts in the pass of `routeAt` (a time of the route, default: the one of the playhead); from the
   * beginning of the route when the route never plays that point.
   * `count`: a bar of metronome first, with the playhead still; 'keep' goes on with the one being heard, if any.
   * Returns the time (s) before the montage starts.
   */
  play(from = this.position(), routeAt = this.routeTime() ?? this.routeAt(), count: boolean | 'keep' = false): number {
    const duration = this.timeline.duration();
    if (duration <= 0) return 0;
    const plan = this.routes.active();
    if (plan) {
      from = Math.abs(toMontageTime(plan, routeAt) - from) < CUE_TOLERANCE ? routeAt : (toRouteTime(plan, from, routeAt) ?? 0);
      if (from >= plan.duration - CUE_TOLERANCE) from = 0;
    } else if (from >= duration) from = 0;
    this.stopNodes();
    const ctx = this.audioContext();
    this.prepareMaster(ctx);
    void ctx.resume();
    const range = this.loopRange();
    // with the note editor open no lead-in: the playhead may be far from the clip being edited
    if (range && (from >= range.end || (from < range.start && this.timeline.editorSpan()))) from = range.start;
    let when = ctx.currentTime + 0.03;
    if (count === 'keep' && this.counting()) {
      when = Math.max(when, this.startedAt.context);
    } else {
      this.endCount();
      if (count === true) {
        const at = plan ? toMontageTime(plan, from) : from;
        const beats = this.countIn.beats(at);
        when += at - beats[0].time;
        this.stopCount = playTicks(ctx, this.master!, beats.map((b) => ({ at: when + b.time - at, downbeat: b.downbeat })));
      }
    }
    if (range) {
      // this pass up to the end of the range (with the lead-in, when starting before it), and the next whole one already queued
      const next = when + (range.end - from);
      this.mixes = [
        this.mixer.schedule(ctx, this.bus!, from, when, range.end, this.tap),
        this.mixer.schedule(ctx, this.bus!, range.start, next, range.end, this.tap),
      ];
      this.looping = { ...range, lastPassAt: next };
    } else if (plan) {
      this.mixes = [this.mixer.schedule(ctx, this.bus!, from, when, Infinity, this.tap, this.routes.played(plan).montage)];
    } else {
      this.mixes = [this.mixer.schedule(ctx, this.bus!, from, when, Infinity, this.tap)];
    }
    this.following = plan;
    this.startedAt = { context: when, position: from };
    this.moveTo(from);
    this.playing.set(true);
    clearInterval(this.pumpTimer);
    this.pumpTimer = setInterval(() => {
      const now = this.context?.currentTime ?? 0;
      for (const mix of this.mixes) this.mixer.pump(mix, now + MIDI_LOOKAHEAD);
    }, PUMP_INTERVAL);
    cancelAnimationFrame(this.frame);
    this.frame = requestAnimationFrame(() => this.tick());
    void this.checkOutput(ctx);
    clearInterval(this.checkTimer);
    this.checkTimer = setInterval(() => void this.checkOutput(ctx), CHECK_INTERVAL);
    return when - ctx.currentTime;
  }

  pause(): void {
    if (!this.playing()) return;
    this.moveTo(this.currentTime());
    this.halt();
  }

  /** The count-in is being heard: the montage has not started yet. */
  private counting(): boolean {
    return !!this.stopCount && !!this.context && this.context.currentTime < this.startedAt.context;
  }

  private endCount(): void {
    this.stopCount?.();
    this.stopCount = undefined;
  }

  /** Schedules the playback again from where it is (after an edit, or in another mode), not cutting the count-in. */
  private resume(): void {
    const now = this.currentTime();
    const plan = this.following;
    if (plan) this.play(toMontageTime(plan, now), now, 'keep');
    else this.play(now, undefined, 'keep');
  }

  /** Puts the playhead at a time of what is being played: the montage, or the route followed. */
  private moveTo(time: number): void {
    const plan = this.following;
    if (plan) this.routeAt.set(time);
    this.position.set(plan ? toMontageTime(plan, time) : time);
  }

  /**
   * Stops and brings the playhead back to the start of the loop, when on; else (or when it is already there) to
   * the start point; when it is already there too, the start point is dropped and the playhead goes to the start
   * of the montage.
   */
  stop(): void {
    this.halt();
    // the loop of clips has no range to click: without this there would be no way to start again from it
    const loop = this.loopRange();
    if (loop && Math.abs(this.position() - loop.start) > CUE_TOLERANCE) return this.position.set(loop.start);
    const cue = this.cue();
    if (cue !== null && Math.abs(this.position() - cue) > CUE_TOLERANCE) {
      this.position.set(cue);
      this.routeAt.set(this.cueAt);
    } else {
      this.cue.set(null);
      this.position.set(0);
      this.routeAt.set(0);
    }
  }

  /** Fixes the start point the stops go back to (`routeAt`: in which pass of the sequence). */
  setCue(time: number, routeAt = this.routeAt()): void {
    this.cue.set(Math.max(0, time));
    this.cueAt = routeAt;
  }

  /**
   * Moves the playhead, also past the end of the montage (where a recording can start); playback, if running,
   * continues from there. `routeAt`: in which pass of the sequence (default: the one it is in, when it goes through there).
   */
  seek(time: number, routeAt = this.routeTime() ?? this.routeAt()): void {
    const position = Math.max(0, time);
    if (this.playing()) return void this.play(position, routeAt);
    this.routeAt.set(routeAt);
    this.position.set(position);
  }

  /**
   * Plays one note of a kit at once (the note editor: a piece clicked or a hit put), dry, at the
   * listening volume, for `duration` seconds if given (pitched kits), with the sound of the instrument; nothing when the kit is not loaded or lacks the note.
   */
  audition(kitId: KitRef, note: number, vel: number, duration?: number): void {
    const kit = this.instruments.ready(kitId);
    const voice = kit && kitVoice(kit.kit, note);
    if (!voice) return;
    const sound = typeof kitId === 'string' ? undefined : kitId.sound;
    const { layer, gainDb } = velocityLayer(voice.piece, playedVelocity(vel, sound));
    const buffer = kit.samples.get(layer.samples[0]);
    if (!buffer) return;
    const ctx = this.audioContext();
    void ctx.resume();
    const node = new AudioBufferSourceNode(ctx, { buffer, playbackRate: voice.rate });
    const gain = new GainNode(ctx);
    node.connect(gain);
    gain.connect(this.master!);
    node.onended = () => gain.disconnect();
    this.keepAwake(duration ?? buffer.duration / voice.rate);
    const start = ctx.currentTime;
    const end = duration === undefined ? undefined : start + duration;
    const release = sound?.release ?? kit.kit.release ?? DEFAULT_RELEASE;
    automateNote(gain.gain, 10 ** (gainDb / 20), start, start, kit.kit.pitched ? attackShape(sound) : undefined, end, release);
    node.start(start);
    if (end !== undefined) node.stop(end + release);
  }

  /** Plays a sound of its own (the preview of a kit), dry, at the listening volume; returns what stops it. `ended`: it finished by itself. */
  playBuffer(buffer: AudioBuffer, ended: () => void): () => void {
    const ctx = this.audioContext();
    void ctx.resume();
    this.keepAwake(buffer.duration);
    const node = new AudioBufferSourceNode(ctx, { buffer });
    const gain = new GainNode(ctx);
    node.connect(gain);
    gain.connect(this.master!);
    let stopped = false;
    node.onended = () => {
      gain.disconnect();
      if (!stopped) ended();
    };
    node.start();
    return () => {
      if (stopped) return;
      stopped = true;
      // a short fade: cut at once it would click
      gain.gain.setTargetAtTime(0, ctx.currentTime, 0.01);
      node.stop(ctx.currentTime + 0.06);
    };
  }

  /** Gain reduction (dB, ≤ 0) of an effect of a track (or of the master, `MASTER_ID`) at this moment of the playback; 0 when stopped. */
  reduction(trackId: string, effectId: string): number {
    if (!this.playing()) return 0;
    if (trackId === MASTER_ID) return this.strip?.reduction(effectId) ?? 0;
    return this.mixes[0]?.tracks.get(trackId)?.effects.reduction(effectId) ?? 0;
  }

  /** Spectrum after an effect of a track (or of the master) at this moment of the playback; null when stopped. */
  spectrum(trackId: string, effectId: string): EffectSpectrum | null {
    if (!this.playing()) return null;
    if (trackId === MASTER_ID) return this.strip?.spectrum(effectId) ?? null;
    return this.mixes[0]?.tracks.get(trackId)?.effects.spectrum(effectId) ?? null;
  }

  /** The master channel of the current montage between the bus and the listening volume: built again when its chain changed. */
  private prepareMaster(ctx: AudioContext): void {
    const montage = this.montages.montage();
    if (this.strip?.fits(montage)) {
      this.strip.update(montage, this.mixer.masterBpm(montage));
      return;
    }
    this.strip?.disconnect();
    this.bus!.disconnect();
    this.strip = this.mixer.masterStrip(ctx, montage);
    this.bus!.connect(this.strip.input);
    this.strip.output.connect(this.master!);
    this.strip.output.connect(this.busMeter!.input);
  }

  /**
   * What the playback repeats (the selected range, or else the selected clips), when the loop is on and it is long
   * enough; equal by value, so that a selection changed outside the loop does not reschedule.
   */
  private readonly loopRange = computed(
    () => {
      const span = this.timeline.loopSpan();
      return this.routes.mode() === 'loop' && span && span.end - span.start >= MIN_LOOP ? span : null;
    },
    { equal: (a, b) => a === b || (!!a && !!b && a.start === b.start && a.end === b.end) },
  );

  private tick(): void {
    if (!this.playing()) return;
    const ctx = this.context!;
    const looping = this.looping;
    if (looping && ctx.currentTime >= looping.lastPassAt) {
      // the last queued pass has begun: drop the finished one and queue the following
      const next = looping.lastPassAt + (looping.end - looping.start);
      const done = this.mixes.shift();
      if (done) releaseMix(done);
      this.mixes.push(this.mixer.schedule(ctx, this.bus!, looping.start, next, looping.end, this.tap));
      looping.lastPassAt = next;
    }
    const time = this.currentTime();
    const end = this.following?.duration ?? this.timeline.duration();
    if (!looping && time >= end) {
      this.moveTo(end);
      this.halt();
      return;
    }
    this.moveTo(time);
    this.frame = requestAnimationFrame(() => this.tick());
  }

  /** Time being heard: of the montage, or of the route followed. */
  private currentTime(): number {
    const ctx = this.context;
    if (!ctx) return this.startedAt.position;
    const elapsed = Math.max(0, ctx.currentTime - this.startedAt.context);
    const looping = this.looping;
    if (!looping) return this.startedAt.position + elapsed;
    // first (partial) pass, then whole passes of the range
    const first = looping.end - this.startedAt.position;
    if (elapsed < first) return this.startedAt.position + elapsed;
    return looping.start + ((elapsed - first) % (looping.end - looping.start));
  }

  /** Level meters of the tracks. */
  private readonly meters = new Map<string, Meter>();

  private readonly tap = (trackId: string): AudioNode => {
    let meter = this.meters.get(trackId);
    if (!meter) {
      meter = createMeter(this.audioContext());
      this.meters.set(trackId, meter);
    }
    return meter.input;
  };

  /**
   * Peak level (linear) of the left and right output of a track over the last few milliseconds
   * of the playback; null when the track is not playing.
   */
  trackPeaks(trackId: string): [number, number] | null {
    const meter = this.meters.get(trackId);
    if (!meter || !this.playing() || !this.mixes.some((m) => m.tracks.has(trackId))) return null;
    return readPeaks(meter);
  }

  /** Peak level (linear) of the left and right mix, before the listening volume; null when not playing. */
  mixPeaks(): [number, number] | null {
    return this.busMeter && this.playing() ? readPeaks(this.busMeter) : null;
  }

  private halt(): void {
    cancelAnimationFrame(this.frame);
    clearInterval(this.pumpTimer);
    clearInterval(this.checkTimer);
    this.endCount();
    this.stopNodes();
    this.playing.set(false);
    if (this.context) this.keepAwake();
  }

  private stopNodes(): void {
    for (const mix of this.mixes) releaseMix(mix);
    this.mixes = [];
    this.looping = null;
    this.following = null;
  }

  /** The context to play on, opened when there is none (or when the one there was left idle: see IDLE_CLOSE). */
  private audioContext(): AudioContext {
    // the timer may not have run in time (computer asleep)
    if (this.context && !this.playing() && Date.now() > this.awakeUntil) this.closeContext();
    this.keepAwake();
    if (!this.context) {
      this.context = openOutputContext(this.targetOutput());
      this.master = this.context.createGain();
      this.master.gain.value = this.settings.muted() ? 0 : this.settings.volume();
      this.master.connect(this.context.destination);
      // the bus goes into the master channel (see prepareMaster), the master channel to the listening volume and the meter
      this.bus = this.context.createGain();
      this.busMeter = createMeter(this.context);
      // the output failed (device lost): open a new context
      const ctx = this.context;
      ctx.addEventListener('error', () => {
        if (this.context !== ctx) return;
        this.dropOutput(ctx);
        this.renewContext();
      });
    }
    return this.context;
  }

  /** Keeps the context open for a sound of `seconds` and a while after it; then, when not playing, it is closed. */
  private keepAwake(seconds = 0): void {
    this.awakeUntil = Math.max(this.awakeUntil, Date.now() + seconds * 1000 + IDLE_CLOSE);
    clearTimeout(this.idleTimer);
    this.idleTimer = setTimeout(() => {
      if (!this.playing()) this.closeContext();
    }, this.awakeUntil - Date.now());
  }

  /** Closes the audio context (nothing must be playing): the next sound opens a new one. */
  private closeContext(): void {
    clearTimeout(this.idleTimer);
    const old = this.context;
    this.context = this.master = this.bus = this.strip = this.busMeter = undefined;
    this.meters.clear();
    this.awakeUntil = 0;
    void old?.close().catch(() => undefined);
  }

  /** Drops the audio context for a new one (on the chosen output, if back); the playback goes on from where it is. */
  private renewContext(): void {
    if (!this.context) return;
    const playing = this.playing();
    const now = this.currentTime();
    const plan = this.following;
    // the count-in went with the old context: from its first beat again
    const counting = this.counting();
    this.halt();
    this.closeContext();
    if (!playing) return;
    if (plan) this.play(toMontageTime(plan, now), now, counting);
    else this.play(now, undefined, counting);
  }

  /**
   * Checks that the context really plays on the output (at the start of the playback and while it goes on): a context
   * that does not start, or whose audio does not reach the device, is renewed; one that left the chosen device while
   * it is there goes back to it.
   */
  private async checkOutput(ctx: AudioContext): Promise<void> {
    if (this.checking) return;
    this.checking = true;
    try {
      const problem = await this.outputProblem(ctx);
      if (!problem || this.context !== ctx || Date.now() - this.lastRepair < REPAIR_COOLDOWN) return;
      this.lastRepair = Date.now();
      console.warn(`Audio output: ${problem.reason}, reopening the audio context`);
      this.renewContext();
    } finally {
      this.checking = false;
    }
  }

  private async outputProblem(ctx: AudioContext): Promise<{ reason: string } | null> {
    // the context does not start
    if (ctx.state !== 'running') {
      await Promise.race([ctx.resume().catch(() => undefined), new Promise((done) => setTimeout(done, RESUME_TIMEOUT))]);
      if (this.context !== ctx) return null;
      const state = ctx.state as AudioContextState; // changed meanwhile: not narrowed
      if (state !== 'running') {
        this.dropOutput(ctx);
        return { reason: `context ${ctx.state}` };
      }
    }
    // the audio does not reach the device (playout statistics, where the web view has them)
    const stats = playoutStats(ctx);
    if (stats) {
      const last = this.lastStats?.ctx === ctx ? this.lastStats : undefined;
      this.lastStats = { ctx, ...stats };
      const total = last ? stats.total - last.total : 0;
      if (last && total > 0 && (stats.fallback - last.fallback) / total > MAX_FALLBACK) {
        return { reason: 'audio not delivered to the device' };
      }
    }
    // the context is not on the output it should be on (the chosen device came back, or it went away)
    const sinkId = (ctx as AudioContext & { sinkId?: unknown }).sinkId;
    if (typeof sinkId !== 'string') return null;
    await this.devices.readPresent();
    if (!this.devices.knowsOutputs()) return null;
    return this.context === ctx && sinkId !== this.targetOutput() ? { reason: 'chosen device not in use' } : null;
  }

  /** The output the context should be on: the chosen device when it is there and did not fail, else the default (''). */
  private targetOutput(): string {
    const id = this.devices.usableOutput(this.settings.audioOutput()?.id);
    return id === this.badOutput ? '' : id;
  }

  /** A context on a chosen device that does not start or fails: the next one goes to the default output. */
  private dropOutput(ctx: AudioContext): void {
    const sinkId = (ctx as AudioContext & { sinkId?: unknown }).sinkId;
    if (typeof sinkId === 'string' && sinkId) this.badOutput = sinkId;
  }
}

/**
 * A playback context opened on an output device ('' = system default). The device is given at creation, never moved
 * with setSinkId: a context sent to a missing device can stay mute also after a move to a working one.
 */
export function openOutputContext(sinkId: string): AudioContext {
  if (sinkId) {
    try {
      return new AudioContext({ latencyHint: 'interactive', sinkId } as AudioContextOptions);
    } catch (err) {
      console.warn('Audio output not available, using the default one', err);
    }
  }
  return new AudioContext({ latencyHint: 'interactive' });
}

/**
 * Audio not delivered to the device and audio played so far (same unit), from the playout statistics of the context;
 * undefined where the web view lacks them. Both the names of the standard and the earlier ones of Chromium are read.
 */
function playoutStats(ctx: AudioContext): { fallback: number; total: number } | undefined {
  const stats = (ctx as AudioContext & { playoutStats?: Record<string, unknown> }).playoutStats;
  if (!stats) return undefined;
  const pick = (...names: string[]) => names.map((name) => stats[name]).find((value) => typeof value === 'number') as number | undefined;
  const fallback = pick('underrunDuration', 'fallbackFramesDuration');
  const total = pick('totalDuration', 'totalFramesDuration');
  return fallback === undefined || total === undefined ? undefined : { fallback, total };
}

/** Level meter: the signal split in two channels, each read by an analyser. */
interface Meter {
  input: GainNode;
  analysers: AnalyserNode[];
  data: Float32Array<ArrayBuffer>;
}

function createMeter(ctx: AudioContext): Meter {
  const input = new GainNode(ctx, { channelCount: 2, channelCountMode: 'explicit' });
  const splitter = ctx.createChannelSplitter(2);
  input.connect(splitter);
  const analysers = [0, 1].map((channel) => {
    const analyser = new AnalyserNode(ctx, { fftSize: METER_WINDOW });
    splitter.connect(analyser, channel);
    return analyser;
  });
  return { input, analysers, data: new Float32Array(METER_WINDOW) };
}

/** Peak (linear) of each channel over the last window of the meter. */
function readPeaks(meter: Meter): [number, number] {
  const peak = (analyser: AnalyserNode) => {
    analyser.getFloatTimeDomainData(meter.data);
    let max = 0;
    for (const sample of meter.data) max = Math.max(max, Math.abs(sample));
    return max;
  };
  return [peak(meter.analysers[0]), peak(meter.analysers[1])];
}
