import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MAT_DIALOG_DATA, MatDialogModule, MatDialogRef } from '@angular/material/dialog';
import { MatSelectModule } from '@angular/material/select';
import { MatTooltipModule } from '@angular/material/tooltip';
import type { TranslationKey } from '../../core/i18n/it';
import { TranslatePipe } from '../../core/i18n/translate.pipe';
import { MAX_OCTAVES, adaptClips } from '../../core/instruments/adapt';
import { DEFAULT_KITS, DrumKit, noteName } from '../../core/instruments/kit';
import { KitRegistryService } from '../../core/instruments/kit-registry.service';
import { InstrumentType, Track, isMidiClip } from '../../core/montage/montage.model';
import { FieldComponent } from '../../shared/controls/field.component';

export interface TransformTrackData {
  track: Track;
  /** Kit playing the track now. */
  from: DrumKit;
}

export interface TransformTrackChoice {
  kit: string;
  octaves: number;
  copy: boolean;
}

/** Instruments offered, the first one chosen: the horns before, the likeliest change of a melody. */
const TARGETS: readonly InstrumentType[] = ['sax', 'trumpet', 'trombone', 'piano', 'bass'];

/** Makes a MIDI track play another instrument: which one, the octaves, on the track or on a copy, and what changes in the notes. */
@Component({
  selector: 'app-transform-track-dialog',
  imports: [FieldComponent, MatButtonModule, MatDialogModule, MatSelectModule, MatTooltipModule, TranslatePipe],
  template: `
    <h2 mat-dialog-title>{{ 'transform.title' | t }} — {{ data.track.name }}</h2>
    <mat-dialog-content class="content">
      <app-field>
        <span fieldLabel>{{ 'trackInfo.instrument' | t }}</span>
        <mat-select [value]="kitId()" (selectionChange)="chooseKit($event.value)">
          @for (group of groups; track group.type) {
            <mat-optgroup [label]="group.title | t">
              @for (kit of group.kits; track kit.id) {
                <mat-option [value]="kit.id" [matTooltip]="registry.summary(kit)" matTooltipPosition="left">{{ registry.label(kit) }}</mat-option>
              }
            </mat-optgroup>
          }
        </mat-select>
      </app-field>
      <div class="fields">
        <app-field>
          <span fieldLabel>{{ 'transform.octaves' | t }}</span>
          <mat-select [value]="report().octaves" (selectionChange)="octaves.set($event.value)">
            @for (n of octaveChoices; track n) {
              <mat-option [value]="n">{{ signed(n) }}{{ n === suggested().octaves ? ' ' + ('transform.suggested' | t) : '' }}</mat-option>
            }
          </mat-select>
        </app-field>
        <app-field>
          <span fieldLabel>{{ 'transform.on' | t }}</span>
          <mat-select [value]="copy()" (selectionChange)="chosenCopy.set($event.value)">
            <mat-option [value]="false">{{ 'transform.inPlace' | t }}</mat-option>
            <mat-option [value]="true">{{ 'transform.copy' | t }}</mat-option>
          </mat-select>
        </app-field>
      </div>
      <ul class="facts">
        <li>{{ 'transform.range' | t: range() }}</li>
        @if (report().folded; as n) {
          <li>{{ 'transform.folded' | t: { n } }}</li>
        }
        @if (report().dropped; as n) {
          <li>{{ (kit().instrument === 'bass' ? 'transform.droppedLow' : 'transform.droppedHigh') | t: { n } }}</li>
        }
        @if (report().pedal) {
          <li>{{ 'transform.pedal' | t }}</li>
        }
        @if (hasEq) {
          <li>{{ 'transform.eq' | t }}</li>
        }
      </ul>
    </mat-dialog-content>
    <mat-dialog-actions>
      <button mat-button mat-dialog-close>{{ 'common.cancel' | t }}</button>
      <button mat-flat-button (click)="apply()">{{ (copy() ? 'transform.applyCopy' : 'transform.apply') | t }}</button>
    </mat-dialog-actions>
  `,
  styles: `
    .content {
      display: flex;
      flex-direction: column;
      gap: 12px;
      min-width: min(460px, 75vw);
    }
    .fields {
      display: flex;
      gap: 12px;
      app-field {
        flex: 1 1 0;
        min-width: 0;
      }
    }
    .facts {
      margin: 0;
      padding-left: 20px;
      color: var(--mat-sys-on-surface-variant);
      font: var(--mat-sys-body-medium);
    }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class TransformTrackDialogComponent {
  protected readonly data = inject<TransformTrackData>(MAT_DIALOG_DATA);
  protected readonly registry = inject(KitRegistryService);
  private readonly dialog = inject(MatDialogRef<TransformTrackDialogComponent, TransformTrackChoice>);

  protected readonly groups = TARGETS.filter((type) => type !== this.data.track.instrument?.type)
    .map((type) => ({ type, title: (type === 'piano' ? 'midi.keys' : `midi.${type}`) as TranslationKey, kits: this.registry.kits(type).map((e) => e.kit) }))
    .filter((g) => g.kits.length);
  protected readonly octaveChoices = Array.from({ length: 2 * MAX_OCTAVES + 1 }, (_, i) => MAX_OCTAVES - i);
  protected readonly hasEq = !!this.data.track.effects?.some((e) => e.type === 'eq' || e.type === 'peq');
  private readonly clips = this.data.track.clips.filter(isMidiClip);

  protected readonly kitId = signal(DEFAULT_KITS[this.groups[0].type]);
  /** Octaves chosen by the user; null: the suggested ones. */
  protected readonly octaves = signal<number | null>(null);
  protected readonly chosenCopy = signal<boolean | null>(null);

  protected readonly kit = computed(() => this.registry.entry(this.kitId())!.kit);
  protected readonly suggested = computed(() => adaptClips(this.clips, this.data.from, this.kit()).report);
  protected readonly report = computed(() => {
    const octaves = this.octaves();
    return octaves === null ? this.suggested() : adaptClips(this.clips, this.data.from, this.kit(), octaves).report;
  });
  /** A copy unless told otherwise when some notes get lost. */
  protected readonly copy = computed(() => this.chosenCopy() ?? this.report().dropped > 0);
  protected readonly range = computed(() => {
    const { lo, hi } = this.kit().range!;
    return { n: this.report().notes, lo: noteName(lo), hi: noteName(hi) };
  });

  protected readonly signed = (n: number) => (n > 0 ? `+${n}` : n < 0 ? `−${-n}` : '0');

  protected chooseKit(id: string): void {
    this.kitId.set(id);
    // the octaves chosen were for the range of the other instrument
    this.octaves.set(null);
  }

  protected apply(): void {
    this.dialog.close({ kit: this.kitId(), octaves: this.report().octaves, copy: this.copy() });
  }
}
