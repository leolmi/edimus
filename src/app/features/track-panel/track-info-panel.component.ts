import { ChangeDetectionStrategy, Component, DestroyRef, computed, effect, inject, signal, untracked } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import { MatDialog } from '@angular/material/dialog';
import { MatSelect, MatSelectModule } from '@angular/material/select';
import { MatTooltipModule } from '@angular/material/tooltip';
import { AudioDevicesService } from '../../core/audio/audio-devices.service';
import { InputMonitor } from '../../core/audio/input-monitor';
import { RecordingService } from '../../core/audio/recording.service';
import { TrackInputService, channelChoices, channelsLabel, sameChannels } from '../../core/audio/track-input';
import { EditService } from '../../core/edit.service';
import { formatDuration } from '../../core/format';
import { KitRegistryService } from '../../core/instruments/kit-registry.service';
import { DEFAULT_RELEASE, SOUND_LIMITS } from '../../core/instruments/sound';
import { I18nService } from '../../core/i18n/i18n.service';
import type { TranslationKey } from '../../core/i18n/it';
import { TranslatePipe } from '../../core/i18n/translate.pipe';
import { Instrument, InstrumentSound, Track, audioClips, isChartTrack, isMidiTrack, isRouteTrack, trackGroupOf } from '../../core/montage/montage.model';
import { MontageService } from '../../core/montage/montage.service';
import { RouteService } from '../../core/route.service';
import { SettingsService } from '../../core/settings.service';
import { TimelineService } from '../../core/timeline/timeline.service';
import { openKitsDialog } from '../kits/kits-dialog.component';
import { RouteDialogService } from '../route/route-dialog.service';
import { FieldComponent } from '../../shared/controls/field.component';
import { KnobComponent } from '../../shared/controls/knob.component';

/** Lowest level shown by the input meter (dB). */
const FLOOR_DB = -60;

/** Value of the channel menu for the default channels (the first two). */
const DEFAULT_CHANNELS = '';

/** Value of the entry of the Instrument menu that opens the Instruments window (not a kit id: those are [a-z0-9-]). */
const MORE_KITS = ':more';
/** Value of the entry that makes the track play another kind of instrument. */
const TRANSFORM = ':transform';

/** A knob of the sound of an instrument, in the units shown (percent, seconds). */
interface SoundControl {
  id: keyof InstrumentSound;
  label: TranslationKey;
  hint: TranslationKey;
  min: number;
  max: number;
  log: boolean;
  default: number;
  value: number;
  format: (value: number) => string;
  round: (value: number) => number;
  change: (value: number) => InstrumentSound;
}

const percent = (value: number) => `${Math.round(value)}%`;
const signedPercent = (value: number) => `${value > 0 ? '+' : ''}${Math.round(value)}%`;
const seconds = (value: number) => (value < 0.9995 ? `${Math.round(value * 1000)} ms` : `${value.toFixed(2)} s`);
/** Two significant digits: finer steps are not heard. */
const roundSeconds = (value: number) => Number(value.toPrecision(2));

/**
 * Settings of the track shown in the side panel: name, audio input (device, channels, live level, latency) and a
 * summary of its contents, with the way to its files.
 */
@Component({
  selector: 'app-track-info-panel',
  imports: [FieldComponent, KnobComponent, MatButtonModule, MatIconModule, MatSelectModule, MatTooltipModule, TranslatePipe],
  template: `
    @if (track(); as track) {
      @let locked = edits.locked();
      <app-field class="wide">
        <span fieldLabel>{{ 'trackInfo.name' | t }}</span>
        <input
          #name
          [value]="track.name"
          [disabled]="locked"
          (focus)="name.select()"
          (keydown.enter)="name.blur()"
          (keydown.escape)="name.value = track.name; name.blur()"
          (blur)="rename(track, name)"
        />
      </app-field>

      @let midi = isMidiTrack(track);
      @let chart = isChartTrack(track);
      @let route = isRouteTrack(track);
      @if (kits(); as kits) {
        <app-field class="wide">
          <span fieldLabel>{{ 'trackInfo.instrument' | t }}</span>
          <mat-select #kitSelect [value]="track.instrument?.kit" [disabled]="locked" (selectionChange)="chooseKit(track, $event.value, kitSelect)">
            @for (kit of kits; track kit.id) {
              <mat-option [value]="kit.id" [disabled]="kit.missing" [matTooltip]="kit.summary" matTooltipPosition="left">{{ kit.label }}</mat-option>
            }
            <mat-option [value]="moreKits">{{ 'kits.more' | t }}</mat-option>
            <!-- the pieces of the drums are not pitches: nothing to adapt -->
            @if (track.instrument?.type !== 'drums') {
              <mat-option [value]="transform" [matTooltip]="'transform.hint' | t" matTooltipPosition="left">{{ 'transform.menu' | t }}</mat-option>
            }
          </mat-select>
        </app-field>
        @if (track.instrument && kitRegistry.missing(track.instrument)) {
          <p class="hint error">{{ 'kit.missingHint' | t: { id: track.instrument.kit } }}</p>
          <button mat-stroked-button class="files" (click)="downloadKit(track.instrument)">
            <mat-icon>cloud_download</mat-icon>
            {{ 'kit.download' | t }}
          </button>
        }
      }
      @if (sound(); as sound) {
        <h3>{{ 'sound.title' | t }}</h3>
        <div class="knobs" [inert]="locked">
          @for (control of sound; track control.id) {
            <app-knob
              [label]="control.label | t"
              [matTooltip]="control.hint | t"
              [min]="control.min"
              [max]="control.max"
              [log]="control.log"
              [default]="control.default"
              [origin]="control.log ? undefined : control.default"
              [format]="control.format"
              [round]="control.round"
              [value]="control.value"
              (valueChange)="edits.previewSound(track.id, control.change($event))"
              (committed)="edits.commitSound(track.id, control.change($event))"
            />
          }
        </div>
      }
      <!-- a MIDI track plays an instrument, the structure and the sequences are written: nothing to record -->
      @if (recorder.available && !midi && !chart && !route) {
        <h3>{{ 'input.title' | t }}</h3>
        <app-field class="wide">
          <span fieldLabel>{{ 'trackInput.device' | t }}</span>
          <mat-select
            [value]="deviceValue()"
            [disabled]="locked || recorder.busy()"
            (selectionChange)="setDevice(track, $event.value)"
          >
            <mat-option value="">{{ 'trackInput.settings' | t: { name: settingsInput() } }}</mat-option>
            @for (device of devices(); track device.id) {
              <mat-option [value]="device.id" [disabled]="device.missing">
                {{ device.missing ? ('input.missing' | t: { name: device.label }) : device.label }}
              </mat-option>
            }
          </mat-select>
        </app-field>
        @if (missing()) {
          <p class="hint error">{{ 'trackInput.missing' | t }}</p>
        }
        @if (channelCount() > 1 && track.input) {
          <app-field class="wide">
            <span fieldLabel>{{ 'trackInput.channels' | t }}</span>
            <mat-select
              [value]="channelsValue()"
              [disabled]="locked || recorder.busy()"
              (selectionChange)="setChannels(track, $event.value)"
            >
              <mat-option [value]="defaultChannels">{{ 'trackInput.channelsDefault' | t }}</mat-option>
              @for (choice of choices(); track choice) {
                <mat-option [value]="choice">
                  {{ (choice.includes('+') ? 'trackInput.stereo' : 'trackInput.mono') | t: { c: choice } }}
                </mat-option>
              }
            </mat-select>
          </app-field>
        }
        <div class="listen">
          <button
            mat-stroked-button
            [class.on]="listening()"
            [disabled]="recorder.busy()"
            (click)="listening.set(!listening())"
          >
            <mat-icon>{{ listening() ? 'mic_off' : 'mic' }}</mat-icon>
            {{ (listening() ? 'trackInput.stopListening' : 'trackInput.listen') | t }}
          </button>
        </div>
        @if (listening()) {
          <div class="meters" [attr.aria-label]="'trackInput.level' | t">
            @for (meter of meters(); track meter.label) {
              <div class="meter">
                <span class="channel">{{ meter.label }}</span>
                <div class="bar"><div class="fill" [class.clip]="meter.clip" [style.width.%]="meter.level * 100"></div></div>
              </div>
            } @empty {
              @if (monitorError(); as error) {
                <p class="hint error">{{ error }}</p>
              }
            }
          </div>
        }
        <div class="latency">
          <span>{{ 'latency.title' | t }}: {{ latencyLabel() }}</span>
          <button mat-stroked-button [disabled]="recorder.busy()" (click)="calibrate(track)">
            <mat-icon>graphic_eq</mat-icon>
            {{ (recorder.state() === 'calibrating' ? 'latency.calibrating' : 'latency.calibrate') | t }}
          </button>
        </div>
        @if (calibration(); as calibration) {
          <p class="hint" [class.error]="calibration.failed">{{ calibration.text }}</p>
        }
      }

      <h3>{{ 'trackInfo.contents' | t }}</h3>
      <table class="facts">
        @if (route) {
          @let plan = routes.plan(track.id);
          <tr><td>{{ 'route.passes' | t }}</td><td>{{ plan?.rows ?? '—' }}</td></tr>
          <tr><td>{{ 'chart.sectionsLabel' | t }}</td><td>{{ plan?.steps?.length ?? '—' }}</td></tr>
          <tr><td>{{ 'route.length' | t }}</td><td>{{ plan ? formatDuration(plan.duration) : '—' }}</td></tr>
        } @else {
          <tr><td>{{ (chart ? 'chart.sectionsLabel' : 'trackInfo.clips') | t }}</td><td>{{ track.clips.length }}</td></tr>
          <tr><td>{{ 'trackInfo.length' | t }}</td><td>{{ extent() }}</td></tr>
        }
        @if (!chart && !route) {
          <tr><td>{{ 'trackInfo.state' | t }}</td><td>{{ stateLabel(track) | t }}</td></tr>
          @if (!midi) {
            <tr><td>{{ 'trackInfo.envelope' | t }}</td><td>{{ envelopePoints(track) || '—' }}</td></tr>
          }
          <tr><td>{{ 'fx.title' | t }}</td><td>{{ track.effects?.length || '—' }}</td></tr>
        }
      </table>
      @if (route) {
        <button mat-stroked-button class="files" [disabled]="locked" (click)="routeDialogs.edit(track.id)">
          <mat-icon>edit</mat-icon>
          {{ 'route.edit' | t }}
        </button>
      }
      @if (!midi && !chart && !route) {
        <button mat-stroked-button class="files" [disabled]="!track.clips.length" (click)="edits.showTrackFiles(track.id)">
          <mat-icon>audio_file</mat-icon>
          {{ 'trackFiles.open' | t }}
        </button>
      }
    }
  `,
  styles: `
    :host {
      display: flex;
      flex-direction: column;
      gap: 8px;
      padding: 12px;
    }
    .wide {
      width: 100%;
    }
    h3 {
      margin: 12px 0 0;
      font: var(--mat-sys-title-small);
    }
    .hint {
      margin: 0;
      font: var(--mat-sys-body-small);
      color: var(--mat-sys-on-surface-variant);
      &.error {
        color: var(--mat-sys-error);
      }
    }
    .knobs {
      display: flex;
      gap: 12px;
      &[inert] {
        opacity: 0.5;
      }
    }
    .listen .on {
      --mat-button-outlined-label-text-color: var(--mat-sys-primary);
    }
    .meters {
      display: flex;
      flex-direction: column;
      gap: 4px;
    }
    .meter {
      display: flex;
      align-items: center;
      gap: 6px;
    }
    .channel {
      width: 16px;
      text-align: right;
      font: var(--mat-sys-label-small);
      color: var(--mat-sys-on-surface-variant);
      font-variant-numeric: tabular-nums;
    }
    .bar {
      flex: 1 1 auto;
      height: 6px;
      border-radius: 3px;
      background: var(--mat-sys-surface-container-highest);
      overflow: hidden;
    }
    .fill {
      height: 100%;
      background: var(--mat-sys-tertiary);
      &.clip {
        background: var(--mat-sys-error);
      }
    }
    .latency {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 8px;
      font: var(--mat-sys-body-medium);
    }
    .facts {
      width: 100%;
      border-collapse: collapse;
      font: var(--mat-sys-body-medium);
      font-variant-numeric: tabular-nums;
      td {
        padding: 2px 0;
      }
      td:first-child {
        color: var(--mat-sys-on-surface-variant);
        width: 55%;
      }
    }
    .files {
      align-self: flex-start;
      margin-top: 4px;
    }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class TrackInfoPanelComponent {
  protected readonly edits = inject(EditService);
  protected readonly recorder = inject(RecordingService);
  private readonly montages = inject(MontageService);
  private readonly timeline = inject(TimelineService);
  private readonly audioDevices = inject(AudioDevicesService);
  private readonly inputs = inject(TrackInputService);
  private readonly settings = inject(SettingsService);
  private readonly i18n = inject(I18nService);

  protected readonly defaultChannels = DEFAULT_CHANNELS;

  protected readonly track = computed(() => {
    const id = this.timeline.selectedTrackId();
    return this.montages.montage().tracks.find((t) => t.id === id) ?? null;
  });

  protected readonly kitRegistry = inject(KitRegistryService);

  /**
   * Kits that can play a MIDI track (the installed ones of its kind of instrument; its own when not installed, to
   * be shown), null for an audio track.
   */
  protected readonly kits = computed(() => {
    const instrument = this.track()?.instrument;
    if (!instrument) return null;
    const kits = this.kitRegistry
      .kits(instrument.type)
      .map((e) => ({ id: e.id, label: this.kitRegistry.label(e.kit), summary: this.kitRegistry.summary(e.kit), missing: false }));
    if (this.kitRegistry.missing(instrument)) kits.unshift({ id: instrument.kit, label: this.i18n.t('kit.missing', { id: instrument.kit }), summary: '', missing: true });
    return kits;
  });

  /** Knobs of the sound of a MIDI track (the drums have only the dynamics); null for the other tracks. */
  protected readonly sound = computed((): SoundControl[] | null => {
    const instrument = this.track()?.instrument;
    if (!instrument) return null;
    const kit = this.kitRegistry.entry(this.kitRegistry.played(instrument))?.kit;
    const { attack = 0, release, dynamics = 1 } = instrument.sound ?? {};
    const kitRelease = roundSeconds(kit?.release ?? DEFAULT_RELEASE);
    const scaled = (id: 'attack' | 'dynamics') => ({ min: SOUND_LIMITS[id].min * 100, max: SOUND_LIMITS[id].max * 100, log: false, round: Math.round });
    const all: SoundControl[] = [
      { id: 'attack', label: 'sound.attack', hint: 'sound.attack.hint', ...scaled('attack'), default: 0, value: Math.round(attack * 100), format: signedPercent, change: (v) => ({ attack: v / 100 }) },
      {
        id: 'release',
        label: 'sound.release',
        hint: 'sound.release.hint',
        ...SOUND_LIMITS.release,
        log: true,
        default: kitRelease,
        value: release ?? kitRelease,
        format: seconds,
        round: roundSeconds,
        // the one of the kit is not written: it follows the kit when that changes
        change: (v) => ({ release: v === kitRelease ? undefined : v }),
      },
      { id: 'dynamics', label: 'sound.dynamics', hint: 'sound.dynamics.hint', ...scaled('dynamics'), default: 100, value: Math.round(dynamics * 100), format: percent, change: (v) => ({ dynamics: v / 100 }) },
    ];
    return kit?.pitched ? all : all.filter((c) => c.id === 'dynamics');
  });

  /** Only whether there is a track: the monitor is not reopened by every edit of the track. */
  private readonly hasTrack = computed(() => !!this.track());

  /** Connected device of the track input (by id or name), null for the Settings one, undefined when missing. */
  private readonly device = computed(() => {
    const input = this.track()?.input;
    this.audioDevices.inputs();
    return input ? this.inputs.find(input) : null;
  });

  protected readonly missing = computed(() => this.device() === undefined && this.audioDevices.inputs().length > 0);

  protected readonly deviceValue = computed(() => {
    const input = this.track()?.input;
    return input ? (this.device() ?? input.deviceId) : '';
  });

  /** Input devices; the one of the track, when not connected, listed as missing. */
  protected readonly devices = computed(() => {
    const list = this.audioDevices.inputs().map((d) => ({ ...d, missing: false }));
    const input = this.track()?.input;
    if (input && this.device() === undefined) list.push({ id: input.deviceId, label: input.label, missing: list.length > 0 });
    return list;
  });

  protected readonly settingsInput = computed(() => this.settings.audioInput()?.label ?? this.i18n.t('input.default'));

  /** Device actually watched: the one of the track, else the one of the Settings, else the default. */
  private readonly watched = computed(() => {
    const device = this.device();
    return device === null || device === undefined ? (this.settings.audioInput()?.id ?? null) : device;
  });

  /** Channels of the watched device, known once the monitor opens it. */
  protected readonly channelCount = signal(0);
  protected readonly choices = computed(() => channelChoices(this.channelCount()).map(channelsLabel));
  protected readonly channelsValue = computed(() => {
    const channels = this.track()?.input?.channels;
    return channels?.length ? channelsLabel(channels) : DEFAULT_CHANNELS;
  });

  private readonly peaks = signal<number[]>([]);
  /** Peaks held a little, as the meters of the tracks. */
  private held: number[] = [];
  protected readonly monitorError = signal<string | null>(null);
  /** The level meter is on: the input stays open only while asked (Windows shows the microphone in use). */
  protected readonly listening = signal(false);

  /** The meters of the channels the track records (all of them with the default: the first two). */
  protected readonly meters = computed(() => {
    const peaks = this.peaks();
    const own = this.track()?.input?.channels;
    const shown = own?.length ? own : peaks.slice(0, 2).map((_, c) => c);
    return shown
      .filter((c) => c < peaks.length)
      .map((c) => {
        const db = 20 * Math.log10(Math.max(peaks[c], 1e-6));
        return { label: String(c + 1), level: Math.max(0, (db - FLOOR_DB) / -FLOOR_DB), clip: peaks[c] >= 0.99 };
      });
  });

  protected readonly latencyLabel = computed(() => {
    const latency = this.settings.latencyOf(this.watched());
    return latency === undefined ? this.i18n.t('latency.estimated') : this.i18n.t('latency.measured', { ms: Math.round(latency * 1000) });
  });
  protected readonly calibration = signal<{ text: string; failed: boolean } | null>(null);

  protected readonly extent = computed(() => {
    const clips = this.track()?.clips ?? [];
    if (!clips.length) return '—';
    const start = Math.min(...clips.map((c) => c.start));
    const end = Math.max(...clips.map((c) => c.start + this.timeline.clipLength(c)));
    return formatDuration(end - start);
  });

  constructor() {
    if (!this.recorder.available) return;
    void this.audioDevices.refresh();
    // the channels of the device, for the menu (read once, the device is closed at once)
    effect(() => {
      const device = this.watched();
      untracked(() => {
        this.channelCount.set(0);
        InputMonitor.channelsOf(device).then(
          (count) => {
            if (this.watched() === device) this.channelCount.set(count);
          },
          () => undefined,
        );
      });
    });
    // the input is watched while asked and nothing else uses it (recording, measure)
    let monitor: InputMonitor | undefined;
    let frame = 0;
    let generation = 0;
    const stop = () => {
      generation++;
      cancelAnimationFrame(frame);
      monitor?.close();
      monitor = undefined;
      this.peaks.set([]);
    };
    const loop = () => {
      if (!monitor) return;
      const peaks = monitor.peaks();
      this.held = peaks.map((p, c) => Math.max(p, (this.held[c] ?? 0) * 0.9));
      this.peaks.set(this.held);
      frame = requestAnimationFrame(loop);
    };
    effect(() => {
      const device = this.watched();
      const busy = this.recorder.busy();
      const hasTrack = this.hasTrack();
      const listening = this.listening();
      untracked(() => {
        stop();
        this.monitorError.set(null);
        if (busy || !hasTrack || !listening) return;
        const current = generation;
        InputMonitor.open(device).then(
          (opened) => {
            if (current !== generation) return opened.close();
            monitor = opened;
            frame = requestAnimationFrame(loop);
          },
          (err) => {
            if (current === generation) this.monitorError.set(this.i18n.t('record.error', { message: String((err as Error)?.message ?? err) }));
          },
        );
      });
    });
    inject(DestroyRef).onDestroy(stop);
  }

  /** Value of the menu entry that opens the Instruments window. */
  protected readonly moreKits = MORE_KITS;
  protected readonly transform = TRANSFORM;
  private readonly dialogs = inject(MatDialog);

  protected chooseKit(track: Track, value: string, select: MatSelect): void {
    if (value !== MORE_KITS && value !== TRANSFORM) {
      this.edits.setTrackKit(track.id, value);
      return;
    }
    // the menu shows the kit of the track again: the window is not a choice
    select.writeValue(track.instrument?.kit);
    if (value === TRANSFORM) {
      void this.edits.askTransform(track.id);
      return;
    }
    openKitsDialog(this.dialogs, { instrument: track.instrument?.type });
  }

  protected downloadKit(instrument: Instrument): void {
    openKitsDialog(this.dialogs, { download: [instrument.kit], instrument: instrument.type });
  }

  protected rename(track: Track, input: HTMLInputElement): void {
    if (!input.value.trim()) input.value = track.name;
    else this.edits.renameTrack(track.id, input.value);
  }

  protected setDevice(track: Track, id: string): void {
    const device = this.audioDevices.inputs().find((d) => d.id === id);
    this.edits.setTrackInput(track.id, device ? { deviceId: device.id, label: device.label } : undefined);
    this.calibration.set(null);
  }

  protected setChannels(track: Track, value: string): void {
    const input = track.input;
    if (!input) return;
    const channels = value === DEFAULT_CHANNELS ? undefined : value.split('+').map((c) => Number(c) - 1);
    if (sameChannels(channels, input.channels)) return;
    const { channels: _, ...rest } = input;
    this.edits.setTrackInput(track.id, channels ? { ...rest, channels } : rest);
  }

  protected async calibrate(track: Track): Promise<void> {
    this.calibration.set(null);
    try {
      const input = await this.inputs.resolve(track);
      const latency = await this.recorder.calibrate(input);
      this.calibration.set(
        latency === null
          ? { text: this.i18n.t('latency.failed'), failed: true }
          : { text: this.i18n.t('latency.done', { ms: Math.round(latency * 1000) }), failed: false },
      );
    } catch (err) {
      this.calibration.set({ text: this.i18n.t('record.error', { message: String((err as Error)?.message ?? err) }), failed: true });
    }
  }

  protected stateLabel(track: Track) {
    if (track.muted) return 'trackInfo.muted' as const;
    if (trackGroupOf(this.montages.montage(), track)?.muted) return 'trackInfo.groupMuted' as const;
    if (track.solo) return 'trackInfo.solo' as const;
    return 'trackInfo.active' as const;
  }

  protected readonly isMidiTrack = isMidiTrack;
  protected readonly isChartTrack = isChartTrack;
  protected readonly isRouteTrack = isRouteTrack;
  protected readonly formatDuration = formatDuration;
  protected readonly routes = inject(RouteService);
  protected readonly routeDialogs = inject(RouteDialogService);

  protected envelopePoints(track: Track): number {
    return audioClips(track).reduce((n, c) => n + (c.envelope?.length ?? 0), 0);
  }
}
