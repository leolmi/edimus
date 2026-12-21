import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  ElementRef,
  computed,
  effect,
  inject,
  linkedSignal,
  signal,
  untracked,
  viewChild,
} from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatDividerModule } from '@angular/material/divider';
import { MatIconModule } from '@angular/material/icon';
import { MatMenuModule, MatMenuTrigger } from '@angular/material/menu';
import { MatProgressSpinnerModule } from '@angular/material/progress-spinner';
import { MatTooltipModule } from '@angular/material/tooltip';
import { PlaybackService } from '../../core/audio/playback.service';
import { I18nService } from '../../core/i18n/i18n.service';
import { TranslationKey } from '../../core/i18n/it';
import { TranslatePipe } from '../../core/i18n/translate.pipe';
import { autoResolution, gridResolutions, rowName, rowOrder } from '../../core/instruments/drum-grid';
import { InstrumentService, KitState } from '../../core/instruments/instrument.service';
import { DrumKit, kitNotes, kitPiece, noteName, usualTop } from '../../core/instruments/kit';
import { clipBeats, copyNotes, editNotes, noteKey, pasteNotes, reachesEnd, setHit, withMidiClip, withPedal } from '../../core/montage/midi';
import { erasePedal, pedalAt, pressPedal } from '../../core/montage/pedal';
import { InstrumentType, MidiClip, MidiNote, Montage, PedalSpan, Track, beatLength, beatUnit, isCompound, isMidiClip, isMidiTrack, meterLabel } from '../../core/montage/montage.model';
import { EditService } from '../../core/edit.service';
import { MontageService } from '../../core/montage/montage.service';
import { TimelineService } from '../../core/timeline/timeline.service';
import { ThemeColorsService } from '../../core/theme-colors.service';
import { Size, prepareCanvas } from '../timeline/canvas';
import { NotePropertiesComponent } from './note-properties.component';

/** Width of the column of the piece names (px). */
const LABEL_WIDTH = 112;
/** Height of the bar numbers on top (px). */
const HEADER_HEIGHT = 20;
const ROW_HEIGHT = 22;
/** Height of the rows of an instrument with many octaves (the piano): more of its notes in view. */
const COMPACT_ROW_HEIGHT = 16;
/** Height of the lane of the pedal of a piano, always in view under the rows. */
const PEDAL_HEIGHT = 22;
/** Row index of the pedal lane (see `rowAt`). */
const PEDAL_ROW = -1;
/** Notes of the range over which the rows are compact. */
const COMPACT_NOTES = 60;
/** Width of a beat (px): default and zoom limits. */
const BEAT_WIDTH = 64;
const MIN_BEAT_WIDTH = 24;
const MAX_BEAT_WIDTH = 320;
/** Height of the editor (px): default and limits of the resize. */
const HEIGHT = 260;
const MIN_HEIGHT = 140;
const MAX_HEIGHT = 700;
/** Resolutions offered (steps per whole note). */
const RESOLUTIONS: readonly number[] = [4, 8, 12, 16, 24, 32];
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
/** Seconds a note of a pitched instrument sounds when listened to from the editor. */
const AUDITION_LENGTH = 0.6;

/** A row of the editor: a piece of the kit, with the other notes playing it. */
interface Row {
  note: number;
  /** Notes shown on this row: the piece and its aliases. */
  notes: number[];
  name: string;
  label: string;
}

/** Dynamics offered by the context menu of a cell, as the grid of the AI. */
const DYNAMICS: readonly { vel: number; key: TranslationKey }[] = [
  { vel: VEL_GHOST, key: 'midiEditor.ghost' },
  { vel: VEL_NORMAL, key: 'midiEditor.normal' },
  { vel: VEL_ACCENT, key: 'midiEditor.accent' },
];

/**
 * Cell the context menu was opened on: its row and beat, its description and the velocity of its hit; on a
 * selected hit (`group`) the menu acts on the whole selection, `vel` is the one shared by all (else -1).
 */
interface MenuCell {
  row: Row;
  beat: number;
  text: string;
  vel: number | null;
  group: boolean;
}

/** Rectangle of the selection being drawn, in content pixels (scroll included). */
interface Marquee {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

type Gesture =
  | { kind: 'paint'; from: Montage; row: Row; beat: number; vel: number; steps: Set<number> }
  | { kind: 'hit'; from: Montage; row: Row; hit: MidiNote; x: number; y: number; moved: 'vel' | 'len' | null; group: boolean }
  | { kind: 'pedal'; from: Montage; span: PedalSpan; pressed: boolean; x: number; moved: boolean }
  | { kind: 'select'; x: number; y: number; base: ReadonlySet<string> };

/**
 * Note editor of a MIDI clip, under the tracks: one row per piece of the drums or per note of a pitched instrument
 * (several at once are a chord), one cell per step of the grid. A click puts
 * or removes a hit, a vertical drag or the wheel on a hit changes its velocity; the playhead runs across it.
 * The piano has a lane for its pedal at the bottom.
 */
@Component({
  selector: 'app-drum-editor',
  imports: [MatButtonModule, MatDividerModule, MatIconModule, MatMenuModule, MatProgressSpinnerModule, MatTooltipModule, NotePropertiesComponent, TranslatePipe],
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
        <button mat-button class="tempo" [disabled]="montages.locked() || t.clip.locked" (click)="edits.editMidiClip(t.clip.id)" [matTooltip]="'midiClip.edit' | t">
          {{ 'midi.clipLabel' | t: { bpm: bpmLabel(t.clip), meter: meter(t.clip), bars: t.clip.bars } }}
        </button>
        @if (montages.locked()) {
          <span class="details locked"><mat-icon>lock</mat-icon>{{ 'midiEditor.locked' | t }}</span>
        }
        <span class="status">{{ status() }}</span>
        <button mat-button class="resolution" [matMenuTriggerFor]="resolutionMenu">
          {{ 'midiEditor.resolution' | t: { r: shortResolution(resolution()) } }}
          <mat-icon iconPositionEnd>arrow_drop_down</mat-icon>
        </button>
        <mat-menu #resolutionMenu="matMenu">
          @for (r of resolutions(); track r) {
            <button mat-menu-item (click)="chosenResolution.set(r)">
              <mat-icon>{{ r === resolution() ? 'check' : '' }}</mat-icon>{{ resolutionKey(r) | t }}
            </button>
          }
        </mat-menu>
        @if (!pitched()) {
          <button
            mat-icon-button
            class="small"
            [class.active]="allPieces()"
            (click)="allPieces.set(!allPieces())"
            [matTooltip]="(allPieces() ? 'midiEditor.usedPieces' : 'midiEditor.allPieces') | t"
          >
            <mat-icon>{{ allPieces() ? 'unfold_less' : 'unfold_more' }}</mat-icon>
          </button>
        }
        <button mat-icon-button class="small" [matTooltip]="hint()">
          <mat-icon>help_outline</mat-icon>
        </button>
        <button mat-icon-button class="small" (click)="close()" [matTooltip]="'midiEditor.close' | t">
          <mat-icon>close</mat-icon>
        </button>
      </header>
      @if (kit(); as kit) {
        <div class="body">
          <div #scroller class="scroller" tabindex="0" (scroll)="onScroll()" (wheel)="onWheel($event)" (keydown)="onKey($event)">
            <canvas
              #canvas
              (pointerdown)="onDown($event)"
              (pointermove)="onMove($event)"
              (pointerup)="onUp($event)"
              (pointercancel)="onUp($event)"
              (pointerleave)="hover.set(null)"
              (contextmenu)="onContextMenu($event)"
            ></canvas>
            <div class="extent" [style.width.px]="contentWidth()" [style.height.px]="extentHeight()"></div>
          </div>
          <app-note-properties [clip]="t.clip" [kit]="kit" [selected]="selected()" (selectedChange)="selection.set($event)" />
        </div>
        <div #menuAnchor class="menu-anchor" [matMenuTriggerFor]="cellMenu" #menuTrigger="matMenuTrigger"></div>
        <mat-menu #cellMenu="matMenu">
          @if (menuCell(); as cell) {
            <div class="menu-title">{{ cell.text }}</div>
            @if (cell.group) {
              <button mat-menu-item (click)="selection.set(empty)">
                <mat-icon>deselect</mat-icon>{{ 'midiEditor.deselect' | t }}
              </button>
            }
            @for (d of dynamics; track d.vel) {
              <button mat-menu-item (click)="setCell(cell, d.vel)">
                <mat-icon>{{ cell.vel === d.vel ? 'check' : '' }}</mat-icon>{{ d.key | t }}
              </button>
            }
            @if (cell.vel !== null) {
              <button mat-menu-item (click)="setCell(cell, null)">
                <mat-icon>delete</mat-icon>{{ 'midiEditor.removeHit' | t }}
              </button>
            }
            @if (!cell.group) {
              <button mat-menu-item (click)="listen(cell)">
                <mat-icon>volume_up</mat-icon>{{ 'midiEditor.listen' | t }}
              </button>
            }
            @if (cell.vel !== null || edits.copiedNotes().length) {
              <mat-divider />
            }
            @if (cell.vel !== null) {
              <button mat-menu-item (click)="copyCell(cell, false)">
                <mat-icon>content_copy</mat-icon>{{ 'midiEditor.copy' | t }}
              </button>
              <button mat-menu-item (click)="copyCell(cell, true)">
                <mat-icon>content_cut</mat-icon>{{ 'midiEditor.cut' | t }}
              </button>
            }
            @if (edits.copiedNotes().length) {
              <button mat-menu-item (click)="paste(cell.beat)">
                <mat-icon>content_paste</mat-icon>{{ 'midiEditor.paste' | t: { n: edits.copiedNotes().length } }}
              </button>
            }
          }
        </mat-menu>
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
    .resolution,
    .tempo {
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
    .body {
      display: flex;
      flex: 1 1 auto;
      min-height: 0;
    }
    .scroller {
      flex: 1 1 auto;
      min-width: 0;
      min-height: 0;
      overflow: auto;
      outline: none;
    }
    canvas {
      position: sticky;
      left: 0;
      top: 0;
      display: block;
    }
    .menu-anchor {
      position: fixed;
      width: 0;
      height: 0;
      pointer-events: none;
    }
    .menu-title {
      padding: 4px 16px 8px;
      font: var(--mat-sys-label-medium);
      color: var(--mat-sys-on-surface-variant);
      white-space: nowrap;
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
  protected readonly edits = inject(EditService);
  private readonly timeline = inject(TimelineService);
  private readonly instruments = inject(InstrumentService);
  private readonly playback = inject(PlaybackService);
  private readonly theme = inject(ThemeColorsService);
  private readonly i18n = inject(I18nService);

  private readonly scroller = viewChild<ElementRef<HTMLElement>>('scroller');
  private readonly canvas = viewChild<ElementRef<HTMLCanvasElement>>('canvas');
  private readonly menuAnchor = viewChild<ElementRef<HTMLElement>>('menuAnchor');
  private readonly menuTrigger = viewChild<MatMenuTrigger>('menuTrigger');

  protected readonly dynamics = DYNAMICS;
  protected readonly menuCell = signal<MenuCell | null>(null);
  protected readonly empty: ReadonlySet<string> = new Set();
  /** Keys (`noteKey`) of the selected hits; the ones no longer in the clip do not count. */
  protected readonly selection = signal<ReadonlySet<string>>(this.empty);
  private readonly marquee = signal<Marquee | null>(null);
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
    const instrument = this.target()?.track.instrument;
    return instrument ? this.instruments.kits()[this.instruments.resolve(instrument)] : undefined;
  });
  /** The kit of the track; while another one of the same kind loads, the one before: the rows and the scroll stay. */
  protected readonly kit = linkedSignal<{ state: KitState | undefined; type?: InstrumentType }, DrumKit | null>({
    source: () => ({ state: this.kitState(), type: this.target()?.track.instrument?.type }),
    computation: ({ state, type }, previous) => {
      if (state?.status === 'ready') return state.loaded.kit;
      const before = previous?.value;
      return before && state?.status !== 'error' && (before.instrument ?? 'drums') === type ? before : null;
    },
  }).asReadonly();
  protected readonly kitError = computed(() => {
    const state = this.kitState();
    return state?.status === 'error' ? state.error : '';
  });

  /** Note of the beat of the clip: in x/8 the eighth, and the grids with whole steps per eighth. */
  private readonly unit = computed(() => beatUnit(this.target()?.clip ?? {}));
  protected readonly resolutions = computed(() => RESOLUTIONS.filter((r) => gridResolutions(this.unit()).includes(r)));
  protected readonly resolution = computed(() => {
    const chosen = this.chosenResolution();
    return chosen && this.resolutions().includes(chosen) ? chosen : autoResolution(this.target()?.clip.notes ?? [], this.unit());
  });
  private readonly perBeat = computed(() => this.resolution() / this.unit());
  private readonly stepWidth = computed(() => this.beatWidth() / this.perBeat());

  /** Row of a note: its piece in the kit (aliases on the row of the piece), or the note itself. */
  private rowNote(kit: DrumKit, note: number): number {
    return kitPiece(kit, note)?.note ?? note;
  }

  /** Pitched instrument (bass, piano, horns): one row per note of its range, notes with a length. */
  protected readonly pitched = computed(() => !!this.kit()?.pitched);
  /** The gestures of the editor; for a bass or a horn also that a note stops the one before. */
  protected readonly hint = computed(() => {
    if (!this.pitched()) return this.i18n.t('midiEditor.hint');
    const gestures = this.i18n.t('midiEditor.hintPitched');
    return `${gestures} · ${this.i18n.t(this.hasPedal() ? 'midiEditor.hintPedal' : 'midiEditor.hintMono')}`;
  });
  /** The piano: the lane of the sustain pedal under the rows. */
  private readonly hasPedal = computed(() => !!this.kit()?.polyphonic);
  private readonly rowHeight = computed(() => (this.pitched() && this.rows().length > COMPACT_NOTES ? COMPACT_ROW_HEIGHT : ROW_HEIGHT));

  /**
   * Rows from the top: the pieces used and the usual ones (all, on request), the kick at the bottom as in the
   * notation; for a pitched instrument every note of its range, the highest on top.
   */
  protected readonly rows = computed<Row[]>(() => {
    const kit = this.kit();
    const clip = this.target()?.clip;
    if (!kit || !clip) return [];
    if (kit.pitched) {
      return kitNotes(kit)
        .reverse()
        .map((note) => ({ note, notes: [note], name: noteName(note), label: noteName(note) }));
    }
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
  private readonly contentHeight = computed(() => HEADER_HEIGHT + this.rows().length * this.rowHeight() + (this.hasPedal() ? PEDAL_HEIGHT : 0));
  /** Height of the block after the canvas that makes the scroll area as tall as the rows. */
  protected readonly extentHeight = computed(() => Math.max(0, this.contentHeight() - this.viewport().height));

  /** Keys of the selected hits still in the clip. */
  protected readonly selected = computed<ReadonlySet<string>>(() => {
    const selection = this.selection();
    const notes = this.target()?.clip.notes ?? [];
    return selection.size ? new Set(notes.map(noteKey).filter((k) => selection.has(k))) : this.empty;
  });

  /** What is under the pointer: bar, beat, piece and velocity; else the hits selected. */
  protected readonly status = computed(() => {
    const hover = this.hover();
    const clip = this.target()?.clip;
    const row = hover && this.rows()[hover.row];
    const count = this.selected().size;
    if (clip && hover?.row === PEDAL_ROW) return this.placeText(clip, hover.step / this.perBeat(), this.i18n.t('midiEditor.pedal'));
    if (!hover || !clip || !row) return count ? this.i18n.t('midiEditor.selected', { n: count }) : '';
    return this.cellText(clip, row, hover.step / this.perBeat());
  });

  private cellText(clip: MidiClip, row: Row, beat: number): string {
    return this.placeText(clip, beat, row.label, this.hitAt(clip, row, beat)?.vel);
  }

  private placeText(clip: MidiClip, beat: number, piece: string, vel?: number): string {
    const bar = Math.floor(beat / clip.beatsPerBar + 1e-9);
    const params = { bar: bar + 1, beat: Math.round((beat - bar * clip.beatsPerBar + 1) * 1000) / 1000, piece };
    return vel !== undefined ? this.i18n.t('midiEditor.cellVel', { ...params, vel }) : this.i18n.t('midiEditor.cell', params);
  }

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
        this.selection.set(this.empty);
        this.chosenResolution.set(null);
        this.scroller()?.nativeElement.scrollTo(0, 0);
      });
    });
    // a pitched instrument: the notes of the clip in view (an empty clip: around its usual ones)
    let placed: string | null = null;
    effect(() => {
      const clip = this.target()?.clip;
      const rows = this.rows();
      const el = this.scroller()?.nativeElement;
      if (!clip || !el || !this.pitched() || !rows.length || placed === clip.id) return;
      placed = clip.id;
      const top = clip.notes.length ? Math.max(...clip.notes.map((n) => n.note)) + 2 : usualTop(this.kit());
      const index = Math.max(0, rows.findIndex((r) => r.note <= top));
      untracked(() => queueMicrotask(() => el.scrollTo({ top: index * this.rowHeight() })));
    });
    effect(() => this.draw());
  }

  protected close(): void {
    this.timeline.midiEditorClipId.set(null);
  }

  protected meter(clip: MidiClip): string {
    return meterLabel(clip);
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
    return HEADER_HEIGHT + index * this.rowHeight() - this.scroll().y;
  }

  /** Pointer position on the canvas. */
  private point(event: MouseEvent): { x: number; y: number } {
    const rect = this.canvas()!.nativeElement.getBoundingClientRect();
    return { x: event.clientX - rect.left, y: event.clientY - rect.top };
  }

  /** Canvas y where the rows end: the bottom, or the lane of the pedal. */
  private gridBottom(): number {
    return this.viewport().height - (this.hasPedal() ? PEDAL_HEIGHT : 0);
  }

  /** Row under a canvas y; PEDAL_ROW (no row) on the lane of the pedal. */
  private rowAt(y: number): number {
    if (y >= this.gridBottom()) return PEDAL_ROW;
    return Math.floor((y + this.scroll().y - HEADER_HEIGHT) / this.rowHeight());
  }

  private stepAt(x: number): number {
    return Math.floor((x + this.scroll().x - LABEL_WIDTH) / this.stepWidth());
  }

  /** The hit on a cell; for a pitched instrument the note sounding there (a note without length takes a step). */
  private hitAt(clip: MidiClip, row: Row, beat: number): MidiNote | undefined {
    if (this.pitched()) {
      const step = 1 / this.perBeat();
      return clip.notes.find((n) => row.notes.includes(n.note) && beat >= n.beat - 1e-6 && beat < n.beat + Math.max(n.len ?? step, step) - 1e-6);
    }
    return clip.notes.find((n) => row.notes.includes(n.note) && Math.abs(n.beat - beat) < 1e-6);
  }

  /**
   * `setHit` that keeps the length of a note of a pitched instrument (a new one lasts `len`, by default a step of
   * the grid); the drums have none.
   */
  private put(clip: MidiClip, beat: number, row: Row, note: number, vel: number | null, len?: number): MidiClip {
    return setHit(clip, beat, row.notes, note, vel, this.pitched() ? (len ?? 1 / this.perBeat()) : undefined);
  }

  /** Length (beats) of a note of a pitched instrument from its start to the end of the cell of `step`, not into the next note of its row. */
  private lengthTo(clip: MidiClip, row: Row, beat: number, step: number): number {
    const perBeat = this.perBeat();
    const next = clip.notes.filter((n) => row.notes.includes(n.note) && n.beat > beat + 1e-6).reduce((a, n) => Math.min(a, n.beat), clipBeats(clip));
    return Math.max(1 / perBeat, Math.min(next, (step + 1) / perBeat) - beat);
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
    const selected = this.selected();
    const marquee = this.marquee();
    this.beatWidth();
    this.resolution();
    if (!canvas || !target || !size.width || !size.height) return;
    const { clip } = target;
    const ctx = prepareCanvas(canvas, size);
    const beats = clipBeats(clip);
    const compound = isCompound(clip);
    const perBeat = this.perBeat();
    const stepWidth = this.stepWidth();
    const beatWidth = this.beatWidth();
    const gridRight = Math.min(size.width, this.beatX(beats));
    const bottom = this.gridBottom();
    const rowsBottom = Math.min(bottom, this.rowY(rows.length));

    // grid area: every other bar shaded, rows, step, beat and bar lines
    ctx.save();
    ctx.beginPath();
    ctx.rect(LABEL_WIDTH, HEADER_HEIGHT, size.width - LABEL_WIDTH, bottom - HEADER_HEIGHT);
    ctx.clip();
    const firstBeat = Math.max(0, Math.floor((scroll.x) / beatWidth));
    const lastBeat = Math.min(beats, Math.ceil((scroll.x + size.width - LABEL_WIDTH) / beatWidth));
    ctx.fillStyle = colors.grid;
    ctx.globalAlpha = 0.25;
    for (let bar = Math.floor(firstBeat / clip.beatsPerBar); bar * clip.beatsPerBar < lastBeat; bar++) {
      if (bar % 2) ctx.fillRect(this.beatX(bar * clip.beatsPerBar), HEADER_HEIGHT, clip.beatsPerBar * beatWidth, rowsBottom - HEADER_HEIGHT);
    }
    if (hover && hover.row >= 0 && hover.row < rows.length) {
      ctx.fillStyle = colors.text;
      ctx.globalAlpha = 0.12;
      ctx.fillRect(LABEL_WIDTH, this.rowY(hover.row), gridRight - LABEL_WIDTH, this.rowHeight());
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
      // compound meters (6/8, 9/8, 12/8): the eighths inside a group of three are lighter than its start
      const inGroup = isBeat && compound && Math.round(beat) % 3 !== 0;
      ctx.strokeStyle = isBar ? colors.axis : colors.grid;
      ctx.globalAlpha = isBar || (isBeat && !inGroup) ? 1 : inGroup ? 0.7 : 0.45;
      ctx.beginPath();
      ctx.moveTo(x, HEADER_HEIGHT);
      ctx.lineTo(x, rowsBottom);
      ctx.stroke();
    }
    ctx.globalAlpha = 1;

    // a pitched instrument: the rows of the black keys darker, a line under each C
    const kit = this.kit();
    if (kit?.pitched) {
      rows.forEach((row, i) => {
        const y = this.rowY(i);
        if (y + this.rowHeight() < HEADER_HEIGHT || y > size.height) return;
        if ([1, 3, 6, 8, 10].includes(row.note % 12)) {
          ctx.fillStyle = colors.grid;
          ctx.globalAlpha = 0.35;
          ctx.fillRect(LABEL_WIDTH, y, gridRight - LABEL_WIDTH, this.rowHeight());
        }
        if (row.note % 12 === 0) {
          ctx.strokeStyle = colors.axis;
          ctx.globalAlpha = 1;
          ctx.beginPath();
          ctx.moveTo(LABEL_WIDTH, Math.round(y + this.rowHeight()) + 0.5);
          ctx.lineTo(gridRight, Math.round(y + this.rowHeight()) + 0.5);
          ctx.stroke();
        }
      });
      ctx.globalAlpha = 1;
    }

    // the hits: a block on their cell as tall as their velocity; off the grid a thin mark at their exact place;
    // the notes of a pitched instrument as long as they last
    const rowIndex = new Map<number, number>();
    rows.forEach((r, i) => r.notes.forEach((n) => rowIndex.set(n, i)));
    for (const n of clip.notes) {
      if (n.beat < firstBeat - 1 || n.beat > lastBeat) continue;
      const i = rowIndex.get(kit ? this.rowNote(kit, n.note) : n.note);
      if (i === undefined) continue;
      const step = n.beat * perBeat;
      const onGrid = Math.abs(step - Math.round(step)) < 1e-6;
      const full = this.rowHeight() - 6;
      const h = Math.max(4, Math.round(full * (0.3 + (0.7 * n.vel) / 127)));
      const y = this.rowY(i) + 3 + full - h;
      ctx.globalAlpha = 0.45 + (0.55 * n.vel) / 127;
      ctx.fillStyle = selected.has(noteKey(n)) ? colors.envelope : colors.waveform;
      if (kit?.pitched) ctx.fillRect(this.beatX(n.beat) + 1, y, Math.max(3, Math.max(n.len ?? 0, 1 / perBeat) * beatWidth - 2), h);
      else if (onGrid) ctx.fillRect(this.beatX(n.beat) + 1.5, y, Math.max(2, stepWidth - 3), h);
      else ctx.fillRect(this.beatX(n.beat) - 1, y, 3, h);
      // tied to the next clip: a mark at full height on the end of the clip
      if (kit?.pitched && n.tie && reachesEnd(clip, n)) {
        ctx.globalAlpha = 1;
        ctx.fillRect(this.beatX(beats) - 4, this.rowY(i) + 1, 4, this.rowHeight() - 2);
      }
    }
    ctx.globalAlpha = 1;
    // the rectangle of the selection being drawn
    if (marquee) {
      const x = Math.min(marquee.x0, marquee.x1) - scroll.x;
      const y = Math.min(marquee.y0, marquee.y1) - scroll.y;
      const w = Math.abs(marquee.x1 - marquee.x0);
      const h = Math.abs(marquee.y1 - marquee.y0);
      ctx.fillStyle = colors.envelope;
      ctx.globalAlpha = 0.12;
      ctx.fillRect(x, y, w, h);
      ctx.globalAlpha = 1;
      ctx.strokeStyle = colors.envelope;
      ctx.strokeRect(Math.round(x) + 0.5, Math.round(y) + 0.5, Math.round(w), Math.round(h));
    }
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
    ctx.rect(0, HEADER_HEIGHT, LABEL_WIDTH, bottom - HEADER_HEIGHT);
    ctx.clip();
    ctx.font = colors.font;
    ctx.textBaseline = 'middle';
    rows.forEach((row, i) => {
      const y = this.rowY(i);
      if (y + this.rowHeight() < HEADER_HEIGHT || y > size.height) return;
      if (hover?.row === i) {
        ctx.fillStyle = colors.text;
        ctx.globalAlpha = 0.12;
        ctx.fillRect(0, y, LABEL_WIDTH, this.rowHeight());
        ctx.globalAlpha = 1;
      }
      ctx.fillStyle = colors.beat;
      ctx.fillText(this.fit(ctx, row.label, LABEL_WIDTH - 16), 8, y + this.rowHeight() / 2);
      ctx.strokeStyle = colors.grid;
      ctx.beginPath();
      ctx.moveTo(0, Math.round(y + this.rowHeight()) + 0.5);
      ctx.lineTo(LABEL_WIDTH, Math.round(y + this.rowHeight()) + 0.5);
      ctx.stroke();
    });
    ctx.restore();
    if (this.hasPedal()) this.drawPedal(ctx, clip, size, firstBeat, lastBeat, at);
    ctx.strokeStyle = colors.axis;
    ctx.beginPath();
    ctx.moveTo(LABEL_WIDTH - 0.5, 0);
    ctx.lineTo(LABEL_WIDTH - 0.5, size.height);
    ctx.stroke();
  }

  /** The lane of the pedal: a bar for each press, with a gap where it is changed. `at`: beat of the playhead. */
  private drawPedal(ctx: CanvasRenderingContext2D, clip: MidiClip, size: Size, firstBeat: number, lastBeat: number, at: number): void {
    const colors = this.theme.colors();
    const hover = this.hover();
    const top = this.gridBottom();
    const right = Math.min(size.width, this.beatX(clipBeats(clip)));
    ctx.save();
    if (hover?.row === PEDAL_ROW) {
      ctx.fillStyle = colors.text;
      ctx.globalAlpha = 0.12;
      ctx.fillRect(0, top, right, PEDAL_HEIGHT);
      ctx.globalAlpha = 1;
    }
    ctx.font = colors.font;
    ctx.textBaseline = 'middle';
    ctx.fillStyle = colors.beat;
    ctx.fillText(this.fit(ctx, this.i18n.t('midiEditor.pedal'), LABEL_WIDTH - 16), 8, top + PEDAL_HEIGHT / 2);
    ctx.beginPath();
    ctx.rect(LABEL_WIDTH, top, size.width - LABEL_WIDTH, PEDAL_HEIGHT);
    ctx.clip();
    for (let beat = firstBeat; beat <= lastBeat; beat++) {
      const x = Math.round(this.beatX(beat)) + 0.5;
      ctx.strokeStyle = beat % clip.beatsPerBar === 0 ? colors.axis : colors.grid;
      ctx.beginPath();
      ctx.moveTo(x, top);
      ctx.lineTo(x, size.height);
      ctx.stroke();
    }
    ctx.fillStyle = colors.envelope;
    ctx.globalAlpha = 0.8;
    for (const s of clip.pedal ?? []) {
      if (s.beat + s.len < firstBeat || s.beat > lastBeat) continue;
      ctx.fillRect(this.beatX(s.beat) + 1, top + 7, Math.max(2, s.len * this.beatWidth() - 3), PEDAL_HEIGHT - 13);
    }
    ctx.globalAlpha = 1;
    if (at >= 0 && at <= clipBeats(clip)) {
      ctx.fillStyle = colors.error;
      ctx.fillRect(Math.round(this.beatX(at)), top, 1, PEDAL_HEIGHT);
    }
    ctx.restore();
    ctx.strokeStyle = colors.axis;
    ctx.beginPath();
    ctx.moveTo(0, top + 0.5);
    ctx.lineTo(size.width, top + 0.5);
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
    const kit = target?.track.instrument;
    if (event.button !== 0 || !target || !kit) return;
    this.flushWheel();
    // the keys of the editor (Delete, Escape, Ctrl+A) work while it has the focus
    this.scroller()?.nativeElement.focus({ preventScroll: true });
    const { x, y } = this.point(event);
    const { clip } = target;
    // on the bar numbers: the playhead there
    if (y < HEADER_HEIGHT) {
      if (x >= LABEL_WIDTH) this.playback.seek(clip.start + Math.max(0, Math.min(clipBeats(clip), (x + this.scroll().x - LABEL_WIDTH) / this.beatWidth())) * beatLength(clip));
      return;
    }
    if (this.rowAt(y) === PEDAL_ROW && this.hasPedal()) {
      if (x >= LABEL_WIDTH) this.onPedalDown(event, clip, this.stepAt(x));
      return;
    }
    // Ctrl+drag on the grid: a rectangle of selection (with Shift added to the one there is)
    if ((event.ctrlKey || event.metaKey) && x >= LABEL_WIDTH) {
      (event.target as HTMLElement).setPointerCapture(event.pointerId);
      const at = { x: x + this.scroll().x, y: y + this.scroll().y };
      this.gesture = { kind: 'select', x: at.x, y: at.y, base: event.shiftKey ? this.selected() : this.empty };
      return;
    }
    const row = this.rows()[this.rowAt(y)];
    if (!row) return;
    // on a name: listen to the piece
    if (x < LABEL_WIDTH) {
      this.playback.audition(kit, row.note, VEL_NORMAL, this.pitched() ? AUDITION_LENGTH : undefined);
      return;
    }
    if (this.montages.locked()) return;
    const step = this.stepAt(x);
    const beat = step / this.perBeat();
    if (step < 0 || beat >= clipBeats(clip) - 1e-9) return;
    (event.target as HTMLElement).setPointerCapture(event.pointerId);
    const from = this.montages.montage();
    const hit = this.hitAt(clip, row, beat);
    // a click away from the selection drops it
    const group = !!hit && this.selected().has(noteKey(hit)) && this.selected().size > 1;
    if (!group) this.selection.set(this.empty);
    if (hit) {
      this.gesture = { kind: 'hit', from, row, hit, x: event.clientX, y: event.clientY, moved: null, group };
      return;
    }
    const vel = event.shiftKey ? VEL_ACCENT : event.altKey ? VEL_GHOST : VEL_NORMAL;
    this.gesture = { kind: 'paint', from, row, beat, vel, steps: new Set([step]) };
    this.montages.preview(withMidiClip(from, this.put(clip, beat, row, row.note, vel, this.pitched() ? this.lengthTo(clip, row, beat, step) : undefined)));
    if (!this.playback.playing()) this.playback.audition(kit, row.note, vel, this.pitched() ? AUDITION_LENGTH : undefined);
  }

  /**
   * On the lane of the pedal: an empty cell presses it there (dragging on, for longer); on a press a click takes it
   * away, a drag changes its length, Shift+click changes the pedal there (up and down again).
   */
  private onPedalDown(event: PointerEvent, clip: MidiClip, step: number): void {
    const beat = step / this.perBeat();
    if (this.montages.locked() || step < 0 || beat >= clipBeats(clip) - 1e-9) return;
    const from = this.montages.montage();
    const down = pedalAt(clip.pedal, beat);
    if (down && event.shiftKey) {
      if (beat > down.beat + 1e-6) this.montages.update((m) => withMidiClip(m, withPedal(clip, pressPedal(clip.pedal ?? [], { beat, len: down.beat + down.len - beat }))));
      return;
    }
    (event.target as HTMLElement).setPointerCapture(event.pointerId);
    const span = down ?? { beat, len: 1 / this.perBeat() };
    this.gesture = { kind: 'pedal', from, span, pressed: !!down, x: event.clientX, moved: false };
    if (!down) this.previewPedal(clip.id, this.gesture, step);
  }

  /** The press of a gesture held up to the end of the cell of `step`, not into the next one. */
  private previewPedal(clipId: string, gesture: Extract<Gesture, { kind: 'pedal' }>, step: number): void {
    const base = this.clipIn(gesture.from, clipId);
    if (!base) return;
    const { beat } = gesture.span;
    const others = (base.pedal ?? []).filter((s) => s !== gesture.span);
    const next = others.filter((s) => s.beat > beat).reduce((a, s) => Math.min(a, s.beat), clipBeats(base));
    const end = Math.min(next, Math.max((step + 1) / this.perBeat(), beat + 1 / this.perBeat()));
    this.montages.preview(withMidiClip(gesture.from, withPedal(base, [...others, { beat, len: end - beat }])));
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
    if (gesture.kind === 'select') {
      const marquee = { x0: gesture.x, y0: gesture.y, x1: x + this.scroll().x, y1: y + this.scroll().y };
      if (!this.marquee() && Math.hypot(marquee.x1 - marquee.x0, marquee.y1 - marquee.y0) < DRAG_THRESHOLD) return;
      this.marquee.set(marquee);
      this.selection.set(new Set([...gesture.base, ...this.hitsIn(clip, marquee)]));
      return;
    }
    if (gesture.kind === 'pedal') {
      if (!gesture.moved && Math.abs(event.clientX - gesture.x) < DRAG_THRESHOLD) return;
      gesture.moved = true;
      this.previewPedal(clip.id, gesture, this.stepAt(x));
      return;
    }
    if (gesture.kind === 'paint' && this.pitched()) {
      // a new note of a pitched instrument dragged along: its length, up to the cell under the pointer
      const base = this.clipIn(gesture.from, clip.id);
      const step = Math.max(Math.round(gesture.beat * this.perBeat()), Math.min(this.stepAt(x), clipBeats(clip) * this.perBeat() - 1));
      if (!base || gesture.steps.has(step)) return;
      gesture.steps = new Set([step]);
      this.montages.preview(withMidiClip(gesture.from, this.put(base, gesture.beat, gesture.row, gesture.row.note, gesture.vel, this.lengthTo(base, gesture.row, gesture.beat, step))));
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
    // a hit dragged up or down: its velocity (on a selected hit, of every selected one); a note of a pitched
    // instrument dragged sideways: its length
    const dy = gesture.y - event.clientY;
    const dx = event.clientX - gesture.x;
    if (!gesture.moved) {
      if (Math.hypot(dx, dy) < DRAG_THRESHOLD) return;
      gesture.moved = this.pitched() && !gesture.group && Math.abs(dx) > Math.abs(dy) ? 'len' : 'vel';
    }
    const base = this.clipIn(gesture.from, clip.id);
    if (!base) return;
    const { hit, row } = gesture;
    if (gesture.moved === 'len') {
      const step = Math.max(Math.round(hit.beat * this.perBeat()), Math.min(this.stepAt(x), clipBeats(clip) * this.perBeat() - 1));
      this.montages.preview(withMidiClip(gesture.from, this.put(base, hit.beat, row, hit.note, hit.vel, this.lengthTo(base, row, hit.beat, step))));
      return;
    }
    const delta = Math.round(dy / 2);
    const next = gesture.group
      ? editNotes(base, this.selected(), (n) => ({ ...n, vel: n.vel + delta }))
      : this.put(base, hit.beat, row, hit.note, hit.vel + delta, hit.len);
    this.montages.preview(withMidiClip(gesture.from, next));
  }

  protected onUp(event: PointerEvent): void {
    const gesture = this.gesture;
    this.gesture = undefined;
    if (!gesture) return;
    (event.target as HTMLElement).releasePointerCapture?.(event.pointerId);
    if (gesture.kind === 'select') {
      // Ctrl+click without dragging: the hit under the pointer in or out of the selection
      if (!this.marquee() && event.type === 'pointerup') this.toggleAt(event);
      this.marquee.set(null);
      return;
    }
    if (gesture.kind === 'pedal' && gesture.pressed && !gesture.moved && event.type === 'pointerup') {
      // a click on a press of the pedal: it goes away
      const base = this.clipIn(gesture.from, this.target()?.clip.id ?? '');
      const { beat, len } = gesture.span;
      if (base) this.montages.preview(withMidiClip(gesture.from, withPedal(base, erasePedal(base.pedal ?? [], beat, beat + len))));
    }
    if (gesture.kind === 'hit' && !gesture.moved && event.type === 'pointerup') {
      // a click on a hit: it goes away (its row stays)
      const base = this.clipIn(gesture.from, this.target()?.clip.id ?? '');
      if (base) this.montages.preview(withMidiClip(gesture.from, setHit(base, gesture.hit.beat, gesture.row.notes, gesture.hit.note, null)));
      this.keptRows.update((rows) => new Set(rows).add(gesture.row.note));
    }
    this.montages.commit(gesture.from);
  }

  /** Keys of the hits whose cell meets a rectangle (content pixels). */
  private hitsIn(clip: MidiClip, m: Marquee): string[] {
    const left = Math.min(m.x0, m.x1);
    const right = Math.max(m.x0, m.x1);
    const top = Math.min(m.y0, m.y1);
    const bottom = Math.max(m.y0, m.y1);
    const kit = this.kit();
    const rowIndex = new Map<number, number>();
    this.rows().forEach((r, i) => r.notes.forEach((n) => rowIndex.set(n, i)));
    const width = Math.max(3, this.stepWidth());
    return clip.notes
      .filter((n) => {
        const i = rowIndex.get(kit ? this.rowNote(kit, n.note) : n.note);
        if (i === undefined) return false;
        const x = LABEL_WIDTH + n.beat * this.beatWidth();
        const y = HEADER_HEIGHT + i * this.rowHeight();
        const w = this.pitched() ? Math.max(width, (n.len ?? 0) * this.beatWidth()) : width;
        return x < right && x + w > left && y < bottom && y + this.rowHeight() > top;
      })
      .map(noteKey);
  }

  /** The hit under the pointer added to the selection or taken out of it. */
  private toggleAt(event: MouseEvent): void {
    const clip = this.target()?.clip;
    const { x, y } = this.point(event);
    const row = this.rows()[this.rowAt(y)];
    const hit = clip && row ? this.hitAt(clip, row, this.stepAt(x) / this.perBeat()) : undefined;
    if (!hit) return this.selection.set(this.empty);
    const key = noteKey(hit);
    const next = new Set(this.selected());
    if (next.has(key)) next.delete(key);
    else next.add(key);
    this.selection.set(next);
  }

  /**
   * Keys of the editor while it has the focus: Delete removes the selected hits, Escape drops them, Ctrl+A selects all,
   * Ctrl+C / Ctrl+X copy / cut them, Ctrl+V pastes.
   */
  protected onKey(event: KeyboardEvent): void {
    const clip = this.target()?.clip;
    if (!clip) return;
    const selected = this.selected();
    const ctrl = event.ctrlKey || event.metaKey;
    if (ctrl && event.code === 'KeyA') {
      this.selection.set(new Set(clip.notes.map(noteKey)));
    } else if (ctrl && (event.code === 'KeyC' || event.code === 'KeyX') && selected.size) {
      this.edits.copiedNotes.set(copyNotes(clip, selected));
      if (event.code === 'KeyX' && !this.montages.locked()) this.removeSelected();
    } else if (ctrl && event.code === 'KeyV' && this.edits.copiedNotes().length) {
      this.paste(this.pasteBeat(clip));
    } else if ((event.code === 'Delete' || event.code === 'Backspace') && selected.size) {
      if (!this.montages.locked()) this.removeSelected();
    } else if (event.code === 'Escape' && selected.size) {
      this.selection.set(this.empty);
    } else {
      return;
    }
    // handled here: not a shortcut of the app (which would delete clips or move the playhead)
    event.preventDefault();
    event.stopPropagation();
  }

  /** Where Ctrl+V pastes: the cell under the pointer, else the step of the playhead inside the clip, else the start. */
  private pasteBeat(clip: MidiClip): number {
    const hover = this.hover();
    if (hover) return hover.step / this.perBeat();
    const at = (this.playback.position() - clip.start) / beatLength(clip);
    return at >= 0 && at < clipBeats(clip) ? Math.floor(at * this.perBeat() + 1e-6) / this.perBeat() : 0;
  }

  /** The copied hits pasted from `beat`, one undo step; they become the selection. */
  protected paste(beat: number): void {
    const clip = this.target()?.clip;
    const copied = this.edits.copiedNotes();
    if (!clip || !copied.length || this.montages.locked()) return;
    const pasted = pasteNotes(clip, copied, beat);
    this.montages.update((m) => withMidiClip(m, pasted.clip));
    this.selection.set(pasted.keys);
  }

  /** From the menu: copies (or cuts) the hit of the cell, or the whole selection on a selected hit. */
  protected copyCell(cell: MenuCell, cut: boolean): void {
    const clip = this.target()?.clip;
    if (!clip) return;
    if (!cell.group) {
      const hit = this.hitAt(clip, cell.row, cell.beat);
      if (!hit) return;
      this.selection.set(new Set([noteKey(hit)]));
    }
    this.edits.copiedNotes.set(copyNotes(clip, this.selected()));
    if (cut) this.removeSelected();
  }

  /** The selected hits removed (their rows stay), one undo step. */
  private removeSelected(): void {
    const clip = this.target()?.clip;
    const kit = this.kit();
    const selected = this.selected();
    if (!clip || !selected.size) return;
    const rows = clip.notes.filter((n) => selected.has(noteKey(n))).map((n) => (kit ? this.rowNote(kit, n.note) : n.note));
    this.keptRows.update((kept) => new Set([...kept, ...rows]));
    this.montages.update((m) => withMidiClip(m, editNotes(clip, selected, () => null)));
    this.selection.set(this.empty);
  }

  /** Wheel: on a hit its velocity (on a selected hit, of every selected one), with Ctrl the zoom, else the scroll of the area. */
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
    const delta = event.deltaY < 0 ? WHEEL_VEL : -WHEEL_VEL;
    const selected = this.selected();
    const next =
      selected.has(noteKey(hit)) && selected.size > 1
        ? editNotes(target.clip, selected, (n) => ({ ...n, vel: n.vel + delta }))
        : this.put(target.clip, hit.beat, row, hit.note, Math.max(1, Math.min(127, hit.vel + delta)), hit.len);
    this.montages.preview(withMidiClip(this.montages.montage(), next));
    this.wheel = { from, timer: setTimeout(() => this.flushWheel(), WHEEL_COMMIT) };
  }

  /**
   * Right click on a cell: its menu (dynamics, remove, listen), room for more options on the single hit; on a
   * selected hit the menu acts on the whole selection.
   */
  protected onContextMenu(event: MouseEvent): void {
    event.preventDefault();
    const target = this.target();
    if (!target || this.gesture || this.montages.locked()) return;
    this.flushWheel();
    const { x, y } = this.point(event);
    const row = this.rows()[this.rowAt(y)];
    const step = this.stepAt(x);
    const beat = step / this.perBeat();
    if (!row || x < LABEL_WIDTH || y < HEADER_HEIGHT || step < 0 || beat >= clipBeats(target.clip) - 1e-9) return;
    const hit = this.hitAt(target.clip, row, beat);
    const selected = this.selected();
    if (hit && selected.has(noteKey(hit)) && selected.size > 1) {
      const vels = new Set(target.clip.notes.filter((n) => selected.has(noteKey(n))).map((n) => n.vel));
      const vel = vels.size === 1 ? [...vels][0] : -1;
      this.menuCell.set({ row, beat, text: this.i18n.t('midiEditor.selected', { n: selected.size }), vel, group: true });
    } else {
      this.menuCell.set({ row, beat, text: this.cellText(target.clip, row, beat), vel: hit?.vel ?? null, group: false });
    }
    const anchor = this.menuAnchor()!.nativeElement;
    anchor.style.left = `${event.clientX}px`;
    anchor.style.top = `${event.clientY}px`;
    this.menuTrigger()!.openMenu();
  }

  /** From the menu: the hit of the cell (or every selected hit) with this velocity (null: removed). */
  protected setCell(cell: MenuCell, vel: number | null): void {
    const clip = this.target()?.clip;
    if (!clip || this.montages.locked()) return;
    if (cell.group) {
      if (vel === null) return this.removeSelected();
      this.montages.update((m) => withMidiClip(m, editNotes(clip, this.selected(), (n) => ({ ...n, vel }))));
      return;
    }
    const hit = this.hitAt(clip, cell.row, cell.beat);
    const beat = hit?.beat ?? cell.beat;
    this.montages.update((m) => withMidiClip(m, this.put(clip, beat, cell.row, hit?.note ?? cell.row.note, vel, hit?.len)));
    if (vel === null) this.keptRows.update((rows) => new Set(rows).add(cell.row.note));
  }

  protected listen(cell: MenuCell): void {
    const kit = this.target()?.track.instrument;
    if (!kit) return;
    const hit = this.hitAt(this.target()!.clip, cell.row, cell.beat);
    const duration = this.pitched() ? (hit?.len ? hit.len * beatLength(this.target()!.clip) : AUDITION_LENGTH) : undefined;
    this.playback.audition(kit, hit?.note ?? cell.row.note, cell.vel ?? VEL_NORMAL, duration);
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
