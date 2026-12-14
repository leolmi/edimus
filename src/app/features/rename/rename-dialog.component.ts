import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MAT_DIALOG_DATA, MatDialogModule, MatDialogRef } from '@angular/material/dialog';
import { TranslatePipe } from '../../core/i18n/translate.pipe';
import { FieldComponent } from '../../shared/controls/field.component';

export interface RenameDialogData {
  name: string;
  /** What the name is for: first step of the first save, the file (and its title), or only a title that is not the file name. */
  kind: 'firstSave' | 'file' | 'title';
}

/** Characters not allowed in file names (Windows rules, the strictest). */
const INVALID = /[\\/:*?"<>|]/;
const RESERVED = /^(con|prn|aux|nul|com\d|lpt\d)$/i;

/** Name of the montage: its title and, unless the two differ, its .edimus file. Closes with the name, or nothing when cancelled. */
@Component({
  selector: 'app-rename-dialog',
  imports: [FieldComponent, MatButtonModule, MatDialogModule, TranslatePipe],
  template: `
    <h2 mat-dialog-title>{{ (firstSave ? 'rename.firstSaveTitle' : 'rename.title') | t }}</h2>
    <mat-dialog-content class="content">
      <app-field class="field">
        <span fieldLabel>{{ 'rename.label' | t }}</span>
        <input
          #input
          cdkFocusInitial
          [value]="name()"
          (input)="name.set(input.value)"
          (keydown.enter)="confirm()"
          (focus)="input.select()"
        />
        @if (data.kind !== 'title') {
          <span fieldSuffix>.edimus</span>
        }
        @if (error(); as key) {
          <span fieldHint class="error">{{ key | t }}</span>
        } @else {
          <span fieldHint>{{ hint | t }}</span>
        }
      </app-field>
    </mat-dialog-content>
    <mat-dialog-actions align="end">
      <button mat-button mat-dialog-close>{{ 'common.cancel' | t }}</button>
      <button mat-flat-button [disabled]="!!error()" (click)="confirm()">
        {{ (firstSave ? 'rename.continue' : 'rename.confirm') | t }}
      </button>
    </mat-dialog-actions>
  `,
  styles: `
    .content {
      width: min(440px, 85vw);
    }
    .field {
      width: 100%;
    }
    .error {
      color: var(--mat-sys-error);
    }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class RenameDialogComponent {
  protected readonly data = inject<RenameDialogData>(MAT_DIALOG_DATA);
  private readonly dialog = inject(MatDialogRef<RenameDialogComponent, string>);

  protected readonly name = signal(this.data.name);
  protected readonly firstSave = this.data.kind === 'firstSave';
  protected readonly hint = ({ firstSave: 'rename.firstSaveHint', file: 'rename.hint', title: 'rename.titleHint' } as const)[this.data.kind];

  protected readonly error = computed(() => {
    const name = this.name().trim();
    if (!name) return 'rename.empty' as const;
    if (INVALID.test(name)) return 'rename.invalid' as const;
    if (RESERVED.test(name) || /[. ]$/.test(name)) return 'rename.reserved' as const;
    return null;
  });

  protected confirm(): void {
    if (!this.error()) this.dialog.close(this.name().trim());
  }
}
