import { ChangeDetectionStrategy, Component, computed, inject, input, output } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatCheckboxModule } from '@angular/material/checkbox';
import { MatSelectModule } from '@angular/material/select';
import { EditService } from '../../core/edit.service';
import { I18nService } from '../../core/i18n/i18n.service';
import { TranslationKey } from '../../core/i18n/it';
import { TranslatePipe } from '../../core/i18n/translate.pipe';
import { rowName } from '../../core/instruments/drum-grid';
import { DrumKit, kitNotes, kitVoice, noteName, parseNoteName } from '../../core/instruments/kit';
import { changeNotes, clipBeats, noteKey, reachesEnd, withMidiClip } from '../../core/montage/midi';
import { MidiClip, MidiNote, meterLabel } from '../../core/montage/montage.model';
import { MontageService } from '../../core/montage/montage.service';
import { FieldComponent } from '../../shared/controls/field.component';

/** Shortest length (beats) written from the panel. */
const MIN_LEN = 1 / 64;

/** The one value all the notes share, else null (shown as an empty field: the values differ). */
function shared<T>(values: readonly T[]): T | null {
  return values.length && values.every((v) => v === values[0]) ? values[0] : null;
}

const round = (value: number, digits = 3) => Math.round(value * 10 ** digits) / 10 ** digits;

/**
 * Side of the note editor, as the effects of a track: the fields of the selected notes (one note: all its values;
 * more: the ones they share, a value written goes to all), without a selection the data of the clip. Every change is
 * one undo step.
 */
@Component({
  selector: 'app-note-properties',
  imports: [FieldComponent, MatButtonModule, MatCheckboxModule, MatSelectModule, TranslatePipe],
  template: `
    @if (notes().length) {
      <div class="title">{{ title() }}</div>
      <div class="fields">
        <app-field>
          <span fieldLabel>{{ 'noteProps.bar' | t }}</span>
          <input type="number" min="1" [max]="clip().bars" step="1" [disabled]="disabled()" [value]="bar() ?? ''" [placeholder]="mixed" (change)="setBar($event)" />
        </app-field>
        <app-field>
          <span fieldLabel>{{ 'noteProps.beat' | t }}</span>
          <input type="number" min="1" [max]="clip().beatsPerBar + 0.999" step="any" [disabled]="disabled()" [value]="beat() ?? ''" [placeholder]="mixed" (change)="setBeat($event)" />
        </app-field>
        @if (kit().pitched) {
          <app-field>
            <span fieldLabel>{{ 'noteProps.pitch' | t }}</span>
            <input type="text" [disabled]="disabled()" [value]="pitchName() ?? ''" [placeholder]="mixed" (change)="setPitch($event)" />
          </app-field>
        } @else {
          <app-field>
            <span fieldLabel>{{ 'noteProps.piece' | t }}</span>
            <mat-select [disabled]="disabled()" [value]="pitch()" [placeholder]="mixed" (selectionChange)="setNote($event.value)">
              @for (p of pieces(); track p.note) {
                <mat-option [value]="p.note">{{ p.label }}</mat-option>
              }
            </mat-select>
          </app-field>
        }
        <app-field>
          <span fieldLabel>{{ 'noteProps.velocity' | t }}</span>
          <input type="number" min="1" max="127" step="1" [disabled]="disabled()" [value]="vel() ?? ''" [placeholder]="mixed" (change)="setVel($event)" />
        </app-field>
        @if (kit().pitched) {
          <app-field>
            <span fieldLabel>{{ 'noteProps.length' | t }}</span>
            <input type="number" [min]="minLen" step="any" [disabled]="disabled()" [value]="len() ?? ''" [placeholder]="mixed" (change)="setLen($event)" />
            <span fieldSuffix>{{ 'noteProps.beats' | t }}</span>
          </app-field>
        }
      </div>
      @if (canTie()) {
        <mat-checkbox [disabled]="disabled()" [checked]="tie() === true" [indeterminate]="tie() === null" (change)="setTie($event.checked)">{{ 'noteProps.tie' | t }}</mat-checkbox>
      }
      @if (layer(); as l) {
        <div class="hint" [class.top]="l.index === l.count && l.count > 1">{{ 'noteProps.layer' | t: l }}</div>
      }
    } @else {
      <div class="title">{{ 'noteProps.clip' | t }}</div>
      <div class="line">{{ 'midi.clipLabel' | t: { bpm: bpm(), meter: meter(), bars: clip().bars } }}</div>
      <button mat-button class="timing" [disabled]="disabled() || !!clip().locked" (click)="edits.editMidiClip(clip().id)">{{ 'midiClip.edit' | t }}</button>
      <div class="fields">
        <app-field>
          <span fieldLabel>{{ 'noteProps.swing' | t }}</span>
          <input type="number" min="0" max="100" step="1" [disabled]="disabled()" [value]="percent(clip().swing)" (change)="setClipAmount('swing', $event)" />
          <span fieldSuffix>%</span>
        </app-field>
        <app-field>
          <span fieldLabel>{{ 'noteProps.humanize' | t }}</span>
          <input type="number" min="0" max="100" step="1" [disabled]="disabled()" [value]="percent(clip().humanize)" (change)="setClipAmount('humanize', $event)" />
          <span fieldSuffix>%</span>
        </app-field>
      </div>
      <div class="hint">{{ 'noteProps.count' | t: { n: clip().notes.length } }}</div>
      <div class="hint">{{ 'noteProps.select' | t }}</div>
    }
  `,
  styles: `
    :host {
      display: flex;
      flex-direction: column;
      gap: 8px;
      flex: none;
      width: 232px;
      box-sizing: border-box;
      padding: 8px 12px;
      overflow: auto;
      border-left: 1px solid var(--mat-sys-outline-variant);
      background: var(--mat-sys-surface-container-low);
    }
    .title {
      font: var(--mat-sys-title-small);
      color: var(--mat-sys-on-surface);
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
    }
    .fields {
      display: grid;
      grid-template-columns: 1fr 1fr;
      gap: 8px;
    }
    .line,
    .hint {
      font: var(--mat-sys-body-small);
      color: var(--mat-sys-on-surface-variant);
    }
    .hint.top {
      color: var(--mat-sys-primary);
    }
    .timing {
      align-self: flex-start;
    }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class NotePropertiesComponent {
  protected readonly edits = inject(EditService);
  private readonly montages = inject(MontageService);
  private readonly i18n = inject(I18nService);

  readonly clip = input.required<MidiClip>();
  readonly kit = input.required<DrumKit>();
  /** Keys (`noteKey`) of the selected notes still in the clip. */
  readonly selected = input.required<ReadonlySet<string>>();
  /** The notes changed have new keys: the selection follows them. */
  readonly selectedChange = output<ReadonlySet<string>>();

  protected readonly minLen = MIN_LEN;
  protected readonly mixed = this.i18n.t('noteProps.mixed');
  protected readonly disabled = computed(() => this.montages.locked());
  protected readonly notes = computed(() => {
    const selected = this.selected();
    return selected.size ? this.clip().notes.filter((n) => selected.has(noteKey(n))) : [];
  });

  private barOf(n: MidiNote): number {
    return Math.floor(n.beat / this.clip().beatsPerBar + 1e-9);
  }

  protected readonly bar = computed(() => {
    const bar = shared(this.notes().map((n) => this.barOf(n)));
    return bar === null ? null : bar + 1;
  });
  protected readonly beat = computed(() => shared(this.notes().map((n) => round(n.beat - this.barOf(n) * this.clip().beatsPerBar + 1))));
  protected readonly pitch = computed(() => shared(this.notes().map((n) => n.note)));
  protected readonly pitchName = computed(() => {
    const note = this.pitch();
    return note === null ? null : noteName(note);
  });
  protected readonly vel = computed(() => shared(this.notes().map((n) => n.vel)));
  protected readonly len = computed(() => shared(this.notes().map((n) => round(n.len ?? 0))) || null);

  /** Only the notes lasting up to the end of the clip can go on in the next one. */
  protected readonly canTie = computed(() => !!this.kit().pitched && this.notes().every((n) => reachesEnd(this.clip(), n)));
  protected readonly tie = computed(() => shared(this.notes().map((n) => !!n.tie)));

  /** One note, or the selected hits on one piece: "Note G#4", "3 notes". */
  protected readonly title = computed(() => {
    const notes = this.notes();
    const pitched = !!this.kit().pitched;
    if (notes.length > 1) return this.i18n.t(pitched ? 'noteProps.notes' : 'noteProps.hits', { n: notes.length });
    return this.i18n.t(pitched ? 'noteProps.note' : 'noteProps.hit', { name: this.label(notes[0].note) });
  });

  /** The pieces of the drum kit, by their names in the interface. */
  protected readonly pieces = computed(() => kitNotes(this.kit()).map((note) => ({ note, label: this.label(note) })));

  /**
   * Sample of the kit the velocity plays (the layer), when the notes share it: past the top of a layer the
   * instrument changes colour (the piano gets bright above 90).
   */
  protected readonly layer = computed(() => {
    const layers = this.notes().map((n) => {
      const piece = kitVoice(this.kit(), n.note)?.piece;
      if (!piece?.layers.length) return null;
      // as velocityLayer: the first layer reaching the velocity, else the loudest
      const found = piece.layers.findIndex((l) => n.vel <= l.hi);
      const index = found < 0 ? piece.layers.length - 1 : found;
      return { index: index + 1, count: piece.layers.length, lo: piece.layers[index].lo, hi: piece.layers[index].hi };
    });
    const first = layers[0];
    return first && layers.every((l) => l && l.index === first.index && l.lo === first.lo && l.hi === first.hi) ? first : null;
  });

  protected readonly bpm = computed(() => String(Math.round(this.clip().bpm * 100) / 100));
  protected readonly meter = computed(() => meterLabel(this.clip()));

  private label(note: number): string {
    const kit = this.kit();
    if (kit.pitched) return noteName(note);
    const name = rowName(kit, note);
    const key = `drum.${name}` as TranslationKey;
    const label = this.i18n.t(key);
    return label === key ? name : label;
  }

  protected percent(amount: number | undefined): number {
    return Math.round((amount ?? 0) * 100);
  }

  /** A number written in a field, else null: the field goes back to the value there is. */
  private number(event: Event, restore: string | number | null): number | null {
    const el = event.target as HTMLInputElement;
    const value = el.value.trim() === '' ? NaN : Number(el.value.replace(',', '.'));
    if (Number.isFinite(value)) return value;
    el.value = restore === null ? '' : String(restore);
    return null;
  }

  /** The selected notes changed, one undo step; the selection follows them. */
  private change(change: (n: MidiNote) => MidiNote): void {
    if (this.disabled()) return;
    const result = changeNotes(this.clip(), this.selected(), change);
    this.montages.update((m) => withMidiClip(m, result.clip));
    this.selectedChange.emit(result.keys);
  }

  protected setBar(event: Event): void {
    const value = this.number(event, this.bar());
    if (value === null) return;
    const bar = Math.round(Math.min(this.clip().bars, Math.max(1, value))) - 1;
    const perBar = this.clip().beatsPerBar;
    this.change((n) => ({ ...n, beat: bar * perBar + (n.beat - this.barOf(n) * perBar) }));
  }

  protected setBeat(event: Event): void {
    const value = this.number(event, this.beat());
    if (value === null) return;
    const perBar = this.clip().beatsPerBar;
    const inBar = Math.min(perBar - 1e-3, Math.max(0, value - 1));
    this.change((n) => ({ ...n, beat: this.barOf(n) * perBar + inBar }));
  }

  protected setPitch(event: Event): void {
    const el = event.target as HTMLInputElement;
    const text = el.value.trim();
    const note = parseNoteName(text) ?? (/^\d{1,3}$/.test(text) ? Number(text) : undefined);
    const range = this.kit().range ?? { lo: 0, hi: 127 };
    if (note === undefined || note < range.lo || note > range.hi) {
      el.value = this.pitchName() ?? '';
      return;
    }
    this.setNote(note);
  }

  protected setNote(note: number): void {
    this.change((n) => ({ ...n, note }));
  }

  protected setVel(event: Event): void {
    const value = this.number(event, this.vel());
    if (value !== null) this.change((n) => ({ ...n, vel: value }));
  }

  protected setLen(event: Event): void {
    const value = this.number(event, this.len());
    if (value === null) return;
    const len = Math.max(MIN_LEN, value);
    this.change((n) => ({ ...n, len: Math.min(len, clipBeats(this.clip()) - n.beat) }));
  }

  protected setTie(tie: boolean): void {
    this.change((n) => ({ ...n, tie }));
  }

  protected setClipAmount(key: 'swing' | 'humanize', event: Event): void {
    const value = this.number(event, this.percent(this.clip()[key]));
    if (value === null || this.disabled()) return;
    const amount = Math.min(1, Math.max(0, value / 100));
    const { [key]: _, ...rest } = this.clip();
    this.montages.update((m) => withMidiClip(m, amount > 0 ? { ...rest, [key]: amount } : rest));
  }
}
