import { Injectable, computed, inject, signal } from '@angular/core';
import { AudioLibraryService } from '../audio/audio-library.service';
import type { TrackOptions } from '../audio/rhythm';
import { chartLength } from '../montage/chart';
import { groupOf } from '../montage/groups';
import { Clip, TrackClip, clipRate, isAudioClip, isChartClip, isChartTrack, isHeard, isMidiClip, midiClipLength } from '../montage/montage.model';
import { MontageService } from '../montage/montage.service';

const MIN_PX_PER_SEC = 0.05;
const MAX_PX_PER_SEC = 50000;

/**
 * Marking of the 1s of a clip: the user puts a few downbeats on the waveform (where the piece
 * starts, in a free intro, where the tempo changes), the bar tracking follows the rest and finds
 * each one on the audio near where it was put. Times in source seconds.
 */
export interface BarMarking {
  clipId: string;
  sourceId: string;
  /** Downbeats put by hand, in time order. */
  marks: number[];
  /** Mark last put or moved: Delete removes it. */
  selected: number | null;
  /** Choices of the tracking (meter, tempo to stay near). */
  options: TrackOptions;
  /** Span shown from the list of doubts, highlighted on the waveform. */
  focus: { from: number; to: number } | null;
}

/** Zoom and horizontal scroll of the timeline, shared by the ruler and all the tracks. */
/** Tabs of the side panel of a track. */
export type TrackPanelTab = 'info' | 'fx';

@Injectable({ providedIn: 'root' })
export class TimelineService {
  private readonly montages = inject(MontageService);
  private readonly library = inject(AudioLibraryService);

  /** Zoom: pixels per second. */
  readonly pxPerSec = signal(100);
  /** Time (seconds) at the left edge of the lanes. */
  readonly scroll = signal(0);
  /** Width (px) of the lanes viewport. */
  readonly viewWidth = signal(0);
  /** Selected clips, in the order they were picked. */
  readonly selectedClipIds = signal<readonly string[]>([]);
  /**
   * The selected clip when it is the only one, or the one picked of a group selected alone: the clip bar and the
   * dialogs are of that clip (speed, tempo and notes are of each clip of a group).
   */
  readonly selectedClipId = computed(() => {
    const ids = this.selectedClipIds();
    if (ids.length === 1) return ids[0];
    if (!ids.length) return null;
    const clips = new Map(this.montages.montage().tracks.flatMap((t) => t.clips.map((c) => [c.id, c] as const)));
    const group = clips.get(ids[0]) && groupOf(clips.get(ids[0])!);
    return group && ids.every((id) => clips.get(id) && groupOf(clips.get(id)!) === group) ? ids[0] : null;
  });
  /** Group of the clip under the pointer: its clips are outlined on every track. */
  readonly hoveredGroup = signal<string | null>(null);
  /** Selected clips as a set, for lookups. */
  readonly selectedClips = computed(() => new Set(this.selectedClipIds()));
  /** Track shown in the side panel, null when the panel is closed. */
  readonly selectedTrackId = signal<string | null>(null);
  /** Tab of the side panel: the settings of the track or its effects. */
  readonly panelTab = signal<TrackPanelTab>('fx');
  /** Bar marking in progress, to set the tempo of the clip's source by hand. */
  readonly beatMarking = signal<BarMarking | null>(null);
  /** Shows the beat grid of the clips with a known tempo. */
  readonly beatGrid = signal(false);
  /** When on, pointer gestures on the lanes edit the volume envelopes. */
  readonly envelopeMode = signal(false);
  /** MIDI clip open in the note editor (panel under the tracks), null when closed. */
  readonly midiEditorClipId = signal<string | null>(null);
  /** Section of the structure open in the chord editor (panel under the tracks, in place of the note editor), null when closed. */
  readonly chartEditorClipId = signal<string | null>(null);
  /** Selected time range (seconds), across all the tracks. */
  readonly range = signal<{ start: number; end: number } | null>(null);
  /** Span of the selected clips, from the first start to the last end; null with none selected. */
  readonly selectionSpan = computed<{ start: number; end: number } | null>(() => {
    const ids = this.selectedClips();
    if (!ids.size) return null;
    const clips = this.montages.montage().tracks.flatMap((t) => t.clips.filter((c) => ids.has(c.id)));
    if (!clips.length) return null;
    return { start: Math.min(...clips.map((c) => c.start)), end: Math.max(...clips.map((c) => c.start + this.clipLength(c))) };
  });
  /** Span of the MIDI clip open in the note editor; null when the editor is closed. */
  readonly editorSpan = computed<{ start: number; end: number } | null>(() => {
    const id = this.midiEditorClipId();
    const clip = id ? this.montages.montage().tracks.flatMap((t) => t.clips).find((c) => c.id === id) : undefined;
    return clip ? { start: clip.start, end: clip.start + this.clipLength(clip) } : null;
  });
  /**
   * What the loop repeats: the selected range, else the clip open in the note editor, else the selected clips (no
   * range to drag just to repeat a clip).
   */
  readonly loopSpan = computed(() => this.range() ?? this.editorSpan() ?? this.selectionSpan());

  /** End of the last clip that plays (seconds): where the playback and the export end. The structure track does not count. */
  readonly duration = computed(() => this.endOf(false));
  /** End of the last clip, sections of the structure included (seconds): what the view shows. */
  readonly contentEnd = computed(() => this.endOf(true));

  private endOf(structure: boolean): number {
    let end = 0;
    for (const track of this.montages.montage().tracks) {
      if (!structure && isChartTrack(track)) continue;
      for (const clip of track.clips) end = Math.max(end, clip.start + this.clipLength(clip));
    }
    return end;
  }

  /**
   * Extent kept during a drag (see `holdExtent`): trimming or moving the last clip shortens the
   * montage at every move, and the view would scroll under the pointer.
   */
  private readonly heldExtent = signal(0);

  /** Clip being recorded (it is not in the montage until the take is saved), null when not recording. */
  readonly recordingClip = signal<{ trackId: string; start: number; end: number } | null>(null);

  /** Playhead position (kept by PlaybackService): it may be past the end of the montage. */
  readonly playhead = signal(0);

  /**
   * Visible length when scrolled to the end: the montage (or the playhead, or the clip being recorded, when
   * further) plus some room after it.
   */
  readonly extent = computed(() =>
    Math.max(
      Math.max(this.contentEnd(), this.playhead(), this.recordingClip()?.end ?? 0) * 1.05,
      this.viewWidth() / this.pxPerSec(),
      this.heldExtent(),
    ),
  );

  /** Keeps the current extent until `releaseExtent` (a pointer gesture is in progress). */
  holdExtent(): void {
    this.heldExtent.set(this.extent());
  }

  releaseExtent(): void {
    this.heldExtent.set(0);
  }

  /** Length of the source of a clip (seconds), 0 while not decoded. */
  sourceLength(clip: Pick<Clip, 'sourceId'>): number {
    return this.library.ready(clip.sourceId)?.buffer.duration ?? 0;
  }

  /**
   * Length of a clip on the timeline: its source portion divided by its speed, or the rest of the source when 0;
   * for a MIDI clip or a section of the structure, its bars at its tempo.
   */
  clipLength(clip: TrackClip): number {
    if (isMidiClip(clip)) return midiClipLength(clip);
    if (isChartClip(clip)) return chartLength(clip);
    if (clip.duration > 0) return clip.duration / clipRate(clip);
    const source = this.library.ready(clip.sourceId);
    return source ? Math.max(0, source.buffer.duration - clip.offset) / clipRate(clip) : 0;
  }

  /** Selects only `id` (none with null), with the other clips of its group after it. */
  selectClip(id: string | null): void {
    this.selectedClipIds.set(id ? [id, ...this.groupMates(id)] : []);
  }

  /** Adds `id` to the selection or takes it away, with the other clips of its group. */
  toggleClip(id: string): void {
    const clips = [id, ...this.groupMates(id)];
    this.selectedClipIds.update((ids) => (ids.includes(id) ? ids.filter((i) => !clips.includes(i)) : [...ids.filter((i) => !clips.includes(i)), ...clips]));
  }

  /** The other clips of the group of `id` that play (the silent takes are chosen apart, under their track). */
  private groupMates(id: string): string[] {
    const clips = this.montages.montage().tracks.flatMap((t) => t.clips);
    const clip = clips.find((c) => c.id === id);
    const group = clip && groupOf(clip);
    if (!group) return [];
    return clips.filter((c) => c.id !== id && groupOf(c) === group && (!isAudioClip(c) || isHeard(c))).map((c) => c.id);
  }

  timeToX(time: number): number {
    return (time - this.scroll()) * this.pxPerSec();
  }

  xToTime(x: number): number {
    return this.scroll() + x / this.pxPerSec();
  }

  setScroll(time: number): void {
    const max = Math.max(0, this.extent() - this.viewWidth() / this.pxPerSec());
    this.scroll.set(Math.min(max, Math.max(0, time)));
  }

  /** Scrolls so that `time` is in the middle of the view (as close as the ends allow). */
  centerOn(time: number): void {
    this.setScroll(time - this.viewWidth() / 2 / this.pxPerSec());
  }

  /** Multiplies the zoom keeping the time under `anchorX` (default: center) still. */
  zoomBy(factor: number, anchorX = this.viewWidth() / 2): void {
    const anchor = this.xToTime(anchorX);
    const px = Math.min(MAX_PX_PER_SEC, Math.max(MIN_PX_PER_SEC, this.pxPerSec() * factor));
    this.pxPerSec.set(px);
    this.setScroll(anchor - anchorX / px);
  }

  /** Zooms and scrolls so that a timeline span fills most of the view. */
  showSpan(start: number, end: number): void {
    const width = this.viewWidth();
    if (end <= start || width <= 0) return;
    const span = end - start;
    this.pxPerSec.set(Math.min(MAX_PX_PER_SEC, Math.max(MIN_PX_PER_SEC, width / (span * 1.6))));
    this.centerOn(start + span / 2);
  }

  /** Fits the selected range in the viewport (with a little room around it), or the whole montage when none. */
  fit(): void {
    const width = this.viewWidth();
    const range = this.range();
    if (range && range.end > range.start && width > 0) {
      const span = range.end - range.start;
      this.pxPerSec.set(Math.min(MAX_PX_PER_SEC, Math.max(MIN_PX_PER_SEC, width / (span * 1.04))));
      this.setScroll(range.start + span / 2 - width / 2 / this.pxPerSec());
      return;
    }
    const duration = this.contentEnd();
    if (duration <= 0 || width <= 0) return;
    this.pxPerSec.set(Math.min(MAX_PX_PER_SEC, Math.max(MIN_PX_PER_SEC, width / (duration * 1.02))));
    this.scroll.set(0);
  }
}
