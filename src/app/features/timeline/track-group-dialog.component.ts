import { ChangeDetectionStrategy, Component, inject, signal } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatCheckboxModule } from '@angular/material/checkbox';
import { MAT_DIALOG_DATA, MatDialogModule, MatDialogRef } from '@angular/material/dialog';
import { TranslatePipe } from '../../core/i18n/translate.pipe';
import { FieldComponent } from '../../shared/controls/field.component';

export interface TrackGroupDialogData {
  name: string;
  /** Tracks that can be grouped; `other`: name of another group they are in. */
  tracks: { id: string; name: string; checked: boolean; other?: string }[];
  /** A group being created (otherwise changed, or undone). */
  create: boolean;
}

/** What to do: the group with this name and these tracks, or no longer a group. */
export type TrackGroupChoice = { name: string; trackIds: string[] } | 'ungroup';

/** Name and tracks of a group of tracks. Closes with the choice, or nothing when cancelled. */
@Component({
  selector: 'app-track-group-dialog',
  imports: [FieldComponent, MatButtonModule, MatCheckboxModule, MatDialogModule, TranslatePipe],
  template: `
    <h2 mat-dialog-title>{{ (data.create ? 'trackGroup.newTitle' : 'trackGroup.editTitle') | t }}</h2>
    <mat-dialog-content class="content">
      <app-field>
        <span fieldLabel>{{ 'trackGroup.name' | t }}</span>
        <input #input cdkFocusInitial [value]="name()" (input)="name.set(input.value)" (keydown.enter)="confirm()" (focus)="input.select()" />
      </app-field>
      <div class="tracks" role="group" [attr.aria-label]="'trackGroup.tracks' | t">
        @for (track of data.tracks; track track.id) {
          <mat-checkbox [checked]="picked().has(track.id)" (change)="toggle(track.id, $event.checked)">
            {{ track.name }}
            @if (track.other) {
              <span class="other">{{ 'trackGroup.inOther' | t: { name: track.other } }}</span>
            }
          </mat-checkbox>
        }
      </div>
    </mat-dialog-content>
    <mat-dialog-actions>
      @if (!data.create) {
        <button mat-button class="ungroup" (click)="dialog.close('ungroup')">{{ 'trackGroup.ungroup' | t }}</button>
      }
      <button mat-button mat-dialog-close>{{ 'common.cancel' | t }}</button>
      <button mat-flat-button [disabled]="!valid()" (click)="confirm()">{{ (data.create ? 'trackGroup.create' : 'common.ok') | t }}</button>
    </mat-dialog-actions>
  `,
  styles: `
    .content {
      display: flex;
      flex-direction: column;
      gap: 12px;
      min-width: min(380px, 75vw);
    }
    .tracks {
      display: flex;
      flex-direction: column;
    }
    .other {
      color: var(--mat-sys-on-surface-variant);
      font: var(--mat-sys-body-small);
    }
    /* apart from the others: it is not an answer to the form */
    .ungroup {
      margin-right: auto;
    }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class TrackGroupDialogComponent {
  protected readonly data = inject<TrackGroupDialogData>(MAT_DIALOG_DATA);
  protected readonly dialog = inject(MatDialogRef<TrackGroupDialogComponent, TrackGroupChoice>);

  protected readonly name = signal(this.data.name);
  protected readonly picked = signal<ReadonlySet<string>>(new Set(this.data.tracks.filter((t) => t.checked).map((t) => t.id)));

  protected toggle(id: string, on: boolean): void {
    this.picked.update((ids) => {
      const next = new Set(ids);
      if (on) next.add(id);
      else next.delete(id);
      return next;
    });
  }

  /** A new group has two tracks at least; one already there may be left with one. */
  protected valid(): boolean {
    return !!this.name().trim() && this.picked().size >= (this.data.create ? 2 : 1);
  }

  protected confirm(): void {
    if (this.valid()) this.dialog.close({ name: this.name().trim(), trackIds: [...this.picked()] });
  }
}
