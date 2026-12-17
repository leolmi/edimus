import { ChangeDetectionStrategy, Component, ElementRef, computed, effect, inject, input, signal, viewChild } from '@angular/core';
import { MatDividerModule } from '@angular/material/divider';
import { MatIconModule } from '@angular/material/icon';
import { MatMenuModule, MatMenuTrigger } from '@angular/material/menu';
import { PlaybackService } from '../../core/audio/playback.service';
import { I18nService } from '../../core/i18n/i18n.service';
import { TranslatePipe } from '../../core/i18n/translate.pipe';
import { chartLength } from '../../core/montage/chart';
import { ChartClip, Track } from '../../core/montage/montage.model';
import { MontageService } from '../../core/montage/montage.service';
import { RoutePlan, RouteSpan, RouteStep, rowAt, toMontageTime } from '../../core/montage/route';
import { RouteService } from '../../core/route.service';
import { ThemeColorsService } from '../../core/theme-colors.service';
import { TimelineService } from '../../core/timeline/timeline.service';
import { observeSize, prepareCanvas } from '../timeline/canvas';
import { RouteDialogService } from './route-dialog.service';

/** Height (px) of the first line from the top (room for the names), distance between the lines and room under the last one. */
const TOP = 34;
const ROW = 46;
const BOTTOM = 26;
/** Lowest lane: the header needs it. */
const MIN_HEIGHT = 100;

/** Radius (px) of a stop, of the point being played and of the end of the line, where the route grows. */
const STOP = 6;
const TRAIN = 8;
const END = 8;
/** Distance (px) of the end of the line from the last part, and reach of the pointer on stops and end. */
const END_GAP = 22;
const GRAB = 12;
/** How far (px) a line going back runs past the two ends before it turns: clear of the name over the stop. */
const TURN = 12;
/** Pointer movement (px) that turns a click on the end of the line into a drag. */
const DRAG = 4;
/** Seconds before and after a jump while its line is lit. */
const NEAR_JUMP = 1;

/** Height of the lane of a sequence: one line per pass. */
export const routeLaneHeight = (plan: RoutePlan | null): number => Math.max(MIN_HEIGHT, TOP + ((plan?.rows ?? 1) - 1) * ROW + BOTTOM);

const lineY = (row: number) => TOP + row * ROW;

/** What the menu was opened on. */
interface RouteMenu {
  /** On a stop. */
  step?: { index: number; name: string; at: number; section: string };
  /** On the end of the line: only the sections to go on with. */
  end?: boolean;
}

/**
 * Lane of a sequence: the route along the sections above it drawn as a railway line. Every pass is a line of its own,
 * aligned with the timeline, with a stop where each section starts; a dotted line goes back to where the next pass
 * starts. The part already played is coloured, and the point being played runs along it.
 */
@Component({
  selector: 'app-route-lane',
  imports: [MatDividerModule, MatIconModule, MatMenuModule, TranslatePipe],
  template: `
    <canvas #canvas></canvas>
    <div #anchor class="anchor" [matMenuTriggerFor]="routeMenu" [style.left.px]="menuAt().x" [style.top.px]="menuAt().y"></div>
    <mat-menu #routeMenu="matMenu">
      @let target = menu();
      @if (target.step; as step) {
        <button mat-menu-item (click)="startFrom(step.at)">
          <mat-icon>play_arrow</mat-icon>{{ 'route.startFrom' | t: { name: step.name } }}
        </button>
        <button mat-menu-item [disabled]="montages.locked()" (click)="insertAfter(step.index, step.section)">
          <mat-icon>repeat_one</mat-icon>{{ 'route.repeat' | t }}
        </button>
        <button mat-menu-item [disabled]="montages.locked()" [matMenuTriggerFor]="sectionsMenu">
          <mat-icon>add</mat-icon>{{ 'route.insert' | t }}
        </button>
        <button mat-menu-item [disabled]="montages.locked()" (click)="remove(step.index)">
          <mat-icon>delete</mat-icon>{{ 'route.remove' | t }}
        </button>
        <mat-divider />
      } @else {
        <button mat-menu-item [disabled]="montages.locked()" [matMenuTriggerFor]="sectionsMenu">
          <mat-icon>add</mat-icon>{{ 'route.append' | t }}
        </button>
      }
      <button mat-menu-item [disabled]="montages.locked()" (click)="dialogs.edit(track().id)">
        <mat-icon>edit</mat-icon>{{ 'route.edit' | t }}
      </button>
    </mat-menu>
    <mat-menu #sectionsMenu="matMenu">
      @for (section of routes.sections(); track section.id) {
        <button mat-menu-item (click)="insertAfter(menu().step?.index, section.id)">{{ nameOf(section, $index) }}</button>
      }
    </mat-menu>
  `,
  styles: `
    :host {
      display: block;
      position: relative;
      overflow: hidden;
    }
    canvas {
      position: absolute;
      inset: 0;
    }
    /* not the sequence being followed: it decides nothing now, so it steps back (still editable) */
    :host(.idle) canvas {
      opacity: 0.5;
    }
    .anchor {
      position: absolute;
      width: 0;
      height: 0;
    }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: {
    '[style.cursor]': 'cursor()',
    '[class.idle]': 'routes.mode() !== track().id',
    '(pointerdown)': 'onDown($event)',
    '(pointermove)': 'onMove($event)',
    '(pointerup)': 'onUp($event)',
    '(pointercancel)': 'drag.set(null)',
    '(contextmenu)': 'onContextMenu($event)',
    '(dblclick)': 'onDoubleClick($event)',
  },
})
export class RouteLaneComponent {
  readonly track = input.required<Track>();

  protected readonly routes = inject(RouteService);
  protected readonly montages = inject(MontageService);
  protected readonly dialogs = inject(RouteDialogService);
  private readonly playback = inject(PlaybackService);
  private readonly timeline = inject(TimelineService);
  private readonly theme = inject(ThemeColorsService);
  private readonly i18n = inject(I18nService);
  private readonly canvas = viewChild.required<ElementRef<HTMLCanvasElement>>('canvas');
  private readonly trigger = viewChild.required(MatMenuTrigger);
  private readonly size = observeSize();

  protected readonly cursor = signal('default');
  protected readonly menu = signal<RouteMenu>({});
  protected readonly menuAt = signal({ x: 0, y: 0 });
  /** End of the line being dragged to the section the route goes on with. */
  protected readonly drag = signal<{ x: number; y: number; fromX: number; moved: boolean } | null>(null);

  private readonly plan = computed(() => this.routes.plan(this.track().id));
  /** Time of the route being played, when this is the sequence followed. */
  private readonly now = computed(() => (this.routes.mode() === this.track().id ? this.playback.routeTime() : null));

  constructor() {
    effect(() => this.draw());
  }

  protected nameOf(section: ChartClip, index: number): string {
    return section.name.trim() || `${this.i18n.t('chart.unnamed')} ${index + 1}`;
  }

  // -------------------------------------------------------------------------------------------
  // drawing

  private draw(): void {
    const size = this.size();
    const ctx = prepareCanvas(this.canvas().nativeElement, size);
    const colors = this.theme.colors();
    const plan = this.plan();
    if (!plan || !size.width) return;
    const x = (time: number) => this.timeline.timeToX(time);
    const now = this.now();
    const family = colors.font.split('px ')[1];
    ctx.lineCap = 'round';

    // the section the line is dragged to
    const drag = this.drag();
    const over = drag?.moved ? this.sectionAt(drag.x) : undefined;
    if (over) {
      ctx.fillStyle = colors.envelope;
      ctx.globalAlpha = 0.16;
      const left = x(over.start);
      ctx.fillRect(left, 0, x(over.start + chartLength(over)) - left, size.height);
      ctx.globalAlpha = 1;
    }

    const line = (from: number, to: number, y: number, width: number, color: string) => {
      // what is far out of the view would only slow the canvas down
      const a = Math.max(-20, from);
      const b = Math.min(size.width + 20, to);
      if (b < a) return;
      ctx.strokeStyle = color;
      ctx.lineWidth = width;
      ctx.beginPath();
      ctx.moveTo(a, y);
      ctx.lineTo(b, y);
      ctx.stroke();
    };
    plan.spans.forEach((span, i) => {
      const y = lineY(span.row);
      const before = plan.spans[i - 1];
      if (before) this.drawJump(ctx, before, span, now);
      line(x(span.from), x(span.to), y, 3, colors.axis);
      if (now !== null && now > span.at) line(x(span.from), x(Math.min(span.to, span.from + now - span.at)), y, 5, colors.waveform);
    });

    // the end of the line: the route goes on from there
    if (!this.montages.locked()) {
      const end = this.endPoint(plan);
      const at = drag?.moved ? { x: drag.x, y: drag.y } : end;
      ctx.strokeStyle = drag ? colors.waveform : colors.axis;
      ctx.lineWidth = 2;
      ctx.setLineDash([1, 6]);
      ctx.beginPath();
      ctx.moveTo(end.x - END_GAP + 4, end.y);
      if (drag?.moved) ctx.lineTo(at.x, at.y);
      else ctx.lineTo(end.x - END, end.y);
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.fillStyle = colors.surface;
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.arc(at.x, at.y, END, 0, 2 * Math.PI);
      ctx.fill();
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(at.x - 3.5, at.y);
      ctx.lineTo(at.x + 3.5, at.y);
      ctx.moveTo(at.x, at.y - 3.5);
      ctx.lineTo(at.x, at.y + 3.5);
      ctx.stroke();
    }

    ctx.textBaseline = 'alphabetic';
    ctx.textAlign = 'left';
    ctx.font = `500 12px ${family}`;
    plan.steps.forEach((step, i) => {
      const cx = x(step.from);
      const y = lineY(step.row);
      const next = plan.steps[i + 1];
      const right = next?.row === step.row ? x(next.from) : Math.max(x(step.to), cx + 60);
      if (right < 0 || cx > size.width + 20) return;
      const passed = now !== null && now >= step.at - 1e-3;
      ctx.lineWidth = 2.5;
      ctx.strokeStyle = passed ? colors.waveform : colors.axis;
      ctx.fillStyle = passed ? colors.waveform : colors.surface;
      ctx.beginPath();
      ctx.arc(cx, y, STOP, 0, 2 * Math.PI);
      ctx.fill();
      ctx.stroke();
      // the name over the stop, as long as it fits before the next one
      const room = right - cx - 4;
      const playing = passed && now! < step.at + step.to - step.from;
      ctx.fillStyle = playing ? colors.waveform : colors.beat;
      let label = this.nameOf(step.section, step.index);
      if (ctx.measureText(label).width > room) label = label[0];
      if (ctx.measureText(label).width <= room) ctx.fillText(label, cx - 4, y - STOP - 6);
    });

    if (now !== null) {
      const cx = x(toMontageTime(plan, now));
      ctx.fillStyle = colors.waveform;
      ctx.strokeStyle = colors.surface;
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(cx, lineY(rowAt(plan, now)), TRAIN, 0, 2 * Math.PI);
      ctx.fill();
      ctx.stroke();
    }
  }

  /** The dotted line from the end of a stretch to the start of the next one: back on a line below, or ahead on the same one. Straight: the dots say it is a jump. */
  private drawJump(ctx: CanvasRenderingContext2D, from: RouteSpan, to: RouteSpan, now: number | null): void {
    const colors = this.theme.colors();
    const clampX = (px: number) => Math.min(this.size().width + 60, Math.max(-60, px));
    const x1 = clampX(this.timeline.timeToX(from.to));
    const x2 = clampX(this.timeline.timeToX(to.from));
    const y1 = lineY(from.row);
    const y2 = lineY(to.row);
    const lit = now !== null && Math.abs(now - to.at) < NEAR_JUMP;
    const passed = now !== null && now >= to.at;
    ctx.save();
    ctx.strokeStyle = lit || passed ? colors.waveform : colors.axis;
    ctx.globalAlpha = passed && !lit ? 0.55 : 1;
    ctx.lineWidth = lit ? 4 : 3;
    ctx.setLineDash([1, 7]);
    ctx.beginPath();
    ctx.moveTo(x1, y1);
    if (from.row !== to.row) {
      const middle = (y1 + y2) / 2;
      ctx.lineTo(x1 + TURN, y1);
      ctx.lineTo(x1 + TURN, middle);
      ctx.lineTo(x2 - TURN, middle);
      ctx.lineTo(x2 - TURN, y2);
    }
    ctx.lineTo(x2, y2);
    ctx.stroke();
    ctx.restore();
  }

  // -------------------------------------------------------------------------------------------
  // pointer

  private endPoint(plan: RoutePlan): { x: number; y: number } {
    return { x: this.timeline.timeToX(plan.spans.at(-1)!.to) + END_GAP, y: lineY(plan.rows - 1) };
  }

  private pointer(event: MouseEvent): { x: number; y: number } {
    const box = this.canvas().nativeElement.getBoundingClientRect();
    return { x: event.clientX - box.left, y: event.clientY - box.top };
  }

  private onEnd({ x, y }: { x: number; y: number }): boolean {
    const plan = this.plan();
    if (!plan || this.montages.locked()) return false;
    const end = this.endPoint(plan);
    return Math.hypot(x - end.x, y - end.y) <= GRAB;
  }

  private stepNear({ x, y }: { x: number; y: number }): RouteStep | undefined {
    return this.plan()?.steps.find((s) => Math.hypot(x - this.timeline.timeToX(s.from), y - lineY(s.row)) <= GRAB);
  }

  /** Time of the route at a point of the lane, on the line of a pass; null off the lines. */
  private timeNear({ x, y }: { x: number; y: number }): number | null {
    const time = this.timeline.xToTime(x);
    const span = this.plan()?.spans.find((s) => Math.abs(y - lineY(s.row)) <= GRAB && time >= s.from && time < s.to);
    return span ? span.at + time - span.from : null;
  }

  private sectionAt(x: number): ChartClip | undefined {
    const time = this.timeline.xToTime(x);
    return this.routes.sections().find((s) => time >= s.start && time < s.start + chartLength(s));
  }

  protected onDown(event: PointerEvent): void {
    if (event.button !== 0 || !(event.target instanceof HTMLCanvasElement)) return;
    const point = this.pointer(event);
    if (this.onEnd(point)) {
      (event.currentTarget as HTMLElement).setPointerCapture(event.pointerId);
      this.drag.set({ ...point, fromX: point.x, moved: false });
      return;
    }
    const at = this.stepNear(point)?.at ?? this.timeNear(point);
    if (at !== null) this.startFrom(at);
  }

  protected onMove(event: PointerEvent): void {
    const point = this.pointer(event);
    const drag = this.drag();
    if (drag) return this.drag.set({ ...point, fromX: drag.fromX, moved: drag.moved || Math.abs(point.x - drag.fromX) > DRAG });
    this.cursor.set(this.onEnd(point) ? 'grab' : this.stepNear(point) || this.timeNear(point) !== null ? 'pointer' : 'default');
  }

  protected onUp(event: PointerEvent): void {
    const drag = this.drag();
    if (!drag) return;
    this.drag.set(null);
    if (!drag.moved) return this.openMenu(event, { end: true });
    const section = this.sectionAt(this.pointer(event).x);
    if (section) this.insertAfter(undefined, section.id);
  }

  protected onContextMenu(event: MouseEvent): void {
    event.preventDefault();
    const step = this.stepNear(this.pointer(event));
    this.openMenu(
      event,
      step ? { step: { index: this.plan()!.steps.indexOf(step), name: this.nameOf(step.section, step.index), at: step.at, section: step.section.id } } : {},
    );
  }

  protected onDoubleClick(event: MouseEvent): void {
    const point = this.pointer(event);
    if (!this.montages.locked() && !this.stepNear(point) && !this.onEnd(point)) void this.dialogs.edit(this.track().id);
  }

  private openMenu(event: MouseEvent, menu: RouteMenu): void {
    this.menu.set(menu);
    this.menuAt.set(this.pointer(event));
    // after the anchor has moved
    setTimeout(() => this.trigger().openMenu());
  }

  // -------------------------------------------------------------------------------------------
  // commands

  /** Follows this sequence from a time of the route, which becomes the start point of the stops. */
  protected startFrom(at: number): void {
    const plan = this.plan();
    if (!plan) return;
    const time = toMontageTime(plan, at);
    this.routes.mode.set(this.track().id);
    this.playback.seek(time, at);
    this.playback.setCue(time, at);
  }

  /** The route without the sections no longer there: the steps drawn are its places. */
  private known(): string[] {
    return this.plan()?.steps.map((s) => s.section.id) ?? [];
  }

  /** Puts a section after a step (at the end with none). */
  protected insertAfter(step: number | undefined, section: string): void {
    const route = this.known();
    route.splice(step === undefined ? route.length : step + 1, 0, section);
    this.routes.setRoute(this.track().id, route);
  }

  protected remove(step: number): void {
    this.routes.setRoute(this.track().id, this.known().filter((_, i) => i !== step));
  }
}
