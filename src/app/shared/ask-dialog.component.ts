import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MAT_DIALOG_DATA, MatDialogModule } from '@angular/material/dialog';
import { TranslatePipe } from '../core/i18n/translate.pipe';

export interface AskDialogData {
  title: string;
  message: string;
  /** Labels of the answers (already translated): the yes one is the main button. */
  yes: string;
  no: string;
  /** With a Cancel button too (the question has three answers). */
  cancellable: boolean;
  /** The yes answer removes something: shown in the error color. */
  danger: boolean;
}

/** A question of the app (in place of the message boxes of the system): yes, no and, if asked, cancel. */
@Component({
  selector: 'app-ask-dialog',
  imports: [MatButtonModule, MatDialogModule, TranslatePipe],
  template: `
    <h2 mat-dialog-title>{{ data.title }}</h2>
    <mat-dialog-content class="content">{{ data.message }}</mat-dialog-content>
    <mat-dialog-actions align="end">
      @if (data.cancellable) {
        <button mat-button [mat-dialog-close]="'cancel'">{{ 'common.cancel' | t }}</button>
      }
      <button mat-button [mat-dialog-close]="'no'">{{ data.no }}</button>
      <button mat-flat-button cdkFocusInitial [class.danger]="data.danger" [mat-dialog-close]="'yes'">{{ data.yes }}</button>
    </mat-dialog-actions>
  `,
  styles: `
    .content {
      width: min(460px, 85vw);
      /* the messages may have line breaks, and long addresses */
      white-space: pre-line;
      overflow-wrap: anywhere;
    }
    .danger {
      --mat-button-filled-container-color: var(--mat-sys-error);
      --mat-button-filled-label-text-color: var(--mat-sys-on-error);
    }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class AskDialogComponent {
  protected readonly data = inject<AskDialogData>(MAT_DIALOG_DATA);
}
