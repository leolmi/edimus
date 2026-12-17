import { Injectable, inject } from '@angular/core';
import { MatDialog } from '@angular/material/dialog';
import { firstValueFrom } from 'rxjs';
import { AskDialogComponent, AskDialogData } from '../shared/ask-dialog.component';
import { I18nService } from './i18n/i18n.service';

export type AskChoice = 'yes' | 'no' | 'cancel';

export interface AskOptions {
  /** With a Cancel answer too: Esc and a click outside give it. */
  cancellable?: boolean;
  /** Label of the yes answer (default "Yes"), better a verb saying what it does ("Delete", "Save"). */
  yes?: string;
  /** Label of the no answer (default "No"). */
  no?: string;
  /** The yes answer removes something: shown in the error color. */
  danger?: boolean;
}

/**
 * Questions to the user in a dialog of the app, in its style: every confirmation goes through here, never through
 * the message boxes of the system or of the browser.
 */
@Injectable({ providedIn: 'root' })
export class AskService {
  private readonly dialogs = inject(MatDialog);
  private readonly i18n = inject(I18nService);

  /** Esc (or a click outside) is cancel when there is a Cancel answer, otherwise no. */
  async ask(title: string, message: string, options: AskOptions = {}): Promise<AskChoice> {
    const data: AskDialogData = {
      title,
      message,
      yes: options.yes ?? this.i18n.t('common.yes'),
      no: options.no ?? this.i18n.t('common.no'),
      cancellable: !!options.cancellable,
      danger: !!options.danger,
    };
    const ref = this.dialogs.open<AskDialogComponent, AskDialogData, AskChoice>(AskDialogComponent, { data });
    return (await firstValueFrom(ref.afterClosed())) ?? (options.cancellable ? 'cancel' : 'no');
  }
}
