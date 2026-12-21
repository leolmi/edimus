import { ChangeDetectionStrategy, Component, ElementRef, computed, effect, inject, resource, signal, viewChild } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatButtonToggleModule } from '@angular/material/button-toggle';
import { MatDialogModule, MatDialogRef } from '@angular/material/dialog';
import { MatIconModule } from '@angular/material/icon';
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
import { LeadSheet, LeadSheetItem, LeadSheetPart } from '../../core/montage/montage.model';
import { MontageService } from '../../core/montage/montage.service';
import { RouteService } from '../../core/route.service';
import { TimelineService } from '../../core/timeline/timeline.service';
import { FieldComponent } from '../../shared/controls/field.component';

/** Lead sheets of the montage (see docs/leadsheet.md): what the montage does not know, the preview of each track and the PDFs. */
@Component({
  selector: 'app-leadsheet-dialog',
  imports: [FieldComponent, MatButtonModule, MatButtonToggleModule, MatDialogModule, MatIconModule, MatSelectModule, MatTooltipModule, TranslatePipe],
  template: `
    <h2 mat-dialog-title>{{ 'leadsheet.title' | t }}</h2>
    <mat-dialog-content class="content">
      <div class="fields">
        <app-field>
          <span fieldLabel>{{ 'leadsheet.track' | t }}</span>
          <mat-select [value]="track()" (valueChange)="setTrack($event)">
            <mat-option value="">{{ 'leadsheet.trackNone' | t }}</mat-option>
            @for (track of tracks; track track.id) {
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
          <span class="label">{{ 'leadsheet.sheets' | t }}</span>
          @if (items().length) {
            <ul>
              @for (item of items(); track item) {
                <li>
                  <button type="button" class="name" [class.shown]="item === added()" (click)="show(item)">{{ sheets.name(item) }}</button>
                  <button mat-icon-button class="small" [disabled]="saving()" [matTooltip]="'leadsheet.remove' | t" [attr.aria-label]="'leadsheet.remove' | t" (click)="remove(item)">
                    <mat-icon>close</mat-icon>
                  </button>
                </li>
              }
            </ul>
          } @else {
            <span class="hint">{{ 'leadsheet.sheetsNone' | t }}</span>
          }
          <button mat-flat-button [disabled]="!keyValid() || !items().length || saving()" (click)="savePdf()">{{ (saving() ? 'leadsheet.saving' : 'leadsheet.savePdf') | t }}</button>
        </div>
      </div>
      <div class="preview">
        <div class="header">
          <mat-button-toggle-group hideSingleSelectionIndicator [value]="part()" (valueChange)="part.set($event)" [attr.aria-label]="'leadsheet.preview' | t">
            @for (p of parts(); track p) {
              <mat-button-toggle [value]="p">{{ partKey(p) | t }}</mat-button-toggle>
            }
          </mat-button-toggle-group>
          <button mat-stroked-button [disabled]="!!added() || saving()" (click)="add()">
            <mat-icon>playlist_add</mat-icon>
            {{ 'leadsheet.add' | t }}
          </button>
        </div>
        <div class="page">
          @if (engraver.error()) {
            <p class="error">{{ 'leadsheet.error' | t }}</p>
          }
          <div #paper></div>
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
    </mat-dialog-content>
    <mat-dialog-actions align="end">
      @if (message(); as m) {
        <span class="message" [class.error]="m.key === 'leadsheet.saveError'">{{ m.key | t: m.params }}</span>
      }
      <button mat-button mat-dialog-close>{{ 'common.close' | t }}</button>
      <button mat-button [disabled]="!keyValid() || montages.locked()" (click)="keep()">{{ 'leadsheet.keep' | t }}</button>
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
      display: flex;
      flex-direction: column;
      gap: 8px;
      margin-top: 6px;
      padding-top: 12px;
      border-top: 1px solid var(--mat-sys-outline-variant);
      ul {
        margin: 0;
        padding: 0;
        list-style: none;
      }
      li {
        display: flex;
        align-items: center;
        gap: 4px;
      }
      .name {
        flex: 1 1 auto;
        padding: 6px 10px;
        border: none;
        border-radius: var(--mat-sys-corner-small);
        background: none;
        color: var(--mat-sys-on-surface);
        font: var(--mat-sys-body-medium);
        min-width: 0;
        overflow: hidden;
        text-align: left;
        text-overflow: ellipsis;
        white-space: nowrap;
        cursor: pointer;
        &:hover,
        &:focus-visible {
          background: var(--mat-sys-surface-container-highest);
        }
        &.shown {
          background: var(--mat-sys-secondary-container);
          color: var(--mat-sys-on-secondary-container);
        }
      }
    }
    .small {
      --mat-icon-button-state-layer-size: 32px;
      --mat-icon-button-icon-size: 18px;
      padding: 7px;
    }
    .label {
      font: var(--mat-sys-label-medium);
      color: var(--mat-sys-on-surface-variant);
    }
    .hint {
      font: var(--mat-sys-body-small);
      color: var(--mat-sys-on-surface-variant);
    }
    .preview {
      display: flex;
      flex: 1 1 auto;
      flex-direction: column;
      gap: 8px;
      min-width: 0;
    }
    .header {
      display: flex;
      flex: none;
      flex-wrap: wrap;
      align-items: center;
      justify-content: space-between;
      gap: 8px;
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
      flex: none;
      max-height: 96px;
      overflow-y: auto;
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
  protected readonly sheets = inject(LeadSheetService);
  private readonly i18n = inject(I18nService);
  private readonly playback = inject(PlaybackService);
  private readonly timeline = inject(TimelineService);
  protected readonly montages = inject(MontageService);
  protected readonly routes = inject(RouteService);

  private readonly paper = viewChild.required<ElementRef<HTMLElement>>('paper');

  protected readonly partKey = (part: LeadSheetPart) => `leadsheet.part.${part}` as const;
  protected readonly tracks = this.sheets.tracks();
  private readonly initial = this.sheets.settings();
  protected readonly route = signal(this.initial.routeTrackId ?? '');
  protected readonly composer = signal(this.initial.composer ?? '');
  protected readonly style = signal(this.initial.style ?? '');
  protected readonly key = signal(this.initial.key ?? '');
  /** The ones to save, a PDF each. */
  protected readonly items = signal<LeadSheetItem[]>(this.initial.sheets);
  protected readonly keyValid = computed(() => !this.key().trim() || normalizeKey(this.key()) !== null);
  private readonly first = this.initial.sheets[0] ?? this.sheets.first();
  /** Track (empty: chords only) and part in the preview. */
  protected readonly track = signal(this.first.trackId ?? '');
  protected readonly part = signal<LeadSheetPart>(this.first.part);
  protected readonly parts = computed(() => this.sheets.partsOf(this.track()));
  /** The one in the preview, when it is among the ones to save. */
  protected readonly added = computed(() => this.items().find((i) => (i.trackId ?? '') === this.track() && i.part === this.part()));

  protected readonly saving = signal(false);
  /** Outcome of the last saving. */
  protected readonly message = signal<StatusMessage | null>(null);

  private readonly settings = computed<LeadSheet>(() => {
    const texts = { composer: this.composer().trim(), style: this.style().trim(), key: normalizeKey(this.key()), routeTrackId: this.route() };
    return { ...Object.fromEntries(Object.entries(texts).filter(([, value]) => value)), sheets: this.items() };
  });
  protected readonly score = computed(() => this.sheets.score(this.settings(), { trackId: this.track(), part: this.part() }));
  protected readonly issues = computed(() => this.score()?.issues ?? []);

  protected readonly engraver = resource({ loader: loadEngraver });

  constructor() {
    effect(() => {
      const score = this.score();
      if (score && this.engraver.hasValue()) this.engraver.value().show(this.paper().nativeElement, this.sheets.abc(score, this.part()));
    });
  }

  /** The part follows the instrument of the track. */
  protected setTrack(trackId: string): void {
    this.track.set(trackId);
    if (trackId || !this.parts().includes(this.part())) this.part.set(this.sheets.partOf(trackId));
  }

  protected show(item: LeadSheetItem): void {
    this.track.set(item.trackId ?? '');
    this.part.set(item.part);
  }

  /** The one in the preview goes among the ones to save. */
  protected add(): void {
    const trackId = this.track();
    this.items.update((items) => [...items, { ...(trackId ? { trackId } : {}), part: this.part() }]);
  }

  protected remove(item: LeadSheetItem): void {
    this.items.update((items) => items.filter((i) => i !== item));
  }

  protected keep(): void {
    this.sheets.save(this.settings());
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
