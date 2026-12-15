import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MAT_DIALOG_DATA, MatDialogModule, MatDialogRef } from '@angular/material/dialog';
import { formatDuration } from '../../core/format';
import { TranslatePipe } from '../../core/i18n/translate.pipe';
import { MontageService } from '../../core/montage/montage.service';
import { parseRoute, planRoute, routeText } from '../../core/montage/route';
import { RouteService } from '../../core/route.service';
import { TimelineService } from '../../core/timeline/timeline.service';
import { FieldComponent } from '../../shared/controls/field.component';

export interface RouteDialogData {
  trackId: string;
  name: string;
  text: string;
}

/** The route of a sequence written as text (`AAPB | AAPBC | AAPB`). Closes with the sections in order, or nothing when cancelled. */
@Component({
  selector: 'app-route-dialog',
  imports: [FieldComponent, MatButtonModule, MatDialogModule, TranslatePipe],
  template: `
    <h2 mat-dialog-title>{{ 'route.editTitle' | t: { name: data.name } }}</h2>
    <mat-dialog-content class="content">
      <app-field class="field">
        <span fieldLabel>{{ 'route.text' | t }}</span>
        <input #input cdkFocusInitial [value]="text()" (input)="text.set(input.value)" (keydown.enter)="confirm()" />
        @if (parsed().unknown; as unknown) {
          <span fieldHint class="error">{{ 'route.unknown' | t: { text: unknown } }}</span>
        } @else {
          <span fieldHint>{{ summary() }}</span>
        }
      </app-field>
      <div class="sections">
        <span>{{ 'route.sections' | t }}</span>
        @for (section of sections(); track section.id) {
          <button mat-stroked-button type="button" (click)="add(section.id)">{{ section.label }}</button>
        }
      </div>
      <p class="hint">{{ 'route.syntax' | t }}</p>
    </mat-dialog-content>
    <mat-dialog-actions align="end">
      <button mat-button mat-dialog-close>{{ 'common.cancel' | t }}</button>
      <button mat-flat-button [disabled]="!valid()" (click)="confirm()">{{ 'common.ok' | t }}</button>
    </mat-dialog-actions>
  `,
  styles: `
    .content {
      width: min(520px, 85vw);
    }
    .field {
      width: 100%;
    }
    .sections {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      gap: 6px;
      margin-top: 8px;
      button {
        --mat-button-outlined-container-height: 28px;
        --mat-button-outlined-horizontal-padding: 12px;
        min-width: 0;
      }
    }
    .hint {
      margin: 12px 0 0;
      font: var(--mat-sys-body-small);
      color: var(--mat-sys-on-surface-variant);
    }
    .error {
      color: var(--mat-sys-error);
    }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class RouteDialogComponent {
  protected readonly data = inject<RouteDialogData>(MAT_DIALOG_DATA);
  private readonly dialog = inject(MatDialogRef<RouteDialogComponent, string[]>);
  private readonly routes = inject(RouteService);
  private readonly montages = inject(MontageService);
  private readonly timeline = inject(TimelineService);

  protected readonly text = signal(this.data.text);
  protected readonly parsed = computed(() => parseRoute(this.routes.sections(), this.text()));
  protected readonly valid = computed(() => !this.parsed().unknown && this.parsed().route.length > 0);
  /** The sections, each as the text writes it. */
  protected readonly sections = computed(() =>
    this.routes.sections().map((s) => {
      const short = routeText(this.routes.sections(), [s.id]);
      const name = s.name.trim();
      return { id: s.id, label: name && !short.startsWith(name) && !short.startsWith('#') ? `${short} · ${name}` : short };
    }),
  );
  /** The route as understood: passes and length. */
  protected readonly summary = computed(() => {
    const montage = this.montages.montage();
    const { route } = this.parsed();
    const plan = planRoute({ ...montage, tracks: montage.tracks.map((t) => (t.id === this.data.trackId ? { ...t, route } : t)) }, this.data.trackId, this.timeline.duration());
    return plan ? `${routeText(this.routes.sections(), route)} · ${formatDuration(plan.duration)}` : '';
  });

  protected add(sectionId: string): void {
    this.text.set(routeText(this.routes.sections(), [...this.parsed().route, sectionId]));
  }

  protected confirm(): void {
    if (this.valid()) this.dialog.close(this.parsed().route);
  }
}
