import { ChangeDetectionStrategy, Component, ElementRef, computed, effect, inject, resource, signal, viewChild } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatButtonToggleModule } from '@angular/material/button-toggle';
import { MatCheckboxModule } from '@angular/material/checkbox';
import { MatDialogModule, MatDialogRef } from '@angular/material/dialog';
import { MatSelectModule } from '@angular/material/select';
import { MatTooltipModule } from '@angular/material/tooltip';
import { PlaybackService } from '../../core/audio/playback.service';
import type { StatusMessage } from '../../core/document.service';
import { I18nService } from '../../core/i18n/i18n.service';
import { TranslatePipe } from '../../core/i18n/translate.pipe';
import { loadEngraver } from '../../core/leadsheet/engraver';
import { ScoreIssue } from '../../core/leadsheet/leadsheet';
import { LeadSheetService } from '../../core/leadsheet.service';
import { normalizeKey } from '../../core/montage/keys';
import { LEAD_SHEET_PARTS, LeadSheet, LeadSheetPart } from '../../core/montage/montage.model';
import { MontageService } from '../../core/montage/montage.service';
import { RouteService } from '../../core/route.service';
import { TimelineService } from '../../core/timeline/timeline.service';
import { FieldComponent } from '../../shared/controls/field.component';

/** Lead sheet of the montage (see docs/leadsheet.md): what the montage does not know, the preview of each part and the PDFs. */
@Component({
  selector: 'app-leadsheet-dialog',
  imports: [FieldComponent, MatButtonModule, MatButtonToggleModule, MatCheckboxModule, MatDialogModule, MatSelectModule, MatTooltipModule, TranslatePipe],
  template: `
    <h2 mat-dialog-title>{{ 'leadsheet.title' | t }}</h2>
    <mat-dialog-content class="content">
      <div class="fields">
        <app-field>
          <span fieldLabel>{{ 'leadsheet.melody' | t }}</span>
          <mat-select [value]="melody()" (valueChange)="melody.set($event)">
            <mat-option value="">{{ 'leadsheet.melodyNone' | t }}</mat-option>
            @for (track of melodyTracks; track track.id) {
              <mat-option [value]="track.id">{{ track.name }}</mat-option>
            }
          </mat-select>
        </app-field>
        @if (routes.tracks().length) {
          <app-field>
            <span fieldLabel>{{ 'leadsheet.form' | t }}</span>
            <mat-select [value]="route()" (valueChange)="route.set($event)">
              <mat-option value="">{{ 'leadsheet.formNone' | t }}</mat-option>
              @for (track of routes.tracks(); track track.id) {
                <mat-option [value]="track.id">{{ track.name }}</mat-option>
              }
            </mat-select>
          </app-field>
        }
        <app-field>
          <span fieldLabel>{{ 'leadsheet.composer' | t }}</span>
          <input #composerInput [value]="composer()" (input)="composer.set(composerInput.value)" />
        </app-field>
        <app-field>
          <span fieldLabel>{{ 'leadsheet.style' | t }}</span>
          <input #styleInput placeholder="Medium Swing" [value]="style()" (input)="style.set(styleInput.value)" />
        </app-field>
        <app-field>
          <span fieldLabel>{{ 'leadsheet.key' | t }}</span>
          <input #keyInput maxlength="5" [placeholder]="score()?.guessedKey ?? ''" [value]="key()" (input)="key.set(keyInput.value)" />
          @if (keyValid()) {
            <span fieldHint>{{ (key().trim() ? 'leadsheet.keyHint' : 'leadsheet.keyGuessed') | t: { key: score()?.guessedKey ?? '' } }}</span>
          } @else {
            <span fieldHint class="error">{{ 'leadsheet.keyInvalid' | t }}</span>
          }
        </app-field>
        <div class="parts">
          <span class="label">{{ 'leadsheet.parts' | t }}</span>
          @for (p of allParts; track p) {
            <mat-checkbox [checked]="parts().includes(p)" (change)="togglePart(p, $event.checked)">{{ partKey(p) | t }}</mat-checkbox>
          }
        </div>
        @if (issues().length) {
          <div class="issues">
            <span>{{ 'leadsheet.issues' | t: { n: issues().length } }}</span>
            <ul>
              @for (issue of issues(); track $index) {
                <li>
                  <button type="button" [matTooltip]="'leadsheet.goTo' | t" (click)="goTo(issue)">{{ issueText(issue) }}</button>
                </li>
              }
            </ul>
          </div>
        }
      </div>
      <div class="preview">
        <mat-button-toggle-group hideSingleSelectionIndicator [value]="shown()" (valueChange)="shown.set($event)" [attr.aria-label]="'leadsheet.preview' | t">
          @for (p of allParts; track p) {
            <mat-button-toggle [value]="p">{{ partKey(p) | t }}</mat-button-toggle>
          }
        </mat-button-toggle-group>
        <div class="page">
          @if (engraver.error()) {
            <p class="error">{{ 'leadsheet.error' | t }}</p>
          }
          <div #paper></div>
        </div>
      </div>
    </mat-dialog-content>
    <mat-dialog-actions align="end">
      @if (message(); as m) {
        <span class="message" [class.error]="m.key === 'leadsheet.saveError'">{{ m.key | t: m.params }}</span>
      }
      <button mat-button mat-dialog-close>{{ 'common.close' | t }}</button>
      <button mat-button [disabled]="!keyValid() || montages.locked()" (click)="keep()">{{ 'leadsheet.keep' | t }}</button>
      <button mat-flat-button [disabled]="!keyValid() || !parts().length || saving()" (click)="savePdf()">{{ (saving() ? 'leadsheet.saving' : 'leadsheet.savePdf') | t }}</button>
    </mat-dialog-actions>
  `,
  styles: `
    .content {
      display: flex;
      gap: 20px;
      width: min(1160px, 90vw);
      height: 75vh;
    }
    .fields {
      display: flex;
      flex: 0 0 240px;
      flex-direction: column;
      gap: 10px;
      overflow-y: auto;
    }
    .parts {
      display: grid;
      grid-template-columns: 1fr 1fr;
    }
    .label {
      grid-column: 1 / -1;
      font: var(--mat-sys-label-medium);
      color: var(--mat-sys-on-surface-variant);
    }
    .preview {
      display: flex;
      flex: 1 1 auto;
      flex-direction: column;
      align-items: flex-start;
      gap: 8px;
      min-width: 0;
    }
    mat-button-toggle-group {
      flex: none;
    }
    .page {
      flex: 1 1 auto;
      box-sizing: border-box;
      width: 100%;
      min-height: 0;
      overflow-y: auto;
      padding: 8px 16px;
      border-radius: var(--mat-sys-corner-medium);
      background: var(--mat-sys-surface-container-lowest);
      color: var(--mat-sys-on-surface);
    }
    .issues {
      font: var(--mat-sys-body-small);
      color: var(--mat-sys-on-surface-variant);
      ul {
        margin: 4px 0 0;
        padding: 0;
        list-style: none;
      }
      button {
        padding: 3px 0;
        border: none;
        background: none;
        color: inherit;
        font: inherit;
        text-align: left;
        cursor: pointer;
        &:hover,
        &:focus-visible {
          color: var(--mat-sys-primary);
          text-decoration: underline;
        }
      }
    }
    .message {
      flex: 1 1 auto;
      min-width: 0;
      padding-left: 16px;
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
      font: var(--mat-sys-body-small);
      color: var(--mat-sys-on-surface-variant);
    }
    .error {
      color: var(--mat-sys-error);
    }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class LeadSheetDialogComponent {
  private readonly dialog = inject(MatDialogRef<LeadSheetDialogComponent>);
  private readonly sheets = inject(LeadSheetService);
  private readonly i18n = inject(I18nService);
  private readonly playback = inject(PlaybackService);
  private readonly timeline = inject(TimelineService);
  protected readonly montages = inject(MontageService);
  protected readonly routes = inject(RouteService);

  private readonly paper = viewChild.required<ElementRef<HTMLElement>>('paper');

  protected readonly allParts = LEAD_SHEET_PARTS;
  protected readonly partKey = (part: LeadSheetPart) => `leadsheet.part.${part}` as const;
  protected readonly melodyTracks = this.sheets.melodyTracks();
  private readonly initial = this.sheets.settings();
  protected readonly melody = signal(this.initial.melodyTrackId ?? '');
  protected readonly route = signal(this.initial.routeTrackId ?? '');
  protected readonly composer = signal(this.initial.composer ?? '');
  protected readonly style = signal(this.initial.style ?? '');
  protected readonly key = signal(this.initial.key ?? '');
  protected readonly parts = signal<LeadSheetPart[]>(this.initial.parts);
  protected readonly keyValid = computed(() => !this.key().trim() || normalizeKey(this.key()) !== null);
  /** Part in the preview. */
  protected readonly shown = signal<LeadSheetPart>(this.initial.parts[0]);

  protected readonly saving = signal(false);
  /** Outcome of the last saving. */
  protected readonly message = signal<StatusMessage | null>(null);

  private readonly settings = computed<LeadSheet>(() => {
    const texts = { composer: this.composer().trim(), style: this.style().trim(), key: normalizeKey(this.key()), melodyTrackId: this.melody(), routeTrackId: this.route() };
    return { ...Object.fromEntries(Object.entries(texts).filter(([, value]) => value)), parts: this.parts() };
  });
  protected readonly score = computed(() => this.sheets.score(this.settings()));
  protected readonly issues = computed(() => this.score()?.issues ?? []);

  protected readonly engraver = resource({ loader: loadEngraver });

  constructor() {
    effect(() => {
      const score = this.score();
      if (score && this.engraver.hasValue()) this.engraver.value().show(this.paper().nativeElement, this.sheets.abc(score, this.shown()));
    });
  }

  /** The part is saved or not; one just added is also shown. */
  protected togglePart(part: LeadSheetPart, on: boolean): void {
    this.parts.update((parts) => LEAD_SHEET_PARTS.filter((p) => (p === part ? on : parts.includes(p))));
    if (on) this.shown.set(part);
  }

  protected keep(): void {
    this.sheets.save({ ...this.settings(), parts: this.parts().length ? this.parts() : ['C'] });
    this.dialog.close();
  }

  /** Shows on the timeline what is to be checked: the dialog covers it, so its choices are kept and it closes. */
  protected goTo(issue: ScoreIssue): void {
    if (this.saving()) return;
    this.keep();
    this.timeline.selectClip(issue.sectionId ?? null);
    this.playback.seek(issue.time);
    this.timeline.centerOn(issue.time);
  }

  protected async savePdf(): Promise<void> {
    if (this.saving()) return;
    const settings = this.settings();
    this.saving.set(true);
    this.message.set(null);
    try {
      const message = await this.sheets.savePdf(settings);
      if (!message) return;
      this.message.set(message);
      if (message.key !== 'leadsheet.saveError') this.sheets.save(settings);
    } finally {
      this.saving.set(false);
    }
  }

  protected issueText(issue: ScoreIssue): string {
    const section = this.routes.sections().find((s) => s.id === issue.sectionId);
    const place = section
      ? this.i18n.t('leadsheet.place', { name: section.name || this.i18n.t('chart.unnamed'), bar: issue.bar ?? 0, beat: issue.beat ?? 0 })
      : `${issue.time.toFixed(1)} s`;
    return `${place}: ${this.i18n.t(`leadsheet.issue.${issue.kind}`, { text: issue.text ?? '' })}`;
  }
}
