import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  ElementRef,
  afterNextRender,
  computed,
  effect,
  inject,
  input,
  signal,
  viewChild,
} from '@angular/core';
import { PlaybackService } from '../../core/audio/playback.service';
import { EditService } from '../../core/edit.service';
import {
  EffectParam,
  EffectValue,
  NumberParam,
  TrackEffect,
  effectDescriptor,
  formatParam,
  numberParam,
  paramValue,
  roundParam,
} from '../../core/effects/effects';
import { EQ_BANDS, EqBand, bandOn, eqResponse } from '../../core/effects/parametric-eq';
import { TranslatePipe } from '../../core/i18n/translate.pipe';
import { FaderComponent } from '../../shared/controls/fader.component';
import { KnobComponent } from '../../shared/controls/knob.component';
import { PowerToggleComponent } from '../../shared/controls/power-toggle.component';
import { SelectorComponent } from '../../shared/controls/selector.component';

/** Frequencies and gains of the plot. */
const LOW = 20;
const HIGH = 20000;
const RANGE = 20;
const HEIGHT = 150;
/** Levels of the spectrum at the bottom and at the top of the plot (dB, raised by 3 dB per octave as music falls). */
const FLOOR = -100;
const TOP = -20;
const TILT = 3;
/** Pause after the last wheel or key step before it counts as done (one undo step). */
const SETTLE = 500;
const POINTS = 160;

const FREQUENCIES = Array.from(
  { length: POINTS + 1 },
  (_, i) => LOW * (HIGH / LOW) ** (i / POINTS),
);
const PARAMS = new Map(effectDescriptor('peq').params.map((p) => [p.id, p]));
const numberOf = (id: string) => PARAMS.get(id) as NumberParam;

/**
 * Front of the parametric equalizer: the curve with a point for each band over the spectrum of what
 * comes out, the row of the bands and the exact values of the chosen one. A point moves in frequency
 * and gain (the cuts in frequency only); a band that is off goes on when its point is moved.
 */
@Component({
  selector: 'app-parametric-eq',
  imports: [TranslatePipe, KnobComponent, FaderComponent, SelectorComponent, PowerToggleComponent],
  template: `
    <div class="plot" #plot>
      <svg
        [attr.viewBox]="'0 0 ' + width() + ' ' + HEIGHT"
        [attr.height]="HEIGHT"
        role="group"
        [attr.aria-label]="'fx.eqGraph' | t"
        (wheel)="onWheel($event)"
      >
        <rect class="back" x="0" y="0" [attr.width]="width()" [attr.height]="HEIGHT" />
        @for (line of verticals; track line.f) {
          <line
            class="grid"
            [attr.x1]="x(line.f)"
            y1="0"
            [attr.x2]="x(line.f)"
            [attr.y2]="HEIGHT"
          />
          <text class="scale" [attr.x]="x(line.f) + 2" [attr.y]="HEIGHT - 3">{{ line.text }}</text>
        }
        @for (db of horizontals; track db) {
          <line
            class="grid"
            [class.zero]="db === 0"
            x1="0"
            [attr.y1]="y(db)"
            [attr.x2]="width()"
            [attr.y2]="y(db)"
          />
          <text class="scale" x="2" [attr.y]="y(db) - 2">{{ db > 0 ? '+' + db : db }}</text>
        }
        <path class="spectrum" [attr.d]="spectrum()" />
        <path class="fill" [attr.d]="area()" />
        <path class="curve" [attr.d]="curve()" />
        @for (band of bands; track band.id; let i = $index) {
          <g
            class="point"
            role="button"
            tabindex="0"
            [class.off]="!isOn(band)"
            [class.chosen]="band === chosen()"
            [attr.transform]="'translate(' + x(value(band.freq)) + ' ' + pointY(band) + ')'"
            [attr.aria-label]="band.label | t"
            (pointerdown)="onDown($event, band)"
            (pointermove)="onMove($event)"
            (pointerup)="onUp($event)"
            (pointercancel)="onUp($event)"
            (dblclick)="reset(band)"
            (focus)="chosen.set(band)"
            (keydown)="onKey($event, band)"
          >
            <title>{{ (band.label | t) + ' · ' + describe(band) }}</title>
            <circle class="reach" r="13" />
            <circle class="dot" r="8" />
            <text class="number" y="3.5">{{ i + 1 }}</text>
          </g>
        }
      </svg>
    </div>
    <div class="bands" role="radiogroup" [attr.aria-label]="'fx.bands' | t">
      @for (band of bands; track band.id; let i = $index) {
        <button
          type="button"
          class="band"
          role="radio"
          [class.on]="band === chosen()"
          [class.off]="!isOn(band)"
          [attr.aria-checked]="band === chosen()"
          [attr.aria-label]="band.label | t"
          [title]="band.label | t"
          (click)="chosen.set(band)"
        >
          {{ i + 1 }}
        </button>
      }
    </div>
    @let band = chosen();
    <div class="values">
      <div class="main">
        <div class="head">
          <app-power-toggle
            [on]="isOn(band)"
            [label]="'fx.bandOn' | t"
            (toggled)="commit(band.on, $event ? 'on' : 'off')"
          />
          <span class="name">{{ band.label | t }}</span>
        </div>
        <div class="knobs">
          @for (param of knobs(); track param.id) {
            <app-knob
              [label]="param.label | t"
              [min]="param.min"
              [max]="param.max"
              [log]="!!param.log"
              [default]="param.default"
              [origin]="param.min < 0 ? 0 : undefined"
              [format]="tools(param).format"
              [round]="tools(param).round"
              [value]="value(param.id)"
              (valueChange)="preview(param.id, $event)"
              (committed)="commit(param.id, $event)"
            />
          }
          @if (band.slope; as slope) {
            <app-selector
              [label]="'fx.slope' | t"
              [options]="slopes"
              [value]="text(slope)"
              (changed)="commit(slope, $event)"
            />
          }
        </div>
      </div>
      <app-fader
        [label]="output.label | t"
        [min]="output.min"
        [max]="output.max"
        [default]="output.default"
        [format]="tools(output).format"
        [round]="tools(output).round"
        [value]="value(output.id)"
        (valueChange)="preview(output.id, $event)"
        (committed)="commit(output.id, $event)"
      />
    </div>
  `,
  styles: `
    :host {
      display: block;
      padding: 8px 8px 6px;
      user-select: none;
    }
    svg {
      display: block;
      width: 100%;
      touch-action: none;
    }
    .back {
      fill: var(--mat-sys-surface-container-lowest);
      stroke: var(--mat-sys-outline-variant);
    }
    .grid {
      stroke: var(--mat-sys-outline-variant);
      stroke-width: 0.5;
      &.zero {
        stroke: var(--mat-sys-outline);
        stroke-width: 1;
      }
    }
    .scale {
      font: 9px var(--mat-sys-label-small-font);
      fill: var(--mat-sys-on-surface-variant);
      pointer-events: none;
    }
    .spectrum {
      fill: var(--mat-sys-tertiary);
      opacity: 0.25;
      pointer-events: none;
    }
    .fill {
      fill: var(--mat-sys-primary);
      opacity: 0.15;
      pointer-events: none;
    }
    .curve {
      fill: none;
      stroke: var(--mat-sys-primary);
      stroke-width: 1.5;
      stroke-linejoin: round;
      pointer-events: none;
    }
    .point {
      cursor: grab;
      outline: none;
      &:active {
        cursor: grabbing;
      }
      .reach {
        fill: transparent;
      }
      .dot {
        fill: var(--mat-sys-surface-container-high);
        stroke: var(--mat-sys-primary);
        stroke-width: 1.5;
      }
      .number {
        font: 600 10px var(--mat-sys-label-small-font);
        text-anchor: middle;
        fill: var(--mat-sys-on-surface);
      }
      &.chosen .dot {
        fill: var(--mat-sys-primary);
      }
      &.chosen .number {
        fill: var(--mat-sys-on-primary);
      }
      &.off {
        opacity: 0.5;
      }
      &:focus-visible .reach {
        stroke: var(--mat-sys-primary);
        stroke-width: 1.5;
      }
    }
    .bands {
      display: flex;
      gap: 4px;
      padding: 8px 0 4px;
    }
    .band {
      flex: 1 1 0;
      padding: 4px 0;
      border: 1px solid var(--mat-sys-outline-variant);
      border-radius: 6px;
      background: none;
      color: var(--mat-sys-on-surface);
      font: var(--mat-sys-label-medium);
      cursor: pointer;
      &.off {
        color: var(--mat-sys-outline);
      }
      &.on {
        background: var(--mat-sys-secondary-container);
        color: var(--mat-sys-on-secondary-container);
      }
      &.on.off {
        opacity: 0.6;
      }
      &:focus-visible {
        outline: 2px solid var(--mat-sys-primary);
      }
    }
    .values {
      display: flex;
      align-items: flex-end;
    }
    .main {
      flex: 1 1 auto;
      min-width: 0;
    }
    .head {
      display: flex;
      align-items: center;
      gap: 4px;
      font: var(--mat-sys-label-large);
    }
    .knobs {
      display: flex;
      justify-content: space-around;
      align-items: center;
      min-height: 84px;
    }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class ParametricEqComponent {
  readonly effect = input.required<TrackEffect>();
  readonly trackId = input.required<string>();

  private readonly edits = inject(EditService);
  private readonly playback = inject(PlaybackService);
  private readonly plot = viewChild.required<ElementRef<HTMLElement>>('plot');

  protected readonly HEIGHT = HEIGHT;
  protected readonly bands = EQ_BANDS;
  protected readonly slopes = ['12', '24'];
  protected readonly output = numberOf('output');
  protected readonly verticals = [
    { f: 100, text: '100' },
    { f: 1000, text: '1k' },
    { f: 10000, text: '10k' },
  ];
  protected readonly horizontals = [12, 0, -12];

  protected readonly chosen = signal<EqBand>(EQ_BANDS[2]);
  /** Width of the plot (px): the drawing is in pixels, so the points stay round. */
  protected readonly width = signal(290);
  protected readonly spectrum = signal('');

  protected readonly knobs = computed(() => {
    const band = this.chosen();
    return [band.freq, band.gain, band.q].flatMap((id) => (id ? [numberOf(id)] : []));
  });

  private readonly response = computed(() =>
    eqResponse(this.effect(), FREQUENCIES).map(
      (db, i) => `${this.x(FREQUENCIES[i]).toFixed(1)},${this.y(db).toFixed(1)}`,
    ),
  );
  protected readonly curve = computed(() => `M${this.response().join('L')}`);
  protected readonly area = computed(
    () => `M0,${this.y(0)}L${this.response().join('L')}L${this.width()},${this.y(0)}Z`,
  );

  private drag?: { band: EqBand; dx: number; dy: number; moved: boolean };
  /** Values of the wheel or key steps not yet an undo step. */
  private pending?: {
    trackId: string;
    effectId: string;
    params: Record<string, EffectValue>;
    timer: number;
  };
  private readonly toolsCache = new Map<
    string,
    { format: (v: number) => string; round: (v: number) => number }
  >();

  constructor() {
    const destroyed = inject(DestroyRef);
    afterNextRender(() => {
      const observer = new ResizeObserver(([entry]) => {
        if (entry.contentRect.width > 0) this.width.set(Math.round(entry.contentRect.width));
      });
      observer.observe(this.plot().nativeElement);
      destroyed.onDestroy(() => observer.disconnect());
    });
    let frame = 0;
    const draw = () => {
      this.drawSpectrum();
      frame = requestAnimationFrame(draw);
    };
    effect(() => {
      const playing = this.playback.playing();
      cancelAnimationFrame(frame);
      if (playing) frame = requestAnimationFrame(draw);
      else this.spectrum.set('');
    });
    destroyed.onDestroy(() => {
      cancelAnimationFrame(frame);
      this.settle();
    });
  }

  protected x(frequency: number): number {
    return (Math.log(frequency / LOW) / Math.log(HIGH / LOW)) * this.width();
  }

  protected y(db: number): number {
    return HEIGHT / 2 - (Math.max(-RANGE, Math.min(RANGE, db)) / RANGE) * (HEIGHT / 2);
  }

  protected value(id: string): number {
    return numberParam(this.effect(), id);
  }

  protected text(id: string): string {
    return String(paramValue(this.effect(), PARAMS.get(id) as EffectParam));
  }

  protected isOn(band: EqBand): boolean {
    return bandOn(this.effect(), band);
  }

  protected pointY(band: EqBand): number {
    return this.y(band.gain ? this.value(band.gain) : 0);
  }

  protected describe(band: EqBand): string {
    return [band.freq, band.gain]
      .flatMap((id) => (id ? [formatParam(numberOf(id), this.value(id))] : []))
      .join(' · ');
  }

  protected tools(param: NumberParam) {
    let tools = this.toolsCache.get(param.id);
    if (!tools) {
      tools = { format: (v) => formatParam(param, v), round: (v) => roundParam(param, v) };
      this.toolsCache.set(param.id, tools);
    }
    return tools;
  }

  protected preview(id: string, value: EffectValue): void {
    this.settle();
    this.edits.previewEffectParam(this.trackId(), this.effect().id, id, value);
  }

  protected commit(id: string, value: EffectValue): void {
    this.settle();
    this.edits.commitEffectParam(this.trackId(), this.effect().id, id, value);
  }

  /** Double click on a point: a cut goes off, the other bands back to 0 dB. */
  protected reset(band: EqBand): void {
    if (band.gain) this.commit(band.gain, 0);
    else this.commit(band.on, 'off');
  }

  protected onDown(event: PointerEvent, band: EqBand): void {
    if (event.button !== 0) return;
    this.settle();
    this.chosen.set(band);
    (event.currentTarget as Element).setPointerCapture(event.pointerId);
    const at = this.position(event);
    this.drag = {
      band,
      dx: this.x(this.value(band.freq)) - at.x,
      dy: this.pointY(band) - at.y,
      moved: false,
    };
  }

  protected onMove(event: PointerEvent): void {
    if (!this.drag) return;
    const at = this.position(event);
    this.drag.moved = true;
    this.edits.previewEffectParams(
      this.trackId(),
      this.effect().id,
      this.placed(this.drag.band, at.x + this.drag.dx, at.y + this.drag.dy),
    );
  }

  protected onUp(event: PointerEvent): void {
    const drag = this.drag;
    if (!drag) return;
    this.drag = undefined;
    (event.currentTarget as Element).releasePointerCapture(event.pointerId);
    if (drag.moved) this.edits.commitEffectParams(this.trackId(), this.effect().id, {});
  }

  /** The wheel changes the width of the chosen bell. */
  protected onWheel(event: WheelEvent): void {
    const q = this.chosen().q;
    if (!q || this.drag) return;
    event.preventDefault();
    this.step({ [q]: roundParam(numberOf(q), this.value(q) * (event.deltaY < 0 ? 1.1 : 1 / 1.1)) });
  }

  /** Arrows: frequency (a twelfth of an octave, Shift finer) and gain (0.5 dB, Shift 0.1). */
  protected onKey(event: KeyboardEvent, band: EqBand): void {
    const side = event.key === 'ArrowRight' ? 1 : event.key === 'ArrowLeft' ? -1 : 0;
    const up = event.key === 'ArrowUp' ? 1 : event.key === 'ArrowDown' ? -1 : 0;
    if (!side && !up) return;
    event.preventDefault();
    // not to the shortcuts of the app (arrows move the clips)
    event.stopPropagation();
    const params: Record<string, EffectValue> = { [band.on]: 'on' };
    if (side)
      params[band.freq] = roundParam(
        numberOf(band.freq),
        this.value(band.freq) * 2 ** (side / (event.shiftKey ? 48 : 12)),
      );
    if (up && band.gain)
      params[band.gain] = roundParam(
        numberOf(band.gain),
        this.value(band.gain) + up * (event.shiftKey ? 0.1 : 0.5),
      );
    this.step(params);
  }

  private position(event: PointerEvent): { x: number; y: number } {
    const box = this.plot().nativeElement.getBoundingClientRect();
    return { x: event.clientX - box.left, y: event.clientY - box.top };
  }

  private placed(band: EqBand, x: number, y: number): Record<string, EffectValue> {
    const params: Record<string, EffectValue> = {
      [band.on]: 'on',
      [band.freq]: roundParam(numberOf(band.freq), LOW * (HIGH / LOW) ** (x / this.width())),
    };
    if (band.gain)
      params[band.gain] = roundParam(
        numberOf(band.gain),
        ((HEIGHT / 2 - y) / (HEIGHT / 2)) * RANGE,
      );
    return params;
  }

  private step(params: Record<string, EffectValue>): void {
    const trackId = this.trackId();
    const effectId = this.effect().id;
    clearTimeout(this.pending?.timer);
    this.edits.previewEffectParams(trackId, effectId, params);
    this.pending = {
      trackId,
      effectId,
      params,
      timer: window.setTimeout(() => this.settle(), SETTLE),
    };
  }

  /** Closes the wheel or key steps under way as one undo step. */
  private settle(): void {
    const pending = this.pending;
    if (!pending) return;
    this.pending = undefined;
    clearTimeout(pending.timer);
    this.edits.commitEffectParams(pending.trackId, pending.effectId, pending.params);
  }

  private drawSpectrum(): void {
    const spectrum = this.playback.spectrum(this.trackId(), this.effect().id);
    if (!spectrum) return this.spectrum.set('');
    const { levels, step } = spectrum;
    const points = FREQUENCIES.map((f, i) => {
      // the loudest of the frequencies between this point and the next one
      const from = Math.min(levels.length - 1, Math.round(f / step));
      const to = Math.min(levels.length - 1, Math.round((FREQUENCIES[i + 1] ?? f) / step));
      let level = -Infinity;
      for (let k = from; k <= to; k++) level = Math.max(level, levels[k]);
      const share = (level + TILT * Math.log2(f / 1000) - FLOOR) / (TOP - FLOOR);
      return `${this.x(f).toFixed(1)},${(HEIGHT * (1 - Math.max(0, Math.min(1, share)))).toFixed(1)}`;
    });
    this.spectrum.set(`M0,${HEIGHT}L${points.join('L')}L${this.width()},${HEIGHT}Z`);
  }
}
