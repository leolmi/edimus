import { ChangeDetectionStrategy, Component, DestroyRef, ElementRef, afterNextRender, computed, effect, inject, signal, untracked, viewChild } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import { MatMenuModule } from '@angular/material/menu';
import { MatTooltipModule } from '@angular/material/tooltip';
import { PlaybackService } from '../../core/audio/playback.service';
import { ChartService } from '../../core/chart.service';
import { DocumentService } from '../../core/document.service';
import { EditService } from '../../core/edit.service';
import { I18nService } from '../../core/i18n/i18n.service';
import { TranslatePipe } from '../../core/i18n/translate.pipe';
import { chartClips, chartOverlaps, editChart } from '../../core/montage/chart';
import { formatChart, isKnownChord, parseChart, withChartText } from '../../core/montage/chart-text';
import { normalizeKey } from '../../core/montage/keys';
import { ChartClip, Montage, meterLabel } from '../../core/montage/montage.model';
import { MontageService } from '../../core/montage/montage.service';
import { TimelineService } from '../../core/timeline/timeline.service';

/** Pause (ms) in the typing after which the text goes to the timeline. */
const TYPING_PAUSE = 400;

/**
 * Chord editor of a section of the structure, under the tracks: its name and its chords as text (see
 * chart-text.ts), shown on the timeline while typing; a text with mistakes waits until it is right.
 */
@Component({
  selector: 'app-chart-editor',
  imports: [MatButtonModule, MatIconModule, MatMenuModule, MatTooltipModule, TranslatePipe],
  template: `
    @if (target(); as clip) {
      @let locked = montages.locked();
      <header class="head">
        <mat-icon class="kind">queue_music</mat-icon>
        <input
          #name
          class="name"
          maxlength="60"
          [value]="clip.name"
          [disabled]="locked"
          [placeholder]="'chart.name' | t"
          [attr.aria-label]="'chart.name' | t"
          (input)="rename(name.value)"
          (blur)="endSession()"
          (keydown.enter)="text.focus()"
          (keydown.escape)="name.blur()"
        />
        <input
          #key
          class="name key"
          maxlength="5"
          [class.wrong]="keyWrong()"
          [value]="clip.key ?? ''"
          [disabled]="locked"
          [placeholder]="'chart.key' | t"
          [attr.aria-label]="'chart.key' | t"
          [matTooltip]="'chart.keyHint' | t"
          (input)="setKey(key.value)"
          (blur)="leaveKey(key)"
          (keydown.enter)="text.focus()"
          (keydown.escape)="key.blur()"
        />
        <button mat-button class="tool" [disabled]="locked || clip.locked" (click)="edits.editMidiClip(clip.id)" [matTooltip]="'midiClip.edit' | t">
          {{ (clip.barStarts ? 'chart.labelVariable' : 'midi.clipLabel') | t: { bpm: bpmLabel(clip), meter: meter(clip), bars: clip.bars } }}
        </button>
        <button mat-button class="tool" [disabled]="locked || clip.locked || !edits.tempoClips().length" [matMenuTriggerFor]="gridMenu" [matTooltip]="'chart.takeGridHint' | t">
          {{ 'chart.takeGrid' | t }}
          <mat-icon iconPositionEnd>arrow_drop_down</mat-icon>
        </button>
        <mat-menu #gridMenu="matMenu">
          @for (c of edits.tempoClips(); track c.id) {
            <button mat-menu-item (click)="charts.takeGrid(clip.id, c.id)">{{ c.label }} · {{ c.bpm.toFixed(1) }} BPM</button>
          }
        </mat-menu>
        @if (locked) {
          <span class="locked"><mat-icon>lock</mat-icon>{{ 'midiEditor.locked' | t }}</span>
        }
        <span class="spacer"></span>
        <button mat-icon-button class="small" [matTooltip]="'chart.help' | t">
          <mat-icon>help_outline</mat-icon>
        </button>
        <button mat-icon-button class="small" (click)="close()" [matTooltip]="'chart.close' | t">
          <mat-icon>close</mat-icon>
        </button>
      </header>
      <textarea
        #text
        spellcheck="false"
        autocomplete="off"
        [value]="shown()"
        [readOnly]="locked"
        [placeholder]="'chart.placeholder' | t"
        [attr.aria-label]="'chart.text' | t"
        (input)="type(clip.id, text.value)"
        (blur)="leave()"
        (keydown)="onKey($event, text)"
      ></textarea>
      <div class="messages">
        @for (issue of issues(); track $index) {
          <span class="error">{{ issue }}</span>
        } @empty {
          @if (unknown(); as symbols) {
            <span class="warning">{{ 'chart.unknown' | t: { symbols } }}</span>
          }
          @if (overlaps(); as names) {
            <span class="warning">{{ 'chart.overlap' | t: { names } }}</span>
          }
          @if (!unknown() && !overlaps()) {
            <span>{{ 'chart.syntax' | t }}</span>
          }
        }
      </div>
    }
  `,
  styles: `
    :host {
      display: flex;
      flex-direction: column;
      flex: none;
      height: 190px;
      background: var(--mat-sys-surface-container-low);
      border-top: 1px solid var(--mat-sys-outline-variant);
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
      color: var(--mat-sys-tertiary);
    }
    .name {
      width: 160px;
      height: 26px;
      padding: 0 8px;
      box-sizing: border-box;
      border: 1px solid transparent;
      border-radius: 3px;
      outline: none;
      background: var(--mat-sys-surface-container-high);
      color: var(--mat-sys-on-surface);
      font: var(--mat-sys-title-small);
      &:focus {
        border-color: color-mix(in srgb, var(--mat-sys-primary) 45%, transparent);
      }
    }
    .key {
      width: 84px;
    }
    .wrong {
      color: var(--mat-sys-error);
    }
    .tool {
      flex: none;
    }
    .locked {
      display: flex;
      align-items: center;
      gap: 4px;
      white-space: nowrap;
    }
    .spacer {
      flex: 1 1 auto;
    }
    .small {
      --mat-icon-button-state-layer-size: 28px;
      --mat-icon-button-icon-size: 18px;
      --mat-icon-button-icon-color: var(--mat-sys-on-surface-variant);
      flex: none;
    }
    textarea {
      flex: 1 1 auto;
      min-height: 0;
      padding: 10px 14px;
      box-sizing: border-box;
      border: none;
      outline: none;
      resize: none;
      background: var(--mat-sys-surface);
      color: var(--mat-sys-on-surface);
      font: 500 16px/1.6 ui-monospace, Consolas, monospace;
      &::placeholder {
        color: var(--mat-sys-on-surface-variant);
        opacity: 0.6;
      }
      &::selection {
        background: color-mix(in srgb, var(--mat-sys-primary) 25%, transparent);
      }
    }
    .messages {
      display: flex;
      gap: 16px;
      flex: none;
      padding: 4px 14px;
      min-height: 18px;
      overflow: hidden;
      white-space: nowrap;
      font: var(--mat-sys-body-small);
      color: var(--mat-sys-on-surface-variant);
    }
    .error {
      color: var(--mat-sys-error);
    }
    .warning {
      color: var(--mat-sys-tertiary);
    }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class ChartEditorComponent {
  protected readonly montages = inject(MontageService);
  protected readonly edits = inject(EditService);
  protected readonly charts = inject(ChartService);
  private readonly timeline = inject(TimelineService);
  private readonly playback = inject(PlaybackService);
  private readonly documents = inject(DocumentService);
  private readonly i18n = inject(I18nService);
  private readonly area = viewChild<ElementRef<HTMLTextAreaElement>>('text');

  /** The section open; null when gone (deleted, undone, another montage). */
  protected readonly target = computed<ChartClip | null>(() => {
    const id = this.timeline.chartEditorClipId();
    return chartClips(this.montages.montage()).find((c) => c.id === id) ?? null;
  });

  /** Text being typed (it stays as typed until the field is left), with its section; null: the one of the section. */
  private readonly draft = signal<{ id: string; text: string } | null>(null);
  private timer?: ReturnType<typeof setTimeout>;
  /** The montage as this panel last left it: while nothing else changes it, the typing is one undo step. */
  private session: Montage | null = null;

  protected readonly shown = computed(() => {
    const clip = this.target();
    const draft = this.draft();
    if (!clip) return '';
    if (draft?.id === clip.id) return draft.text;
    // nothing written yet: the example shows
    return clip.chords.length || clip.notes?.length ? formatChart(clip) : '';
  });
  private readonly parsed = computed(() => parseChart(this.shown(), this.target()?.beatsPerBar ?? 4));
  protected readonly issues = computed(() =>
    this.parsed().issues.map((i) => this.i18n.t(`chart.issue.${i.kind}`, { bar: i.bar, text: i.text, beats: this.target()?.beatsPerBar ?? 4 })),
  );
  /** Symbols not read as chords, accepted anyway. */
  protected readonly unknown = computed(() => [...new Set(this.parsed().chords.map((c) => c.symbol).filter((s) => !isKnownChord(s)))].join(', '));
  protected readonly overlaps = computed(() => {
    const clip = this.target();
    return clip ? chartOverlaps(this.montages.montage(), clip).map((c) => c.name || this.i18n.t('chart.unnamed')).join(', ') : '';
  });

  protected readonly meter = meterLabel;
  protected readonly bpmLabel = (clip: ChartClip) => Math.round(clip.bpm * 10) / 10;

  constructor() {
    // another section: the text typed for the one before is applied first
    effect(() => {
      const id = this.timeline.chartEditorClipId();
      untracked(() => {
        const draft = this.draft();
        if (!draft || draft.id === id) return;
        this.flush();
        this.draft.set(null);
        this.session = null;
      });
    });
    // the panel follows the section selected on the timeline
    effect(() => {
      const id = this.timeline.selectedClipId();
      untracked(() => {
        if (id && id !== this.timeline.chartEditorClipId() && chartClips(this.montages.montage()).some((c) => c.id === id)) this.timeline.chartEditorClipId.set(id);
      });
    });
    effect(() => {
      if (!this.target()) untracked(() => this.close());
    });
    inject(DestroyRef).onDestroy(() => this.flush());
    // a new section: ready to type
    afterNextRender(() => {
      const clip = this.target();
      if (clip && !clip.chords.length && !this.montages.locked()) this.area()?.nativeElement.focus();
    });
  }

  protected type(id: string, text: string): void {
    this.draft.set({ id, text });
    clearTimeout(this.timer);
    this.timer = setTimeout(() => this.flush(), TYPING_PAUSE);
  }

  /** The text typed goes to its section, when it has no mistakes. */
  private flush(): void {
    clearTimeout(this.timer);
    const draft = this.draft();
    if (!draft) return;
    this.write(draft.id, (clip) => {
      const text = parseChart(draft.text, clip.beatsPerBar);
      if (text.issues.length) return clip;
      // an emptied text: the section stays, with nothing written
      const next = withChartText(clip, text.bars ? text : { ...text, bars: clip.bars });
      return next.bars === clip.bars && formatChart(next) === formatChart(clip) ? clip : next;
    });
  }

  /** The field is left: the text is shown as the section has it (a wrong one stays to be corrected). */
  protected leave(): void {
    this.flush();
    this.endSession();
    if (!this.parsed().issues.length) this.draft.set(null);
  }

  protected rename(name: string): void {
    const id = this.target()?.id;
    if (id) this.write(id, (clip) => (clip.name === name ? clip : { ...clip, name }));
  }

  /** The key being typed is not one (yet): the section keeps the one it had. */
  protected readonly keyWrong = signal(false);

  protected setKey(text: string): void {
    const id = this.target()?.id;
    const key = normalizeKey(text);
    this.keyWrong.set(!key && !!text.trim());
    if (!id || this.keyWrong()) return;
    this.write(id, (clip) => {
      if ((clip.key ?? null) === key) return clip;
      const { key: _, ...rest } = clip;
      return key ? { ...rest, key } : rest;
    });
  }

  /** The field shows the key of the section, written the usual way. */
  protected leaveKey(input: HTMLInputElement): void {
    input.value = this.target()?.key ?? '';
    this.keyWrong.set(false);
    this.endSession();
  }

  protected endSession(): void {
    this.session = null;
  }

  private write(id: string, edit: (clip: ChartClip) => ChartClip): void {
    const from = this.montages.montage();
    const next = editChart(from, id, edit);
    if (next === from) return;
    if (this.session === from) this.montages.preview(next);
    else this.montages.update(() => next);
    if (this.montages.montage() === next) this.session = next;
  }

  /** While typing the shortcuts of the window are off: these few work here. */
  protected onKey(event: KeyboardEvent, area: HTMLTextAreaElement): void {
    if (event.code === 'Escape') return area.blur();
    if (!event.ctrlKey && !event.metaKey) return;
    if (event.code === 'Space') {
      event.preventDefault();
      this.playback.toggle();
    } else if (event.code === 'KeyS') {
      event.preventDefault();
      this.flush();
      void this.documents.save();
    }
  }

  protected close(): void {
    this.timeline.chartEditorClipId.set(null);
  }
}
