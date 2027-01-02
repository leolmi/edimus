import { DOCUMENT, Injectable, effect, inject, signal } from '@angular/core';
import type { AudioDevice } from './audio/audio-devices.service';
import type { BridgeConfig } from './platform/ai-host.port';
import { SettingsPort } from './platform/settings.port';

export type ThemeMode = 'light' | 'dark' | 'system';
export type Language = 'it' | 'en';
/** Step of a clip dragged on the beat grid: a whole bar, a beat (quarter note) or half a beat (eighth). */
export type SnapStep = 'bar' | 'beat' | 'half';
/** Solo of a track: `exclusive` switches off the solo of the others, `additive` adds the track to the soloed ones. */
export type SoloMode = 'exclusive' | 'additive';

/** Height (px) of the tracks: the initial one is also the smallest, up to three times as much. */
export const MIN_TRACK_HEIGHT = 120;
export const MAX_TRACK_HEIGHT = 3 * MIN_TRACK_HEIGHT;

interface Settings {
  theme: ThemeMode;
  language: Language;
  /** Listening volume of the playback (linear gain, up to +6 dB); the export is not affected. */
  volume: number;
  muted: boolean;
  /** Output device of the playback (id and name), null = system default. */
  audioOutput: AudioDevice | null;
  /** Input device of the recording (id and name), null = system default. */
  audioInput: AudioDevice | null;
  /** Measured round-trip latency (s) of the recording, by input and output (see `latencyKey`). */
  recordingLatency: Record<string, number>;
  /** While recording, the input is heard through the track (its effects, volume and pan): off with a card that monitors it itself. */
  monitorInput: boolean;
  /** A bar of metronome before the recording starts, in the tempo at the playhead. */
  countIn: boolean;
  /** The same bar of metronome before the playback. */
  playCountIn: boolean;
  snapStep: SnapStep;
  soloMode: SoloMode;
  /** Height of the tracks of the timeline (px), the same for all. */
  trackHeight: number;
  /** Opens the developer tools of the window at startup. */
  devTools: boolean;
  /** Saves the bar map of a source in its bar file at every change (only where files beside the sources can be written). */
  autoSaveBars: boolean;
  /** Address of the MCP server set by hand (web app: the page cannot read it from the PC). */
  aiBridge: BridgeConfig | null;
  /** Looks for a newer version at startup (where the app can update itself). */
  checkUpdates: boolean;
  /** GitHub repository ("owner/name") whose releases update the app. */
  updateRepo: string;
  /** Version the user chose not to install: not offered again at startup. */
  skippedVersion: string | null;
}

/** Repository of the app, where its releases are published. */
export const DEFAULT_UPDATE_REPO = 'leolmi/edimus';

const STORAGE_KEY = 'settings';
const DEFAULTS: Settings = {
  theme: 'system',
  language: 'it',
  volume: 1,
  muted: false,
  audioOutput: null,
  audioInput: null,
  recordingLatency: {},
  monitorInput: true,
  countIn: true,
  playCountIn: false,
  snapStep: 'beat',
  soloMode: 'exclusive',
  trackHeight: MIN_TRACK_HEIGHT,
  autoSaveBars: false,
  devTools: false,
  aiBridge: null,
  checkUpdates: true,
  updateRepo: DEFAULT_UPDATE_REPO,
  skippedVersion: null,
};

/** Highest listening volume (dB), as the volume of the tracks. */
export const MAX_VOLUME_DB = 6;

/** User preferences (theme, language, listening volume and output), persisted by the platform (`SettingsPort`). */
@Injectable({ providedIn: 'root' })
export class SettingsService {
  private readonly document = inject(DOCUMENT);
  private readonly store = inject(SettingsPort);

  readonly theme = signal<ThemeMode>(DEFAULTS.theme);
  readonly language = signal<Language>(DEFAULTS.language);
  readonly volume = signal(DEFAULTS.volume);
  readonly muted = signal(DEFAULTS.muted);
  readonly audioOutput = signal<AudioDevice | null>(DEFAULTS.audioOutput);
  readonly audioInput = signal<AudioDevice | null>(DEFAULTS.audioInput);
  readonly recordingLatency = signal<Record<string, number>>(DEFAULTS.recordingLatency);
  readonly monitorInput = signal(DEFAULTS.monitorInput);
  readonly countIn = signal(DEFAULTS.countIn);
  readonly playCountIn = signal(DEFAULTS.playCountIn);
  readonly snapStep = signal<SnapStep>(DEFAULTS.snapStep);
  readonly soloMode = signal<SoloMode>(DEFAULTS.soloMode);
  readonly trackHeight = signal(DEFAULTS.trackHeight);
  readonly autoSaveBars = signal(DEFAULTS.autoSaveBars);
  readonly devTools = signal(DEFAULTS.devTools);
  readonly aiBridge = signal<BridgeConfig | null>(DEFAULTS.aiBridge);
  readonly checkUpdates = signal(DEFAULTS.checkUpdates);
  readonly updateRepo = signal(DEFAULTS.updateRepo);
  readonly skippedVersion = signal<string | null>(DEFAULTS.skippedVersion);

  constructor() {
    effect(() => {
      const root = this.document.documentElement;
      root.classList.toggle('theme-light', this.theme() === 'light');
      root.classList.toggle('theme-dark', this.theme() === 'dark');
    });
    effect(() => {
      this.document.documentElement.lang = this.language();
    });
  }

  async load(): Promise<void> {
    try {
      const saved = JSON.parse((await this.store.read(STORAGE_KEY)) ?? '{}') as Partial<Settings>;
      if (saved.theme) this.theme.set(saved.theme);
      if (saved.language) this.language.set(saved.language);
      if (typeof saved.volume === 'number') this.volume.set(saved.volume);
      if (typeof saved.muted === 'boolean') this.muted.set(saved.muted);
      if (saved.audioOutput?.id) this.audioOutput.set(saved.audioOutput);
      if (saved.audioInput?.id) this.audioInput.set(saved.audioInput);
      if (saved.recordingLatency && typeof saved.recordingLatency === 'object') this.recordingLatency.set(saved.recordingLatency);
      if (typeof saved.monitorInput === 'boolean') this.monitorInput.set(saved.monitorInput);
      if (typeof saved.countIn === 'boolean') this.countIn.set(saved.countIn);
      if (typeof saved.playCountIn === 'boolean') this.playCountIn.set(saved.playCountIn);
      if (saved.snapStep === 'bar' || saved.snapStep === 'beat' || saved.snapStep === 'half') this.snapStep.set(saved.snapStep);
      if (saved.soloMode === 'exclusive' || saved.soloMode === 'additive') this.soloMode.set(saved.soloMode);
      if (typeof saved.trackHeight === 'number') this.setTrackHeight(saved.trackHeight, false);
      if (typeof saved.autoSaveBars === 'boolean') this.autoSaveBars.set(saved.autoSaveBars);
      if (typeof saved.devTools === 'boolean') this.devTools.set(saved.devTools);
      if (saved.aiBridge?.port && saved.aiBridge.token) this.aiBridge.set(saved.aiBridge);
      if (typeof saved.checkUpdates === 'boolean') this.checkUpdates.set(saved.checkUpdates);
      if (typeof saved.updateRepo === 'string' && saved.updateRepo) this.updateRepo.set(saved.updateRepo);
      if (typeof saved.skippedVersion === 'string') this.skippedVersion.set(saved.skippedVersion);
    } catch {
      // no saved settings yet (or storage unavailable): keep defaults
    }
  }

  setTheme(theme: ThemeMode): void {
    this.theme.set(theme);
    void this.save();
  }

  setLanguage(language: Language): void {
    this.language.set(language);
    void this.save();
  }

  /** Sets the listening volume; `persist` false while dragging the knob (saved on release). */
  setVolume(volume: number, persist = true): void {
    this.volume.set(Math.min(10 ** (MAX_VOLUME_DB / 20), Math.max(0, volume)));
    this.muted.set(false);
    if (persist) void this.save();
  }

  toggleMonitorInput(): void {
    this.monitorInput.update((on) => !on);
    void this.save();
  }

  toggleCountIn(): void {
    this.countIn.update((on) => !on);
    void this.save();
  }

  togglePlayCountIn(): void {
    this.playCountIn.update((on) => !on);
    void this.save();
  }

  toggleMuted(): void {
    this.muted.update((muted) => !muted);
    void this.save();
  }

  setAudioOutput(output: AudioDevice | null): void {
    this.audioOutput.set(output);
    void this.save();
  }

  setAudioInput(input: AudioDevice | null): void {
    this.audioInput.set(input);
    void this.save();
  }

  /** Round-trip latency measured for the chosen input and output, undefined when never measured. */
  currentLatency(): number | undefined {
    return this.latencyOf(this.audioInput()?.id ?? null);
  }

  /** Saves (or, with null, forgets) the latency of the chosen input and output. */
  setCurrentLatency(seconds: number | null): void {
    this.setLatencyOf(this.audioInput()?.id ?? null, seconds);
  }

  /** Round-trip latency measured for an input (null: the system default) and the chosen output. */
  latencyOf(inputId: string | null): number | undefined {
    return this.recordingLatency()[this.latencyKey(inputId)];
  }

  setLatencyOf(inputId: string | null, seconds: number | null): void {
    const key = this.latencyKey(inputId);
    this.recordingLatency.update(({ [key]: _, ...others }) => (seconds === null ? others : { ...others, [key]: seconds }));
    void this.save();
  }

  /** The latency depends on both devices (and on their drivers). */
  private latencyKey(inputId: string | null): string {
    return `${inputId ?? ''}>${this.audioOutput()?.id ?? ''}`;
  }

  setSnapStep(step: SnapStep): void {
    this.snapStep.set(step);
    void this.save();
  }

  setSoloMode(mode: SoloMode): void {
    this.soloMode.set(mode);
    void this.save();
  }

  /** Sets the height of the tracks (kept in range); `persist` false while dragging (saved on release). */
  setTrackHeight(height: number, persist = true): void {
    this.trackHeight.set(Math.round(Math.min(MAX_TRACK_HEIGHT, Math.max(MIN_TRACK_HEIGHT, height))));
    if (persist) void this.save();
  }

  setAutoSaveBars(on: boolean): void {
    this.autoSaveBars.set(on);
    void this.save();
  }

  setDevTools(open: boolean): void {
    this.devTools.set(open);
    void this.save();
  }

  setAiBridge(config: BridgeConfig | null): void {
    this.aiBridge.set(config);
    void this.save();
  }

  setCheckUpdates(on: boolean): void {
    this.checkUpdates.set(on);
    void this.save();
  }

  /** Sets the update repository ("owner/name"); empty goes back to the default one. */
  setUpdateRepo(repo: string): void {
    this.updateRepo.set(repo.trim() || DEFAULT_UPDATE_REPO);
    void this.save();
  }

  setSkippedVersion(version: string | null): void {
    this.skippedVersion.set(version);
    void this.save();
  }

  private async save(): Promise<void> {
    const data: Settings = {
      theme: this.theme(),
      language: this.language(),
      volume: this.volume(),
      muted: this.muted(),
      audioOutput: this.audioOutput(),
      audioInput: this.audioInput(),
      recordingLatency: this.recordingLatency(),
      monitorInput: this.monitorInput(),
      countIn: this.countIn(),
      playCountIn: this.playCountIn(),
      snapStep: this.snapStep(),
      soloMode: this.soloMode(),
      trackHeight: this.trackHeight(),
      autoSaveBars: this.autoSaveBars(),
      devTools: this.devTools(),
      aiBridge: this.aiBridge(),
      checkUpdates: this.checkUpdates(),
      updateRepo: this.updateRepo(),
      skippedVersion: this.skippedVersion(),
    };
    try {
      await this.store.write(STORAGE_KEY, JSON.stringify(data));
    } catch (err) {
      console.error('Unable to save settings', err);
    }
  }
}
