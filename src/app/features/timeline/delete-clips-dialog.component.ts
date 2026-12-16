import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MAT_DIALOG_DATA, MatDialogModule } from '@angular/material/dialog';
import { TranslatePipe } from '../../core/i18n/translate.pipe';

export interface DeleteClipsDialogData {
  /** Names of the audio files no other clip of the montage uses. */
  files: string[];
}

/** What to delete: only the clips, or their audio files too. */
export type DeleteClipsChoice = 'clips' | 'files';

/**
 * Asked when deleted audio clips leave files unused: the files go only on an explicit choice
 * (the focused answer keeps them, as does Esc, which cancels).
 */
@Component({
  selector: 'app-delete-clips-dialog',
  imports: [MatButtonModule, MatDialogModule, TranslatePipe],
  template: `
    <h2 mat-dialog-title>{{ 'clip.deleteTitle' | t }}</h2>
    <mat-dialog-content class="content">
      <p>{{ (data.files.length === 1 ? 'clip.deleteFileAsk' : 'clip.deleteFilesAsk') | t }}</p>
      <ul class="files">
        @for (file of data.files; track $index) {
          <li>{{ file }}</li>
        }
      </ul>
      <p class="warning">{{ 'clip.deleteFileWarning' | t }}</p>
    </mat-dialog-content>
    <mat-dialog-actions align="end">
      <button mat-button mat-dialog-close>{{ 'common.cancel' | t }}</button>
      <button mat-button [mat-dialog-close]="'files'">{{ 'clip.deleteWithFile' | t }}</button>
      <button mat-flat-button cdkFocusInitial [mat-dialog-close]="'clips'">{{ 'clip.deleteOnlyClip' | t }}</button>
    </mat-dialog-actions>
  `,
  styles: `
    .content {
      width: min(460px, 85vw);
    }
    .files {
      margin: 0;
      padding-left: 20px;
      word-break: break-all;
    }
    .warning {
      color: var(--mat-sys-error);
    }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class DeleteClipsDialogComponent {
  protected readonly data = inject<DeleteClipsDialogData>(MAT_DIALOG_DATA);
}
