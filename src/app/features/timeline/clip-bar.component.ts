import { ChangeDetectionStrategy, Component, computed, inject } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import { MatTooltipModule } from '@angular/material/tooltip';
import { ProcessedAudioService } from '../../core/audio/processed-audio.service';
import { TempoService } from '../../core/audio/tempo.service';
import { EditService } from '../../core/edit.service';
import { formatDuration } from '../../core/format';
import { TranslatePipe } from '../../core/i18n/translate.pipe';
import { clipRate, isAudioClip, isChartClip, isMidiClip, meterLabel } from '../../core/montage/montage.model';
import { MontageService } from '../../core/montage/montage.service';
import { TimelineService } from '../../core/timeline/timeline.service';

/** Properties of the selected clip: speed and pitch. */
@Component({
  selector: 'app-clip-bar',
  imports: [MatButtonModule, MatIconModule, MatTooltipModule, TranslatePipe],
  template: `
    @if (marking(); as m) {
      <mat-icon class="marking-icon">ads_click</mat-icon>
      <span class="marking">{{ 'tempo.markCount' | t: { n: m.marks.length } }}</span>
      <span class="spacer"></span>
      <button mat-button [disabled]="!m.marks.length" (click)="edits.clearMarks()">{{ 'tempo.markUndo' | t }}</button>
      <button mat-button (click)="edits.cancelBeatMarking()">{{ 'tempo.markClose' | t }}</button>
      <button mat-flat-button [disabled]="!!edits.trackingSource()" (click)="edits.detectBars()">
        <mat-icon>timeline</mat-icon>
        {{ 'tempo.markDetect' | t }}
      </button>
    } @else if (midiSelection(); as midi) {
      <span class="name">{{ midi.track.name }}</span>
      <span class="length">{{ length() }}</span>
      <button mat-stroked-button [disabled]="edits.locked() || midi.clip.locked" (click)="edits.editMidiClip(midi.clip.id)" [matTooltip]="'midiClip.edit' | t">
        <mat-icon>music_note</mat-icon>
        {{ 'midi.clipLabel' | t: midi.label }}
      </button>
    } @else if (section(); as section) {
      <span class="name">{{ section.clip.name || ('chart.unnamed' | t) }}</span>
      <span class="length">{{ length() }}</span>
      <button mat-stroked-button (click)="timeline.chartEditorClipId.set(section.clip.id)">
        <mat-icon>edit_note</mat-icon>
        {{ 'chart.open' | t }}
      </button>
      <button mat-stroked-button [disabled]="edits.locked() || section.clip.locked" (click)="edits.editMidiClip(section.clip.id)" [matTooltip]="'midiClip.edit' | t">
        <mat-icon>music_note</mat-icon>
        {{ (section.clip.barStarts ? 'chart.labelVariable' : 'midi.clipLabel') | t: section.label }}
      </button>
    } @else if (selection(); as sel) {
      <span class="name">{{ sel.track.name }}</span>
      <span class="length">{{ length() }}</span>
      <button mat-stroked-button [disabled]="edits.locked()" (click)="edits.editTempo(sel.clip.id)" [matTooltip]="'tempo.clipHint' | t">
        <mat-icon>music_note</mat-icon>
        {{ bpm() ? bpm() + ' BPM' : ('tempo.title' | t) }}
      </button>

      <button mat-stroked-button [disabled]="edits.locked()" (click)="edits.editTiming(sel.clip.id)">
        <mat-icon>speed</mat-icon>
        {{ 'timing.title' | t }}
      </button>
      <span class="value" [class.changed]="sel.rate !== 1 || sel.pitch !== 0">
        {{ speedLabel(sel.rate) }} · {{ pitchLabel(sel.pitch) }}
      </span>

      @if (rendering(); as progress) {
        <span class="rendering">{{ 'clip.rendering' | t: { p: progress } }}</span>
      }
    } @else if (count() > 1) {
      <span class="name">{{ 'clip.many' | t: { n: count() } }}</span>
      <span class="placeholder">{{ 'clip.manyHint' | t }}</span>
    } @else {
      <span class="placeholder">{{ 'clip.none' | t }}</span>
    }
  `,
  styles: `
    :host {
      display: flex;
      align-items: center;
      gap: 8px;
      padding: 0 12px;
      min-height: 44px;
      background: var(--mat-sys-surface-container-low);
      border-top: 1px solid var(--mat-sys-outline-variant);
      flex: 0 0 44px;
      height: 44px;
      box-sizing: border-box;
      font: var(--mat-sys-body-medium);
    }
    .name {
      font: var(--mat-sys-title-small);
    }
    .length,
    .value {
      color: var(--mat-sys-on-surface-variant);
      font-variant-numeric: tabular-nums;
    }
    .length {
      margin-right: 8px;
    }
    .value {
      min-width: 56px;
    }
    .label {
      margin-left: 8px;
    }
    .changed {
      color: var(--mat-sys-primary);
    }
    .marking,
    .marking-icon {
      color: var(--mat-sys-tertiary);
    }
    .spacer {
      flex: 1 1 auto;
    }
    .placeholder {
      color: var(--mat-sys-on-surface-variant);
      font: var(--mat-sys-body-small);
    }
    .rendering {
      color: var(--mat-sys-tertiary);
    }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class ClipBarComponent {
  protected readonly edits = inject(EditService);
  private readonly montages = inject(MontageService);
  protected readonly timeline = inject(TimelineService);
  private readonly processed = inject(ProcessedAudioService);
  private readonly tempos = inject(TempoService);

  protected readonly selection = computed(() => {
    const id = this.timeline.selectedClipId();
    for (const track of this.montages.montage().tracks) {
      const clip = track.clips.find((c) => c.id === id);
      if (clip && isAudioClip(clip)) return { track, clip, rate: clipRate(clip), pitch: clip.pitch ?? 0 };
    }
    return null;
  });

  /** The selected clip when it is a MIDI clip: its tempo, meter and bars. */
  protected readonly midiSelection = computed(() => {
    const id = this.timeline.selectedClipId();
    for (const track of this.montages.montage().tracks) {
      const clip = track.clips.find((c) => c.id === id);
      if (clip && isMidiClip(clip)) {
        return { track, clip, label: { bpm: Math.round(clip.bpm * 10) / 10, meter: meterLabel(clip), bars: clip.bars } };
      }
    }
    return null;
  });

  /** The selected clip when it is a section of the structure. */
  protected readonly section = computed(() => {
    const id = this.timeline.selectedClipId();
    const clip = this.montages
      .montage()
      .tracks.flatMap((t) => t.clips)
      .filter(isChartClip)
      .find((c) => c.id === id);
    return clip ? { clip, label: { bpm: Math.round(clip.bpm * 10) / 10, meter: meterLabel(clip), bars: clip.bars } } : null;
  });

  protected readonly count = computed(() => this.timeline.selectedClipIds().length);

  protected readonly length = computed(() => {
    const clip = this.selection()?.clip ?? this.midiSelection()?.clip ?? this.section()?.clip;
    return clip ? formatDuration(this.timeline.clipLength(clip)) : '';
  });

  protected readonly marking = this.timeline.beatMarking;

  /** Tempo heard in the selected clip (source tempo × speed). */
  protected readonly bpm = computed(() => {
    const sel = this.selection();
    const bpm = sel ? this.tempos.clipBpm(sel.clip) : null;
    return bpm ? bpm.toFixed(1) : null;
  });

  /** Render progress (%) of the selected clip, null when not rendering. */
  protected readonly rendering = computed(() => {
    const sel = this.selection();
    const state = sel ? this.processed.state(sel.clip) : undefined;
    return state?.status === 'rendering' ? Math.round(state.progress * 100) : null;
  });

  protected readonly speedLabel = (rate: number) => `${rate.toFixed(2)}×`;
  protected readonly pitchLabel = (pitch: number) => `${pitch > 0 ? '+' : ''}${pitch} st`;

}
