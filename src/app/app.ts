import { Component, DestroyRef, ElementRef, computed, inject, signal } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatDividerModule } from '@angular/material/divider';
import { MatIconModule } from '@angular/material/icon';
import { MatMenuModule } from '@angular/material/menu';
import { MatToolbarModule } from '@angular/material/toolbar';
import { MatTooltipModule } from '@angular/material/tooltip';
import { MatDialog } from '@angular/material/dialog';
import { MatProgressBarModule } from '@angular/material/progress-bar';
import { ExportService } from './core/audio/export.service';
import { MixService } from './core/audio/mix.service';
import { I18nService } from './core/i18n/i18n.service';
import { AiBridgeService } from './core/ai/ai-bridge.service';
import { AiOfferService } from './core/ai/ai-offer.service';
import { PlaybackService } from './core/audio/playback.service';
import { RecordingService } from './core/audio/recording.service';
import { DocumentService } from './core/document.service';
import { EditService } from './core/edit.service';
import { formatDuration, formatPrecise } from './core/format';
import { TranslatePipe } from './core/i18n/translate.pipe';
import { MontageService } from './core/montage/montage.service';
import { rowAt, toMontageTime } from './core/montage/route';
import { RouteService } from './core/route.service';
import { MAX_VOLUME_DB, SettingsService } from './core/settings.service';
import { TimelineService } from './core/timeline/timeline.service';
import { UpdateService } from './core/update.service';
import { ClipBarComponent } from './features/timeline/clip-bar.component';
import { TrackPanelComponent } from './features/track-panel/track-panel.component';
import { BarMarkingPanelComponent } from './features/timeline/bar-marking-panel.component';
import { ChartEditorComponent } from './features/chart-editor/chart-editor.component';
import { DrumEditorComponent } from './features/midi-editor/drum-editor.component';
import { HelpDialogComponent, HelpTab } from './features/help/help-dialog.component';
import { LeadSheetDialogComponent } from './features/leadsheet/leadsheet-dialog.component';
import { SettingsDialogComponent } from './features/settings/settings-dialog.component';
import { TimelineComponent } from './features/timeline/timeline.component';
import { MasterStripComponent } from './features/master/master-strip.component';
import { KnobComponent } from './shared/controls/knob.component';

/** Keys that still work with the montage locked. */
const LISTENING_KEYS = new Set(['Space', 'Home', 'End', 'Backspace', 'KeyB', 'Escape']);

@Component({
  selector: 'app-root',
  host: { '(window:keydown)': 'onKeydown($event)', '(window:keyup)': 'onKeyup($event)', '(window:blur)': 'edits.endNudge()' },
  imports: [
    MatToolbarModule,
    MatButtonModule,
    MatIconModule,
    MatMenuModule,
    MatDividerModule,
    MatTooltipModule,
    MatProgressBarModule,
    KnobComponent,
    MasterStripComponent,
    TranslatePipe,
    TimelineComponent,
    ClipBarComponent,
    TrackPanelComponent,
    BarMarkingPanelComponent,
    ChartEditorComponent,
    DrumEditorComponent,
  ],
  templateUrl: './app.html',
  styleUrl: './app.scss',
})
export class App {
  protected readonly settings = inject(SettingsService);
  protected readonly montages = inject(MontageService);
  protected readonly timeline = inject(TimelineService);
  protected readonly playback = inject(PlaybackService);
  protected readonly routes = inject(RouteService);
  protected readonly recorder = inject(RecordingService);
  protected readonly documents = inject(DocumentService);
  protected readonly edits = inject(EditService);
  protected readonly exporter = inject(ExportService);
  private readonly mixer = inject(MixService);
  private readonly i18n = inject(I18nService);
  /** Started with the app: connects this window to the MCP server when it runs. */
  private readonly ai = inject(AiBridgeService);
  private readonly dialogs = inject(MatDialog);
  private readonly updates = inject(UpdateService);
  private readonly aiOffer = inject(AiOfferService);

  constructor() {
    void this.startup();
    // the width of the window (the toolbar spans it) decides how much of the toolbar fits
    const host = inject(ElementRef<HTMLElement>).nativeElement;
    const observer = new ResizeObserver(() => this.width.set(host.clientWidth));
    observer.observe(host);
    inject(DestroyRef).onDestroy(() => observer.disconnect());
  }

  /** What the app may ask at startup, one thing at a time. */
  private async startup(): Promise<void> {
    await this.updates.startup();
    await this.aiOffer.startup();
    this.updates.startupCheck();
  }

  /** Width of the window: the toolbar follows it. */
  protected readonly width = signal(Infinity);
  /**
   * How much of the toolbar goes into the "more" menu as the window narrows: 1 the zoom, 2 the
   * editing commands (and the export keeps only its icon), 3 new, save as and the listening
   * volume slider, 4 undo, redo and the logo.
   */
  protected readonly compact = computed(() => {
    const width = this.width();
    return width > 1440 ? 0 : width > 1300 ? 1 : width > 900 ? 2 : width > 720 ? 3 : 4;
  });

  /** Locks the montage against edits, or unlocks it; a track in recording mode leaves it. */
  protected toggleLock(): void {
    if (this.recorder.state() !== 'idle') return;
    this.recorder.disarm();
    this.edits.toggleLock();
  }

  /** Listening volume on a knob in dB, as the volume of the tracks. */
  protected readonly minVolumeDb = -30;
  protected readonly maxVolumeDb = MAX_VOLUME_DB;
  protected readonly volumeDb = computed(() => {
    const volume = this.settings.volume();
    return volume > 0 ? Math.max(this.minVolumeDb, Math.round(40 * Math.log10(volume)) / 2) : this.minVolumeDb;
  });
  protected readonly volumeLabel = computed(() => {
    const muted = this.settings.muted() ? this.i18n.t('volume.muted') : null;
    return (db: number) => muted ?? `${db > 0 ? '+' : ''}${db.toFixed(1)} dB`;
  });
  protected readonly halfDb = (db: number) => Math.round(db * 2) / 2;
  /** The value is not written under the knob: the tooltip tells it. */
  protected readonly volumeTooltip = computed(() => `${this.volumeLabel()(this.volumeDb())} · ${this.i18n.t('volume.hint')}`);

  protected setVolumeDb(db: number, persist = true): void {
    this.settings.setVolume(10 ** (db / 20), persist);
  }

  /**
   * The large clock of the status bar, to the millisecond: the playhead or, along a sequence, the time from the
   * beginning of the route (a dash where the route never goes).
   */
  protected readonly clock = computed(() => {
    const time = this.routes.active() ? this.playback.routeTime() : this.playback.position();
    return time === null ? '–' : formatPrecise(time);
  });
  /** Length of the montage: up to the end of its last clip. */
  protected readonly length = computed(() => formatDuration(this.timeline.duration()));

  /** Icon of the play mode in use. */
  protected readonly modeIcon = computed(() => (this.routes.active() ? 'route' : this.routes.mode() === 'loop' ? 'repeat' : 'arrow_right_alt'));
  /** Along a sequence: pass, time from the beginning of the route (as the clock) and its length. */
  protected readonly routeStatus = computed(() => {
    const plan = this.routes.active();
    if (!plan) return null;
    const now = this.playback.routeTime();
    return {
      pass: now === null ? '–' : `${rowAt(plan, now) + 1}/${plan.rows}`,
      time: now === null ? '–' : formatDuration(now),
      length: formatDuration(plan.duration),
    };
  });

  /** Length of the mix without its leading and trailing silences, with its span in the tooltip. */
  protected readonly audible = computed(() => {
    const range = this.mixer.audibleRange();
    if (!range) return null;
    return {
      value: formatDuration(range.end - range.start),
      tooltip: this.i18n.t('audible.tooltip', { from: formatDuration(range.start), to: formatDuration(range.end) }),
    };
  });

  /** Selects the audible span (to crop, export or loop it). */
  protected selectAudible(): void {
    const range = this.mixer.audibleRange();
    if (range) this.timeline.range.set({ ...range });
  }

  protected showSettings(): void {
    if (this.dialogs.openDialogs.some((d) => d.componentInstance instanceof SettingsDialogComponent)) return;
    this.dialogs.open(SettingsDialogComponent, { autoFocus: 'dialog', maxWidth: '95vw' });
  }

  protected showLeadSheet(): void {
    if (this.dialogs.openDialogs.some((d) => d.componentInstance instanceof LeadSheetDialogComponent)) return;
    this.dialogs.open(LeadSheetDialogComponent, { autoFocus: 'dialog', maxWidth: '95vw' });
  }

  protected showHelp(tab: HelpTab = 'guide'): void {
    if (this.dialogs.openDialogs.some((d) => d.componentInstance instanceof HelpDialogComponent)) return;
    this.dialogs.open(HelpDialogComponent, { data: tab, autoFocus: 'dialog', maxWidth: '95vw' });
  }

  /** Releasing an arrow ends the move after a pause: holding it or pressing it again soon makes one undo step. */
  /**
   * Zoom of the buttons: around the playhead, which keeps its place on the screen; when it is out of view, the
   * view is centred on it (the wheel zooms around the pointer instead).
   */
  protected zoom(factor: number): void {
    const x = this.timeline.timeToX(this.playback.position());
    const visible = x >= 0 && x <= this.timeline.viewWidth();
    this.timeline.zoomBy(factor, visible ? x : undefined);
    if (!visible) this.timeline.centerOn(this.playback.position());
  }

  protected onKeyup(event: KeyboardEvent): void {
    if (event.code === 'ArrowLeft' || event.code === 'ArrowRight') this.edits.endNudge(true);
  }

  /**
   * Help (F1), document (Ctrl+N/O/S/Shift+S/Z/Y, Ctrl+A select all clips, Ctrl+C/X/V copy, cut and paste clips, Ctrl+L lock), transport (Space, Home, End, Backspace back to the previous marker; R records on the track in recording mode) and edit
   * (S split, E envelope, B beat grid, arrows move the selected clips, Delete, Escape) shortcuts.
   */
  protected onKeydown(event: KeyboardEvent): void {
    if (event.code === 'F1') {
      event.preventDefault();
      return this.showHelp();
    }
    // a focused menu (e.g. the input of a track) uses Space and the arrows itself
    const editing = event.target instanceof Element && event.target.closest('input, textarea, [contenteditable], mat-select');
    if (editing) return;
    // an open context menu takes its own keys (Escape closes it, and only it)
    if (event.target instanceof Element && event.target.closest('.mat-mdc-menu-panel')) return;
    // any other key closes a run of arrow moves (one undo step)
    if (event.code !== 'ArrowLeft' && event.code !== 'ArrowRight') this.edits.endNudge();
    if (this.timeline.beatMarking()) {
      // marking the 1s: Enter detects the bars, Delete / Backspace removes the selected 1, Escape ends
      const actions: Record<string, () => unknown> = {
        Enter: () => this.edits.detectBars(),
        NumpadEnter: () => this.edits.detectBars(),
        Delete: () => this.edits.removeMark(),
        Backspace: () => this.edits.removeMark(),
        Escape: () => this.edits.cancelBeatMarking(),
      };
      const action = actions[event.code];
      if (action) {
        event.preventDefault();
        void action();
        return;
      }
    }
    if (event.ctrlKey || event.metaKey) {
      const command = this.documentCommand(event.code, event.shiftKey);
      if (command) {
        event.preventDefault();
        void command();
      }
      return;
    }
    // a track in recording mode: Space (or R) records and stops instead of playing, Escape leaves the mode;
    // while recording nothing else counts
    if (this.recorder.armedTrackId()) {
      if (event.code === 'Space' || event.code === 'KeyR') {
        event.preventDefault();
        return void this.recorder.toggle();
      }
      if (event.code === 'Escape' && this.recorder.state() === 'idle') return this.recorder.disarm();
    }
    if (this.recorder.state() !== 'idle' || this.montages.isEmpty()) return;
    // locked: only the keys of listening and moving around
    if (this.montages.locked() && !LISTENING_KEYS.has(event.code)) return;
    switch (event.code) {
      case 'Space':
        event.preventDefault();
        return event.shiftKey ? this.edits.toggleLoop() : this.playback.toggle();
      case 'Home':
        event.preventDefault();
        return this.playback.seek(0, 0);
      case 'End':
        event.preventDefault();
        return this.seekEnd();
      case 'ArrowLeft':
      case 'ArrowRight':
        if (!this.timeline.selectedClipIds().length) return;
        event.preventDefault();
        return this.edits.nudge(event.code === 'ArrowRight' ? 1 : -1, event.shiftKey);
      case 'Backspace':
        // back, as the button of the transport: to the previous marker
        event.preventDefault();
        return this.edits.previousMarker();
      case 'Delete':
        event.preventDefault();
        return void this.edits.delete();
      case 'KeyS':
        event.preventDefault();
        return this.edits.split();
      case 'KeyE':
        event.preventDefault();
        return this.timeline.envelopeMode.update((on) => !on);
      case 'KeyB':
        event.preventDefault();
        return this.timeline.beatGrid.update((on) => !on);
      case 'Escape':
        return this.edits.clearSelection();
    }
  }

  /** The end of what is played: the montage, or the sequence followed. */
  private seekEnd(): void {
    const plan = this.routes.active();
    if (plan) this.playback.seek(toMontageTime(plan, plan.duration), plan.duration);
    else this.playback.seek(this.timeline.duration());
  }

  private documentCommand(code: string, shift: boolean): (() => unknown) | undefined {
    switch (code) {
      case 'Comma':
        return () => this.showSettings();
      case 'KeyN':
        return () => this.documents.reset();
      case 'KeyO':
        return () => this.documents.openDialog();
      case 'KeyE':
        return () => this.documents.exportDialog();
      case 'KeyS':
        return shift ? () => this.documents.saveAs() : () => this.documents.save();
      case 'KeyZ':
        return shift ? () => this.montages.redo() : () => this.montages.undo();
      case 'KeyY':
        return () => this.montages.redo();
      case 'KeyA':
        return () => this.edits.selectAll();
      // only with something to copy or paste: else the keys keep their usual meaning (text of the help)
      case 'KeyC':
        return this.timeline.selectedClipIds().length ? () => this.edits.copy() : undefined;
      case 'KeyX':
        return this.timeline.selectedClipIds().length ? () => this.edits.cut() : undefined;
      case 'KeyV':
        return this.edits.copiedClips() ? () => this.edits.paste() : undefined;
      case 'KeyL':
        return () => this.montages.isEmpty() || this.toggleLock();
      // group the selected clips, Shift: undo their groups (only with a selection: else the keys stay the system's)
      case 'KeyG':
        if (shift) return this.edits.canUngroup() ? () => this.edits.ungroup() : undefined;
        return this.edits.canGroup() ? () => this.edits.group() : undefined;
      default:
        return undefined;
    }
  }
}
