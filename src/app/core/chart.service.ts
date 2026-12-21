import { Injectable, computed, effect, inject, untracked } from '@angular/core';
import { TempoService } from './audio/tempo.service';
import { EditService } from './edit.service';
import { I18nService } from './i18n/i18n.service';
import {
  ChartGrid,
  addChartClips,
  chartClips,
  chartTempo,
  chartTrack,
  editChart,
  gridAfter,
  gridFromClip,
  newChartClip,
  withChartGrid,
} from './montage/chart';
import { ChartClip, TrackClip, isAudioClip, isChartClip } from './montage/montage.model';
import { MontageService } from './montage/montage.service';
import { barAt } from './audio/tempo-map';
import { gridClips } from './timeline/beat-snap';
import { TimelineService } from './timeline/timeline.service';

/** Bars of a new section. */
const NEW_BARS = 8;

/** The structure track: its sections made on the grid of the clips, for the interface and the AI. */
@Injectable({ providedIn: 'root' })
export class ChartService {
  private readonly montages = inject(MontageService);
  private readonly timeline = inject(TimelineService);
  private readonly tempos = inject(TempoService);
  private readonly edits = inject(EditService);
  private readonly i18n = inject(I18nService);

  readonly exists = computed(() => !!chartTrack(this.montages.montage()));

  constructor() {
    // one panel under the tracks: the notes or the chords
    effect(() => {
      if (this.timeline.midiEditorClipId()) untracked(() => this.timeline.chartEditorClipId.set(null));
    });
    effect(() => {
      if (this.timeline.chartEditorClipId()) untracked(() => this.timeline.midiEditorClipId.set(null));
    });
  }

  /** The grid of a clip, from its bar line nearest to `near` (default: its first one); null when its tempo is not known. */
  gridOf(clipId: string, near?: number): ChartGrid | null {
    const clip = this.montages.montage().tracks.flatMap((t) => t.clips).find((c) => c.id === clipId);
    if (!clip) return null;
    return gridFromClip(clip, isAudioClip(clip) ? this.tempos.sourceTempo(clip.sourceId) : null, this.timeline.clipLength(clip), near);
  }

  /**
   * The grid for the first section: of the first selected clip with a known tempo, else of the earliest one in the
   * montage (else 120 BPM, 4/4 from the start).
   */
  referenceGrid(near?: number): ChartGrid {
    const known = new Set(this.edits.tempoClips().map((c) => c.id));
    const clips = this.montages
      .montage()
      .tracks.flatMap((t) => t.clips)
      .filter((c) => known.has(c.id));
    const selected = this.timeline.selectedClips();
    const clip = clips.find((c) => selected.has(c.id)) ?? clips.reduce<(typeof clips)[number] | undefined>((a, c) => (!a || c.start < a.start ? c : a), undefined);
    return (clip && this.gridOf(clip.id, near)) ?? { start: 0, bpm: 120, beatsPerBar: 4 };
  }

  /** The grid for a section at a timeline time, or after the last one of `clips` (in time order): on from the section before it. */
  nextGrid(time?: number, clips: readonly ChartClip[] = chartClips(this.montages.montage())): ChartGrid {
    const before = time === undefined ? clips.at(-1) : clips.filter((c) => c.start <= time).at(-1);
    if (before) return gridAfter(before, time);
    return (clips[0] && gridFromClip(clips[0], null, 0, time)) ?? this.referenceGrid(time);
  }

  /**
   * Start for a section dragged to `start`: the nearest bar line of the clip there, else of the closest one (its bars
   * go on past its ends: the structure may be longer than the music). Clips in `moving` and muted audio do not count.
   */
  snapStart(start: number, moving: ReadonlySet<string>): number {
    const known = new Set(this.edits.tempoClips().map((c) => c.id));
    const clips = gridClips(this.montages.montage())
      .filter((c) => !moving.has(c.id) && (known.has(c.id) || isChartClip(c)))
      // the music first: at the same distance the sections are copies of it
      .sort((a, b) => Number(isChartClip(a)) - Number(isChartClip(b)));
    const distance = (clip: TrackClip) => Math.max(0, clip.start - start, start - clip.start - this.timeline.clipLength(clip));
    const nearest = clips.reduce<TrackClip | undefined>((a, c) => (!a || distance(c) < distance(a) ? c : a), undefined);
    const grid = nearest && this.gridOf(nearest.id, start);
    if (!grid) return start;
    // the timeline may start inside a bar of the grid: then its first bar line is not 0, and 0 is a place too
    // (else a section could never go to the start)
    const bar = grid.barStarts?.[1] ?? (grid.beatsPerBar * 60) / grid.bpm;
    if (grid.start > 1e-6 && grid.start < bar - 1e-6 && start < grid.start / 2) return 0;
    return grid.start;
  }

  /** Name offered for a new section: the first letter not used yet. */
  private nextName(): string {
    const used = new Set(chartClips(this.montages.montage()).map((c) => c.name.trim().toUpperCase()));
    return [...'ABCDEFGHIJKLMNOPQRSTUVWXYZ'].find((l) => !used.has(l)) ?? '';
  }

  /**
   * Adds an empty section, open in the chord editor: where the structure was double clicked, or after the last one;
   * shorter when the next section leaves less room. The first one makes the track.
   */
  addSection(time?: number): void {
    if (this.montages.locked()) return;
    let clip = newChartClip(this.nextGrid(time), NEW_BARS, this.nextName());
    const next = chartClips(this.montages.montage()).find((c) => c.start > clip.start + 1e-6);
    if (next) {
      const room = Math.floor(barAt(chartTempo(clip), next.start - clip.start) + 1e-3);
      if (room < 1) return;
      clip = { ...clip, bars: Math.min(clip.bars, room) };
    }
    this.add([clip]);
    this.open(clip.id);
  }

  /** Adds sections to the structure track (one undo step). */
  add(clips: readonly ChartClip[]): void {
    this.montages.update((m) => addChartClips(m, clips, this.i18n.t('chart.track')));
  }

  open(clipId: string): void {
    this.timeline.selectClip(clipId);
    this.timeline.chartEditorClipId.set(clipId);
  }

  /** Puts a section on the bars of a clip, from the bar line nearest to its start. */
  takeGrid(sectionId: string, clipId: string): void {
    const section = chartClips(this.montages.montage()).find((c) => c.id === sectionId);
    const grid = section && this.gridOf(clipId, section.start);
    if (grid) this.montages.update((m) => editChart(m, sectionId, (c) => withChartGrid(c, grid)));
  }
}
