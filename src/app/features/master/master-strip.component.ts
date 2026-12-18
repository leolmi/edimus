import { ChangeDetectionStrategy, Component, computed, inject } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatTooltipModule } from '@angular/material/tooltip';
import { EditService } from '../../core/edit.service';
import { TranslatePipe } from '../../core/i18n/translate.pipe';
import { MASTER_ID, MAX_MASTER_DB, MIN_MASTER_DB, masterVolumeDb } from '../../core/montage/montage.model';
import { MontageService } from '../../core/montage/montage.service';
import { TimelineService } from '../../core/timeline/timeline.service';
import { FaderComponent } from '../../shared/controls/fader.component';
import { EffectChainComponent } from '../effects/effect-chain.component';
import { TrackMeterComponent } from '../timeline/track-meter.component';

/**
 * Master channel, a narrow strip on the left of the tracks: the level of the mix, its volume and its effects (FX
 * opens them in the side panel, as for a track). What it shows is what the export gets.
 */
@Component({
  selector: 'app-master-strip',
  imports: [MatButtonModule, MatTooltipModule, TranslatePipe, FaderComponent, EffectChainComponent, TrackMeterComponent],
  template: `
    <span class="title">{{ 'master.title' | t }}</span>
    <button
      mat-icon-button
      class="toggle"
      [class.on]="open()"
      [class.has-effects]="active()"
      [disabled]="edits.locked()"
      (click)="edits.toggleEffectsPanel(masterId)"
      [matTooltip]="'master.fx' | t"
    >
      FX
    </button>
    @if (effects().length) {
      <app-effect-chain class="chain" vertical [effects]="effects()" (click)="edits.toggleEffectsPanel(masterId)" />
    }
    <div class="levels">
      <app-track-meter class="meter" />
      <app-fader
        slim
        class="fader"
        [class.locked]="edits.locked()"
        [label]="'master.volume' | t"
        [min]="minDb"
        [max]="maxDb"
        [default]="0"
        [origin]="0"
        originBox
        [format]="dbLabel"
        [round]="halfDb"
        [value]="volumeDb()"
        (valueChange)="edits.previewMasterVolume($event)"
        (committed)="edits.commitMasterVolume($event)"
        [matTooltip]="'master.volume' | t"
        matTooltipShowDelay="600"
      />
    </div>
  `,
  styles: `
    :host {
      display: flex;
      flex-direction: column;
      align-items: center;
      gap: 6px;
      flex: 0 0 56px;
      width: 56px;
      min-height: 0;
      padding: 8px 0 6px;
      box-sizing: border-box;
      background: var(--mat-sys-surface-container-low);
      border-right: 1px solid var(--mat-sys-outline-variant);
    }
    .title {
      font: var(--mat-sys-label-small);
      color: var(--mat-sys-on-surface-variant);
      text-transform: uppercase;
      letter-spacing: 0.05em;
    }
    /* as the FX button of a track header */
    .toggle {
      --mat-icon-button-state-layer-size: 24px;
      --mat-icon-button-container-shape: 0;
      --toggle-color: var(--mat-sys-secondary);
      width: 24px;
      height: 24px;
      padding: 0 0 1px;
      border: 1px solid transparent;
      border-radius: 0;
      background: var(--mat-sys-surface-dim);
      font: var(--mat-sys-label-medium);
      font-weight: 600;
      line-height: 1;
      color: var(--mat-sys-on-surface-variant);
      &:hover:not(:disabled) {
        border-color: var(--mat-sys-outline);
      }
      &.on,
      &.on:hover {
        color: var(--toggle-color);
        border-color: var(--toggle-color);
      }
      &.has-effects:not(.on) {
        color: var(--mat-sys-tertiary);
      }
      &:disabled {
        opacity: 0.38;
      }
    }
    .chain {
      max-height: 30%;
      overflow: hidden;
    }
    .levels {
      display: flex;
      flex: 1 1 auto;
      min-height: 0;
      gap: 2px;
    }
    .meter {
      padding: 4px 0 18px;
    }
    .fader {
      width: 36px;
    }
    .fader.locked {
      pointer-events: none;
      opacity: 0.4;
    }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class MasterStripComponent {
  protected readonly edits = inject(EditService);
  private readonly montages = inject(MontageService);
  private readonly timeline = inject(TimelineService);

  protected readonly masterId = MASTER_ID;
  protected readonly minDb = MIN_MASTER_DB;
  protected readonly maxDb = MAX_MASTER_DB;

  protected readonly effects = computed(() => this.montages.montage().master?.effects ?? []);
  protected readonly active = computed(() => this.effects().some((e) => !e.bypass));
  protected readonly open = computed(() => this.timeline.selectedTrackId() === MASTER_ID && this.timeline.panelTab() === 'fx');
  protected readonly volumeDb = computed(() => masterVolumeDb(this.montages.montage()));

  protected readonly dbLabel = (db: number) => (db > 0 ? '+' : '') + db.toFixed(1);
  protected readonly halfDb = (db: number) => Math.round(db * 2) / 2;
}
