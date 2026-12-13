import { ChangeDetectionStrategy, Component } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatDialogModule } from '@angular/material/dialog';
import { TranslatePipe } from '../../core/i18n/translate.pipe';
import { AiSetupComponent } from './ai-setup.component';

/** First start: offers to connect edimus to the AI clients found on this PC (see `AiOfferService`). */
@Component({
  selector: 'app-ai-offer-dialog',
  imports: [MatButtonModule, MatDialogModule, AiSetupComponent, TranslatePipe],
  template: `
    <h2 mat-dialog-title>{{ 'aiSetup.title' | t }}</h2>
    <mat-dialog-content class="content">
      <app-ai-setup offer />
      <p class="later">{{ 'aiSetup.later' | t }}</p>
    </mat-dialog-content>
    <mat-dialog-actions align="end">
      <button mat-button mat-dialog-close>{{ 'common.close' | t }}</button>
    </mat-dialog-actions>
  `,
  styles: `
    .content {
      width: min(520px, 90vw);
    }
    .later {
      margin: 16px 0 0;
      color: var(--mat-sys-on-surface-variant);
      font: var(--mat-sys-body-small);
    }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class AiOfferDialogComponent {}
