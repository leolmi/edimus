import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  ElementRef,
  computed,
  effect,
  inject,
  signal,
  untracked,
  viewChild,
} from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import { MatMenuModule } from '@angular/material/menu';
import { MatProgressSpinnerModule } from '@angular/material/progress-spinner';
import { MatTooltipModule } from '@angular/material/tooltip';
import { PlaybackService } from '../../core/audio/playback.service';
import { I18nService } from '../../core/i18n/i18n.service';
import { TranslationKey } from '../../core/i18n/it';
import { TranslatePipe } from '../../core/i18n/translate.pipe';
import { autoResolution, rowName, rowOrder } from '../../core/instruments/drum-grid';
import { InstrumentService } from '../../core/instruments/instrument.service';
import { DrumKit, kitPiece } from '../../core/instruments/kit';
import { clipBeats, setHit, withMidiClip } from '../../core/montage/midi';
import { MidiClip, MidiNote, Montage, Track, beatLength, isMidiClip, isMidiTrack } from '../../core/montage/montage.model';
import { MontageService } from '../../core/montage/montage.service';
import { TimelineService } from '../../core/timeline/timeline.service';
import { ThemeColorsService } from '../../core/theme-colors.service';
import { Size, prepareCanvas } from '../timeline/canvas';

/** Width of the column of the piece names (px). */
const LABEL_WIDTH = 112;
/** Height of the bar numbers on top (px). */
const HEADER_HEIGHT = 20;
const ROW_HEIGHT = 22;
/** Width of a beat (px): default and zoom limits. */
const BEAT_WIDTH = 64;
const MIN_BEAT_WIDTH = 24;
const MAX_BEAT_WIDTH = 320;
/** Height of the editor (px): default and limits of the resize. */
const HEIGHT = 260;
const MIN_HEIGHT = 140;
const MAX_HEIGHT = 700;
/** Resolutions offered (steps per whole note). */
const RESOLUTIONS = [4, 8, 12, 16, 24, 32] as const;
/** Pieces always shown, also without hits: kick, snare, closed hi-hat. */
const BASE_ROWS = [36, 38, 42];
/** Velocity of a hit put with a click, with Shift (accent) and with Alt (ghost note), as the grid of the AI. */
const VEL_NORMAL = 96;
const VEL_ACCENT = 120;
const VEL_GHOST = 40;
/** Vertical movement (px) that turns a click on a hit into a velocity drag. */
const DRAG_THRESHOLD = 3;
/** Velocity change of a wheel notch on a hit. */
const WHEEL_VEL = 6;
/** Quiet time (ms) after which the velocity changes of the wheel become one undo step. */
const WHEEL_COMMIT = 600;

/** A row of the editor: a piece of the kit, with the other notes playing it. */
interface Row {
  note: number;
  /** Notes shown on this row: the piece and its aliases. */
  notes: number[];
  name: string;
  label: string;
}

type Gesture =
  | { kind: 'paint'; from: Montage; row: Row; vel: number; steps: Set<number> }
  | { kind: 'hit'; from: Montage; row: Row; beat: number; hit: MidiNote; y: number; moved: boolean };

/**
 * Note editor of a drum clip, under the tracks: one row per piece, one cell per step of the grid. A click puts
 * or removes a hit, a vertical drag or the wheel on a hit changes its velocity; the playhead runs across it.
 */
@Component({
  selector: 'app-drum-editor',
  imports: [MatButtonModule, MatIconModule, MatMenuModule, MatProgressSpinnerModule, MatTooltipModule, TranslatePipe],
  template: `
    <div
      class="resize"
      [matTooltip]="'midiEditor.resize' | t"
      matTooltipShowDelay="600"
      (pointerdown)="onResizeDown($event)"
      (pointermove)="onResizeMove($event)"
      (pointerup)="resizing = undefined"
      (pointercancel)="resizing = undefined"
      (dblclick)="height.set(defaultHeight)"
    ></div>
    @if (target(); as t) {
      <header class="head">
        <mat-icon class="kind">edit_note</mat-icon>
        <span class="title" [title]="t.track.name">{{ t.track.name }}</span>
        <span class="details">{{ 'midi.clipLabel' | t: { bpm: bpmLabel(t.clip), meter: t.clip.beatsPerBar + '/4', bars: t.clip.bars } }}</span>
        @if (montages.locked()) {
          <span class="details locked"><mat-icon>lock</mat-icon>{{ 'midiEditor.locked' | t }}</span>
        }
        <span class="status">{{ status() }}</span>
        <button mat-button class="resolution" [matMenuTriggerFor]="resolutionMenu">
          {{ 'midiEditor.resolution' | t: { r: shortResolution(resolution()) } }}
          <mat-icon iconPositionEnd>arrow_drop_down</mat-icon>
        </button>
        <mat-menu #resolutionMenu="matMenu">
          @for (r of resolutions; track r) {
            <button mat-menu-item (click)="chosenResolution.set(r)">
              <mat-icon>{{ r === resolution() ? 'check' : '' }}</mat-icon>{{ resolutionKey(r) | t }}
            </button>
          }
        </mat-menu>
        <button
          mat-icon-button
          class="small"
          [class.active]="allPieces()"
          (click)="allPieces.set(!allPieces())"
          [matTooltip]="(allPieces() ? 'midiEditor.usedPieces' : 'midiEditor.allPieces') | t"
        >
          <mat-icon>{{ allPieces() ? 'unfold_less' : 'unfold_more' }}</mat-icon>
        </button>
        <button mat-icon-button class="small" [matTooltip]="'midiEditor.hint' | t">
          <mat-icon>help_outline</mat-icon>
        </button>
        <button mat-icon-button class="small" (click)="close()" [matTooltip]="'midiEditor.close' | t">
          <mat-icon>close</mat-icon>
        </button>
      </header>
      @if (kit(); as kit) {
        <div #scroller class="scroller" (scroll)="onScroll()" (wheel)="onWheel($event)">
          <canvas
            #canvas
            (pointerdown)="onDown($event)"
            (pointermove)="onMove($event)"
            (pointerup)="onUp($event)"
            (pointercancel)="onUp($event)"
            (pointerleave)="hover.set(null)"
            (contextmenu)="$event.preventDefault()"
          ></canvas>
          <div class="extent" [style.width.px]="contentWidth()" [style.height.px]="extentHeight()"></div>
        </div>
      } @else {
        <div class="loading">
          @if (kitState()?.status === 'error') {
            <mat-icon>error</mat-icon>
            <span>{{ 'midiEditor.error' | t: { message: kitError() } }}</span>
          } @else {
            <mat-progress-spinner mode="indeterminate" diameter="20" />
            <span>{{ 'midiEditor.loading' | t }}</span>
          }
        </div>
      }
    }
  `,
  styles: `
    :host {
      position: relative;
      display: flex;
      flex-direction: column;
      flex: none;
      min-height: 0;
      background: var(--mat-sys-surface-container-low);
      border-top: 1px solid var(--mat-sys-outline-variant);
    }
    .resize {
      position: absolute;
      top: -3px;
      left: 0;
      right: 0;
      height: 6px;
      z-index: 2;
      cursor: row-resize;
      &:hover {
        background: color-mix(in srgb, var(--mat-sys-primary) 40%, transparent);
      }
    }
    .head {
      display: flex;
      align-items: center;
      gap: 8px;
      flex: none;
      height: 36px;
      padding: 0 4px 0 12px;
      border-bottom: 1px solid var(--mat-sys-outline-variant);
      font: var(--mat-sys-body-small);
      color: var(--mat-sys-on-surface-variant);
    }
    .kind {
      color: var(--mat-sys-primary);
    }
    .title {
      font: var(--mat-sys-title-small);
      color: var(--mat-sys-on-surface);
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
      max-width: 240px;
    }
    .details {
      display: flex;
      align-items: center;
      gap: 4px;
      white-space: nowrap;
    }
    .locked mat-icon {
      font-size: 16px;
      width: 16px;
      height: 16px;
    }
    .status {
      flex: 1 1 auto;
      min-width: 0;
      text-align: right;
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
      font-variant-numeric: tabular-nums;
    }
    .resolution {
      flex: none;
    }
    .small {
      --mat-icon-button-state-layer-size: 28px;
      --mat-icon-button-icon-size: 18px;
      --mat-icon-button-icon-color: var(--mat-sys-on-surface-variant);
      flex: none;
      &.active {
        --mat-icon-button-icon-color: var(--mat-sys-primary);
      }
    }
    .scroller {
      flex: 1 1 auto;
      min-height: 0;
      overflow: auto;
    }
    canvas {
      position: sticky;
      left: 0;
      top: 0;
      display: block;
    }
    .loading {
      display: flex;
      align-items: center;
      justify-content: center;
      gap: 8px;
      flex: 1 1 auto;
      color: var(--mat-sys-on-surface-variant);
      font: var(--mat-sys-body-medium);
    }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { '[style.height.px]': 'height()' },
})
export class DrumEditorComponent {
  protected readonly montages = inject(MontageService);
  private readonly timeline = inject(TimelineService);
  private readonly instruments = inject(InstrumentService);
  private readonly playback = inject(PlaybackService);
  private readonly theme = inject(ThemeColorsService);
  private readonly i18n = inject(I18nService);

  private readonly scroller = viewChild<ElementRef<HTMLElement>>('scroller');
  private readonly canvas = viewChild<ElementRef<HTMLCanvasElement>>('canvas');

  protected readonly resolutions = RESOLUTIONS;
  protected readonly defaultHeight = HEIGHT;
  protected readonly height = signal(HEIGHT);
  /** Resolution chosen from the menu; null: the one that holds the notes of the clip. */
  protected readonly chosenResolution = signal<number | null>(null);
  protected readonly allPieces = signal(false);
  /** Rows emptied while editing: they stay until the editor shows another clip. */
  private readonly keptRows = signal<ReadonlySet<number>>(new Set());
  private readonly beatWidth = signal(BEAT_WIDTH);
  private readonly scroll = signal({ x: 0, y: 0 });
  private readonly viewport = signal<Size>({ width: 0, height: 0 });
  /** Cell under the pointer (row index and step). */
  protected readonly hover = signal<{ row: number; step: number } | null>(null);
  private gesture?: Gesture;
  protected resizing?: { y: number; height: number };
  /** Wheel on a hit: state before the first notch, committed when the wheel rests. */
  private wheel?: { from: Montage; timer: ReturnType<typeof setTimeout> };

  /** The clip open, with its track; null when gone (deleted, undone, another montage). */
  protected readonly target = computed<{ clip: MidiClip; track: Track } | null>(() => {
    const id = this.timeline.midiEditorClipId();
    for (const track of this.montages.montage().tracks) {
      const clip = track.clips.find((c) => c.id === id);
      if (clip) return isMidiClip(clip) && isMidiTrack(track) ? { clip, track } : null;
    }
    return null;
  });
  protected readonly kitState = computed(() => {
    const kit = this.target()?.track.instrument?.kit;
    return kit ? this.instruments.kits()[kit] : undefined;
  });
  protected readonly kit = computed<DrumKit | null>(() => {
    const state = this.kitState();
    return state?.status === 'ready' ? state.loaded.kit : null;
  });
  protected readonly kitError = computed(() => {
    const state = this.kitState();
    return state?.status === 'error' ? state.error : '';
  });

  protected readonly resolution = computed(() => this.chosenResolution() ?? autoResolution(this.target()?.clip.notes ?? []));
  private readonly perBeat = computed(() => this.resolution() / 4);
  private readonly stepWidth = computed(() => this.beatWidth() / this.perBeat());

  /** Row of a note: its piece in the kit (aliases on the row of the piece), or the note itself. */
  private rowNote(kit: DrumKit, note: number): number {
    return kitPiece(kit, note)?.note ?? note;
  }

  /** Rows from the top: the pieces used and the usual ones (all, on request), the kick at the bottom as in the notation. */
  protected readonly rows = computed<Row[]>(() => {
    const kit = this.kit();
    const clip = this.target()?.clip;
    if (!kit || !clip) return [];
    const notes = new Set<number>([...BASE_ROWS.filter((n) => kit.notes[n]), ...this.keptRows()]);
    for (const n of clip.notes) notes.add(this.rowNote(kit, n.note));
    if (this.allPieces()) for (const n of Object.keys(kit.notes)) notes.add(Number(n));
    const aliases = Object.entries(kit.aliases ?? {});
    return [...notes]
      .sort((a, b) => rowOrder(b) - rowOrder(a))
      .map((note) => {
        const name = rowName(kit, note);
        const key = `drum.${name}` as TranslationKey;
        const label = this.i18n.t(key);
        return { note, notes: [note, ...aliases.filter(([, to]) => to === note).map(([from]) => Number(from))], name, label: label === key ? name : label };
      });
  });

  protected readonly contentWidth = computed(() => LABEL_WIDTH + clipBeats(this.target()?.clip ?? { bars: 1, beatsPerBar: 4 } as MidiClip) * this.beatWidth() + 24);
  private readonly contentHeight = computed(() => HEADER_HEIGHT + this.rows().length * ROW_HEIGHT);
  /** Height of the block after the canvas that makes the scroll area as tall as the rows. */
  protected readonly extentHeight = computed(() => Math.max(0, this.contentHeight() - this.viewport().height));

  /** What is under the pointer: bar, beat, piece and velocity. */
  protected readonly status = computed(() => {
    const hover = this.hover();
    const clip = this.target()?.clip;
    const row = hover && this.rows()[hover.row];
    if (!hover || !clip || !row) return '';
    const beat = hover.step / this.perBeat();
    const bar = Math.floor(beat / clip.beatsPerBar + 1e-9);
    const params = { bar: bar + 1, beat: Math.round((beat - bar * clip.beatsPerBar + 1) * 1000) / 1000, piece: row.label };
    const hit = this.hitAt(clip, row, beat);
    return hit ? this.i18n.t('midiEditor.cellVel', { ...params, vel: hit.vel }) : this.i18n.t('midiEditor.cell', params);
  });

  constructor() {
    // the size of the scroll area: the canvas covers what is visible of it
    const observer = new ResizeObserver(() => this.measure());
    let observed: HTMLElement | undefined;
    effect(() => {
      const el = this.scroller()?.nativeElement;
      if (el === observed) return;
      if (observed) observer.unobserve(observed);
      observed = el;
      if (el) {
        observer.observe(el);
        untracked(() => this.measure());
      }
    });
    inject(DestroyRef).onDestroy(() => {
      observer.disconnect();
      this.flushWheel();
    });
    // the clip gone: close; another clip: its own rows and the grid that holds its notes
    effect(() => {
      if (!this.target()) untracked(() => this.close());
    });
    let shown: string | null = null;
    effect(() => {
      const id = this.timeline.midiEditorClipId();
      if (id === shown) return;
      shown = id;
      untracked(() => {
        this.keptRows.set(new Set());
        this.chosenResolution.set(null);
        this.scroller()?.nativeElement.scrollTo(0, 0);
      });
    });
    effect(() => this.draw());
  }

  protected close(): void {
    this.timeline.midiEditorClipId.set(null);
  }

  protected bpmLabel(clip: MidiClip): string {
    return String(Math.round(clip.bpm * 100) / 100);
  }

  protected resolutionKey(r: number): TranslationKey {
    return `midiEditor.res${r}` as TranslationKey;
  }

  protected shortResolution(r: number): string {
    return r % 3 === 0 ? `1/${(r / 3) * 2} T` : `1/${r}`;
  }

  private measure(): void {
    const el = this.scroller()?.nativeElement;
    if (!el) return;
    this.viewport.set({ width: el.clientWidth, height: el.clientHeight });
    this.scroll.set({ x: el.scrollLeft, y: el.scrollTop });
  }

  protected onScroll(): void {
    const el = this.scroller()!.nativeElement;
    this.scroll.set({ x: el.scrollLeft, y: el.scrollTop });
  }

  // --- geometry

  /** Canvas x of a beat of the clip. */
  private beatX(beat: number): number {
    return LABEL_WIDTH + beat * this.beatWidth() - this.scroll().x;
  }

  private rowY(index: number): number {
    return HEADER_HEIGHT + index * ROW_HEIGHT - this.scroll().y;
  }

  /** Pointer position on the canvas. */
  private point(event: MouseEvent): { x: number; y: number } {
    const rect = this.canvas()!.nativeElement.getBoundingClientRect();
    return { x: event.clientX - rect.left, y: event.clientY - rect.top };
  }

  private rowAt(y: number): number {
    return Math.floor((y + this.scroll().y - HEADER_HEIGHT) / ROW_HEIGHT);
  }

  private stepAt(x: number): number {
    return Math.floor((x + this.scroll().x - LABEL_WIDTH) / this.stepWidth());
  }

  private hitAt(clip: MidiClip, row: Row, beat: number): MidiNote | undefined {
    return clip.notes.find((n) => row.notes.includes(n.note) && Math.abs(n.beat - beat) < 1e-6);
  }

  // --- drawing

  private draw(): void {
    const canvas = this.canvas()?.nativeElement;
    const target = this.target();
    const size = this.viewport();
    const rows = this.rows();
    const colors = this.theme.colors();
    const hover = this.hover();
    const scroll = this.scroll();
    const position = this.playback.position();
    this.beatWidth();
    this.resolution();
    if (!canvas || !target || !size.width || !size.height) return;
    const { clip } = target;
    const ctx = prepareCanvas(canvas, size);
    const beats = clipBeats(clip);
    const perBeat = this.perBeat();
    const stepWidth = this.stepWidth();
    const beatWidth = this.beatWidth();
    const gridRight = Math.min(size.width, this.beatX(beats));
    const rowsBottom = Math.min(size.height, this.rowY(rows.length));

    // grid area: every other bar shaded, rows, step, beat and bar lines
    ctx.save();
    ctx.beginPath();
    ctx.rect(LABEL_WIDTH, HEADER_HEIGHT, size.width - LABEL_WIDTH, size.height - HEADER_HEIGHT);
    ctx.clip();
    const firstBeat = Math.max(0, Math.floor((scroll.x) / beatWidth));
    const lastBeat = Math.min(beats, Math.ceil((scroll.x + size.width - LABEL_WIDTH) / beatWidth));
    ctx.fillStyle = colors.grid;
    ctx.globalAlpha = 0.25;
    for (let bar = Math.floor(firstBeat / clip.beatsPerBar); bar * clip.beatsPerBar < lastBeat; bar++) {
      if (bar % 2) ctx.fillRect(this.beatX(bar * clip.beatsPerBar), HEADER_HEIGHT, clip.beatsPerBar * beatWidth, rowsBottom - HEADER_HEIGHT);
    }
    if (hover && hover.row < rows.length) {
      ctx.fillStyle = colors.text;
      ctx.globalAlpha = 0.12;
      ctx.fillRect(LABEL_WIDTH, this.rowY(hover.row), gridRight - LABEL_WIDTH, ROW_HEIGHT);
      ctx.fillRect(this.beatX(hover.step / perBeat), HEADER_HEIGHT, stepWidth, rowsBottom - HEADER_HEIGHT);
    }
    ctx.globalAlpha = 1;
    ctx.lineWidth = 1;
    for (let i = 0; i <= rows.length; i++) {
      const y = Math.round(this.rowY(i)) + 0.5;
      ctx.strokeStyle = colors.grid;
      ctx.beginPath();
      ctx.moveTo(LABEL_WIDTH, y);
      ctx.lineTo(gridRight, y);
      ctx.stroke();
    }
    for (let step = firstBeat * perBeat; step <= lastBeat * perBeat; step++) {
      const beat = step / perBeat;
      const x = Math.round(this.beatX(beat)) + 0.5;
      const isBar = Math.abs(beat / clip.beatsPerBar - Math.round(beat / clip.beatsPerBar)) < 1e-9;
      const isBeat = step % perBeat === 0;
      if (!isBeat && stepWidth < 6) continue;
      ctx.strokeStyle = isBar ? colors.axis : colors.grid;
      ctx.globalAlpha = isBar || isBeat ? 1 : 0.45;
      ctx.beginPath();
      ctx.moveTo(x, HEADER_HEIGHT);
      ctx.lineTo(x, rowsBottom);
      ctx.stroke();
    }
    ctx.globalAlpha = 1;

    // the hits: a block on their cell as tall as their velocity; off the grid a thin mark at their exact place
    const kit = this.kit();
    const rowIndex = new Map<number, number>();
    rows.forEach((r, i) => r.notes.forEach((n) => rowIndex.set(n, i)));
    ctx.fillStyle = colors.waveform;
    for (const n of clip.notes) {
      if (n.beat < firstBeat - 1 || n.beat > lastBeat) continue;
      const i = rowIndex.get(kit ? this.rowNote(kit, n.note) : n.note);
      if (i === undefined) continue;
      const step = n.beat * perBeat;
      const onGrid = Math.abs(step - Math.round(step)) < 1e-6;
      const full = ROW_HEIGHT - 6;
      const h = Math.max(4, Math.round(full * (0.3 + (0.7 * n.vel) / 127)));
      const y = this.rowY(i) + 3 + full - h;
      ctx.globalAlpha = 0.45 + (0.55 * n.vel) / 127;
      if (onGrid) ctx.fillRect(this.beatX(n.beat) + 1.5, y, Math.max(2, stepWidth - 3), h);
      else ctx.fillRect(this.beatX(n.beat) - 1, y, 3, h);
    }
    ctx.globalAlpha = 1;
    // the playhead, when inside the clip
    const at = (position - clip.start) / beatLength(clip);
    if (at >= 0 && at <= beats) {
      ctx.fillStyle = colors.error;
      ctx.fillRect(Math.round(this.beatX(at)), HEADER_HEIGHT, 1, rowsBottom - HEADER_HEIGHT);
    }
    ctx.restore();

    // header: bar numbers and beat ticks
    ctx.save();
    ctx.beginPath();
    ctx.rect(LABEL_WIDTH, 0, size.width - LABEL_WIDTH, HEADER_HEIGHT);
    ctx.clip();
    ctx.font = colors.font;
    ctx.textBaseline = 'middle';
    for (let beat = firstBeat; beat <= lastBeat; beat++) {
      const x = Math.round(this.beatX(beat)) + 0.5;
      const isBar = beat % clip.beatsPerBar === 0;
      ctx.strokeStyle = isBar ? colors.axis : colors.grid;
      ctx.beginPath();
      ctx.moveTo(x, isBar ? 0 : HEADER_HEIGHT - 6);
      ctx.lineTo(x, HEADER_HEIGHT);
      ctx.stroke();
      if (isBar && beat < beats) {
        ctx.fillStyle = colors.text;
        ctx.fillText(String(beat / clip.beatsPerBar + 1), x + 4, HEADER_HEIGHT / 2);
      }
    }
    if (at >= 0 && at <= beats) {
      ctx.fillStyle = colors.error;
      ctx.fillRect(Math.round(this.beatX(at)), 0, 1, HEADER_HEIGHT);
    }
    ctx.restore();
    ctx.strokeStyle = colors.grid;
    ctx.beginPath();
    ctx.moveTo(0, HEADER_HEIGHT - 0.5);
    ctx.lineTo(size.width, HEADER_HEIGHT - 0.5);
    ctx.stroke();

    // names of the pieces
    ctx.save();
    ctx.beginPath();
    ctx.rect(0, HEADER_HEIGHT, LABEL_WIDTH, size.height - HEADER_HEIGHT);
    ctx.clip();
    ctx.font = colors.font;
    ctx.textBaseline = 'middle';
    rows.forEach((row, i) => {
      const y = this.rowY(i);
      if (y + ROW_HEIGHT < HEADER_HEIGHT || y > size.height) return;
      if (hover?.row === i) {
        ctx.fillStyle = colors.text;
        ctx.globalAlpha = 0.12;
        ctx.fillRect(0, y, LABEL_WIDTH, ROW_HEIGHT);
        ctx.globalAlpha = 1;
      }
      ctx.fillStyle = colors.beat;
      ctx.fillText(this.fit(ctx, row.label, LABEL_WIDTH - 16), 8, y + ROW_HEIGHT / 2);
      ctx.strokeStyle = colors.grid;
      ctx.beginPath();
      ctx.moveTo(0, Math.round(y + ROW_HEIGHT) + 0.5);
      ctx.lineTo(LABEL_WIDTH, Math.round(y + ROW_HEIGHT) + 0.5);
      ctx.stroke();
    });
    ctx.restore();
    ctx.strokeStyle = colors.axis;
    ctx.beginPath();
    ctx.moveTo(LABEL_WIDTH - 0.5, 0);
    ctx.lineTo(LABEL_WIDTH - 0.5, size.height);
    ctx.stroke();
  }

  /** A text cut with an ellipsis to fit `width`. */
  private fit(ctx: CanvasRenderingContext2D, text: string, width: number): string {
    if (ctx.measureText(text).width <= width) return text;
    let cut = text;
    while (cut.length > 1 && ctx.measureText(cut + '…').width > width) cut = cut.slice(0, -1);
    return cut + '…';
  }

  // --- gestures

  protected onDown(event: PointerEvent): void {
    const target = this.target();
    const kit = target?.track.instrument?.kit;
    if (event.button !== 0 || !target || !kit) return;
    this.flushWheel();
    const { x, y } = this.point(event);
    const { clip } = target;
    // on the bar numbers: the playhead there
    if (y < HEADER_HEIGHT) {
      if (x >= LABEL_WIDTH) this.playback.seek(clip.start + Math.max(0, Math.min(clipBeats(clip), (x + this.scroll().x - LABEL_WIDTH) / this.beatWidth())) * beatLength(clip));
      return;
    }
    const row = this.rows()[this.rowAt(y)];
    if (!row) return;
    // on a name: listen to the piece
    if (x < LABEL_WIDTH) {
      this.playback.audition(kit, row.note, VEL_NORMAL);
      return;
    }
    if (this.montages.locked()) return;
    const step = this.stepAt(x);
    const beat = step / this.perBeat();
    if (step < 0 || beat >= clipBeats(clip) - 1e-9) return;
    (event.target as HTMLElement).setPointerCapture(event.pointerId);
    const from = this.montages.montage();
    const hit = this.hitAt(clip, row, beat);
    if (hit) {
      this.gesture = { kind: 'hit', from, row, beat, hit, y: event.clientY, moved: false };
      return;
    }
    const vel = event.shiftKey ? VEL_ACCENT : event.altKey ? VEL_GHOST : VEL_NORMAL;
    this.gesture = { kind: 'paint', from, row, vel, steps: new Set([step]) };
    this.montages.preview(withMidiClip(from, setHit(clip, beat, row.notes, row.note, vel)));
    if (!this.playback.playing()) this.playback.audition(kit, row.note, vel);
  }

  protected onMove(event: PointerEvent): void {
    const { x, y } = this.point(event);
    const gesture = this.gesture;
    const clip = this.target()?.clip;
    if (!gesture || !clip) {
      const row = this.rowAt(y);
      const step = this.stepAt(x);
      const inside = y >= HEADER_HEIGHT && x >= LABEL_WIDTH && row < this.rows().length && step >= 0 && step / this.perBeat() < clipBeats(clip ?? ({ bars: 0, beatsPerBar: 4 } as MidiClip));
      const current = this.hover();
      if (!inside) this.hover.set(null);
      else if (current?.row !== row || current.step !== step) this.hover.set({ row, step });
      return;
    }
    if (gesture.kind === 'paint') {
      // dragging along: the cells passed on the same row get a hit too
      const step = this.stepAt(x);
      const beat = step / this.perBeat();
      if (step < 0 || beat >= clipBeats(clip) - 1e-9 || gesture.steps.has(step)) return;
      gesture.steps.add(step);
      if (this.hitAt(clip, gesture.row, beat)) return;
      this.montages.preview(withMidiClip(this.montages.montage(), setHit(clip, beat, gesture.row.notes, gesture.row.note, gesture.vel)));
      this.hover.set({ row: this.rows().indexOf(gesture.row), step });
      return;
    }
    // a hit dragged up or down: its velocity
    const dy = gesture.y - event.clientY;
    if (!gesture.moved && Math.abs(dy) < DRAG_THRESHOLD) return;
    gesture.moved = true;
    const base = this.clipIn(gesture.from, clip.id);
    if (base) this.montages.preview(withMidiClip(gesture.from, setHit(base, gesture.beat, gesture.row.notes, gesture.hit.note, gesture.hit.vel + Math.round(dy / 2))));
  }

  protected onUp(event: PointerEvent): void {
    const gesture = this.gesture;
    this.gesture = undefined;
    if (!gesture) return;
    (event.target as HTMLElement).releasePointerCapture?.(event.pointerId);
    if (gesture.kind === 'hit' && !gesture.moved && event.type === 'pointerup') {
      // a click on a hit: it goes away (its row stays)
      const base = this.clipIn(gesture.from, this.target()?.clip.id ?? '');
      if (base) this.montages.preview(withMidiClip(gesture.from, setHit(base, gesture.beat, gesture.row.notes, gesture.hit.note, null)));
      this.keptRows.update((rows) => new Set(rows).add(gesture.row.note));
    }
    this.montages.commit(gesture.from);
  }

  /** Wheel: on a hit its velocity, with Ctrl the zoom, else the scroll of the area. */
  protected onWheel(event: WheelEvent): void {
    if (event.ctrlKey) {
      event.preventDefault();
      const { x } = this.point(event);
      const el = this.scroller()!.nativeElement;
      const beatAt = (x + el.scrollLeft - LABEL_WIDTH) / this.beatWidth();
      const width = Math.min(MAX_BEAT_WIDTH, Math.max(MIN_BEAT_WIDTH, this.beatWidth() * (event.deltaY < 0 ? 1.15 : 1 / 1.15)));
      this.beatWidth.set(width);
      // the beat under the pointer stays there
      queueMicrotask(() => (el.scrollLeft = Math.max(0, LABEL_WIDTH + beatAt * width - x)));
      return;
    }
    const target = this.target();
    if (!target || this.montages.locked() || this.gesture) return;
    const { x, y } = this.point(event);
    const row = this.rows()[this.rowAt(y)];
    const step = this.stepAt(x);
    if (!row || x < LABEL_WIDTH || y < HEADER_HEIGHT || step < 0) return;
    const beat = step / this.perBeat();
    const hit = this.hitAt(target.clip, row, beat);
    if (!hit) return;
    event.preventDefault();
    if (this.wheel) clearTimeout(this.wheel.timer);
    const from = this.wheel?.from ?? this.montages.montage();
    const vel = Math.max(1, Math.min(127, hit.vel + (event.deltaY < 0 ? WHEEL_VEL : -WHEEL_VEL)));
    this.montages.preview(withMidiClip(this.montages.montage(), setHit(target.clip, beat, row.notes, hit.note, vel)));
    this.wheel = { from, timer: setTimeout(() => this.flushWheel(), WHEEL_COMMIT) };
  }

  /** The velocity changes of the wheel as one undo step. */
  private flushWheel(): void {
    const wheel = this.wheel;
    if (!wheel) return;
    clearTimeout(wheel.timer);
    this.wheel = undefined;
    this.montages.commit(wheel.from);
  }

  private clipIn(montage: Montage, id: string): MidiClip | undefined {
    for (const track of montage.tracks) {
      const clip = track.clips.find((c) => c.id === id);
      if (clip) return isMidiClip(clip) ? clip : undefined;
    }
    return undefined;
  }

  // --- height

  protected onResizeDown(event: PointerEvent): void {
    if (event.button !== 0) return;
    (event.target as HTMLElement).setPointerCapture(event.pointerId);
    this.resizing = { y: event.clientY, height: this.height() };
  }

  protected onResizeMove(event: PointerEvent): void {
    if (!this.resizing) return;
    this.height.set(Math.max(MIN_HEIGHT, Math.min(MAX_HEIGHT, this.resizing.height + this.resizing.y - event.clientY)));
  }
}
