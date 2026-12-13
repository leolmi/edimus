import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MAT_DIALOG_DATA, MatDialogModule, MatDialogRef } from '@angular/material/dialog';
import { MatSelectModule } from '@angular/material/select';
import { formatDuration } from '../../core/format';
import { TranslatePipe } from '../../core/i18n/translate.pipe';
import { MAX_MIDI_BARS, MAX_MIDI_BPM, MIDI_METERS, MIN_MIDI_BPM } from '../../core/montage/midi';
import { meterLabel } from '../../core/montage/montage.model';
import { FieldComponent } from '../../shared/controls/field.component';

export interface MidiClipTiming {
  bpm: number;
  beatsPerBar: number;
  beatUnit: 4 | 8;
  bars: number;
}

export interface MidiClipDialogData extends MidiClipTiming {
  name: string;
  /** A section of the structure, maybe along the variable tempo of the audio (a new tempo makes it steady). */
  section?: { variable: boolean };
}

const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));

/** Tempo, meter and length in bars of a MIDI clip (the notes keep their beats) or of a section of the structure. */
@Component({
  selector: 'app-midi-clip-dialog',
  imports: [FieldComponent, MatButtonModule, MatDialogModule, MatSelectModule, TranslatePipe],
  template: `
    <h2 mat-dialog-title>{{ 'midiClip.title' | t }} — {{ data.name }}</h2>
    <mat-dialog-content class="content">
      <div class="fields">
        <app-field>
          <span fieldLabel>{{ 'midiClip.bpm' | t }}</span>
          <input type="number" [min]="minBpm" [max]="maxBpm" step="1" [value]="bpm()" (change)="setBpm(+$any($event.target).value)" />
          <span fieldSuffix>BPM</span>
        </app-field>
        <app-field>
          <span fieldLabel>{{ 'midiClip.meter' | t }}</span>
          <mat-select [value]="meterIndex()" (selectionChange)="setMeter($event.value)">
            @for (m of meters; track $index) {
              <mat-option [value]="$index">{{ label(m) }}</mat-option>
            }
          </mat-select>
        </app-field>
        <app-field>
          <span fieldLabel>{{ 'midiClip.bars' | t }}</span>
          <input type="number" min="1" [max]="maxBars" step="1" [value]="bars()" (change)="setBars(+$any($event.target).value)" />
        </app-field>
      </div>
      @if (data.section; as section) {
        <p class="hint">{{ (unit() === 8 ? 'chart.timingHint8' : 'chart.timingHint4') | t }}</p>
        @if (section.variable) {
          <p class="hint">{{ 'chart.timingVariable' | t }}</p>
        }
      } @else {
        <p class="hint">{{ (unit() === 8 ? 'midiClip.hint8' : 'midiClip.hint4') | t }}</p>
        <p class="hint">{{ 'midiClip.length' | t: { length: length() } }}</p>
      }
    </mat-dialog-content>
    <mat-dialog-actions>
      <button mat-button mat-dialog-close>{{ 'common.cancel' | t }}</button>
      <button mat-flat-button (click)="apply()">{{ 'midiClip.apply' | t }}</button>
    </mat-dialog-actions>
  `,
  styles: `
    .content {
      width: min(460px, 90vw);
    }
    .fields {
      display: flex;
      gap: 12px;
      app-field {
        flex: 1 1 0;
        min-width: 0;
      }
    }
    .hint {
      color: var(--mat-sys-on-surface-variant);
      font: var(--mat-sys-body-small);
      margin: 8px 0 0;
    }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class MidiClipDialogComponent {
  protected readonly data = inject<MidiClipDialogData>(MAT_DIALOG_DATA);
  private readonly dialog = inject(MatDialogRef<MidiClipDialogComponent, MidiClipTiming>);

  protected readonly minBpm = MIN_MIDI_BPM;
  protected readonly maxBpm = MAX_MIDI_BPM;
  protected readonly maxBars = MAX_MIDI_BARS;
  protected readonly meters = MIDI_METERS;
  protected readonly label = meterLabel;

  protected readonly bpm = signal(this.data.bpm);
  protected readonly beatsPerBar = signal(this.data.beatsPerBar);
  protected readonly unit = signal(this.data.beatUnit);
  protected readonly bars = signal(this.data.bars);
  protected readonly meterIndex = computed(() => MIDI_METERS.findIndex((m) => m.beatsPerBar === this.beatsPerBar() && m.beatUnit === this.unit()));
  protected readonly length = computed(() => formatDuration((this.bars() * this.beatsPerBar() * 60) / this.bpm()));

  protected setBpm(bpm: number): void {
    if (Number.isFinite(bpm) && bpm > 0) this.bpm.set(Math.round(clamp(bpm, MIN_MIDI_BPM, MAX_MIDI_BPM) * 100) / 100);
  }

  protected setMeter(index: number): void {
    const meter = MIDI_METERS[index];
    if (!meter) return;
    this.beatsPerBar.set(meter.beatsPerBar);
    this.unit.set(meter.beatUnit);
  }

  protected setBars(bars: number): void {
    if (Number.isFinite(bars)) this.bars.set(Math.round(clamp(bars, 1, MAX_MIDI_BARS)));
  }

  protected apply(): void {
    this.dialog.close({ bpm: this.bpm(), beatsPerBar: this.beatsPerBar(), beatUnit: this.unit(), bars: this.bars() });
  }
}
