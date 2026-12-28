import { AskService } from '../../core/ask.service';
import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  ElementRef,
  afterNextRender,
  effect,
  inject,
  computed,
  signal,
  untracked,
  viewChild,
} from '@angular/core';
import { CdkDrag, CdkDragDrop, CdkDragHandle, CdkDropList, moveItemInArray } from '@angular/cdk/drag-drop';
import { MatButtonModule } from '@angular/material/button';
import { MatDialog } from '@angular/material/dialog';
import { MatDividerModule } from '@angular/material/divider';
import { MatIconModule } from '@angular/material/icon';
import { MatMenuModule, MatMenuTrigger } from '@angular/material/menu';
import { MatProgressBarModule } from '@angular/material/progress-bar';
import { MatProgressSpinnerModule } from '@angular/material/progress-spinner';
import { MatTooltipModule } from '@angular/material/tooltip';
import { AudioLibraryService, SourceState } from '../../core/audio/audio-library.service';
import { PlaybackService } from '../../core/audio/playback.service';
import { RecordingService } from '../../core/audio/recording.service';
import { OnsetCurve, Tempo, beatsPerBar, snapToOnsets } from '../../core/audio/tempo';
import { barMeter, meanBpm, pinBar } from '../../core/audio/tempo-map';
import { TempoService } from '../../core/audio/tempo.service';
import { DocumentService } from '../../core/document.service';
import { ChartService } from '../../core/chart.service';
import { RouteService } from '../../core/route.service';
import { EditService } from '../../core/edit.service';
import { formatDuration } from '../../core/format';
import { I18nService } from '../../core/i18n/i18n.service';
import { TranslatePipe } from '../../core/i18n/translate.pipe';
import { chartClips } from '../../core/montage/chart';
import { routeText } from '../../core/montage/route';
import { moveClips, trimClip, withSourceTempo } from '../../core/montage/edits';
import { groupTracks, moveTrack, moveTrackGroup, toggleMute, toggleSolo, withMix } from '../../core/montage/track-groups';
import { EnvelopePoint, MAX_GAIN, curveThroughMidpoint, insertPoint, movePoint, setCurve } from '../../core/montage/envelope';
import { KnobComponent } from '../../shared/controls/knob.component';
import { TrackMeterComponent } from './track-meter.component';
import {
  Clip,
  InstrumentType,
  Marker,
  MidiClip,
  Montage,
  Track,
  TrackClip,
  TrackGroup,
  audibleTracks,
  audioClips,
  beatUnit,
  copyName,
  fileName,
  clipKind,
  isAudioClip,
  isChartTrack,
  isMidiClip,
  isMidiTrack,
  isRouteTrack,
  isSoundTrack,
  trackKind,
  midiClipLength,
  toSource,
  trackPan,
  trackVolume,
  canMute,
} from '../../core/montage/montage.model';
import { MontageService } from '../../core/montage/montage.service';
import { barLength, newMidiClip } from '../../core/montage/midi';
import { defaultInstrument } from '../../core/instruments/kit';
import { KitRegistryService } from '../../core/instruments/kit-registry.service';
import { TrackInputService } from '../../core/audio/track-input';
import { MIN_TRACK_HEIGHT, SettingsService } from '../../core/settings.service';
import { snapToBeats } from '../../core/timeline/beat-snap';
import { snapAnchors, snapTime, snapToEdges } from '../../core/timeline/edge-snap';
import { TimelineService } from '../../core/timeline/timeline.service';
import { groupColor, midiColors, sourceColors } from '../../core/source-colors';
import { ThemeColorsService } from '../../core/theme-colors.service';
import { EffectChainComponent } from '../effects/effect-chain.component';
import { RouteDialogService } from '../route/route-dialog.service';
import { RouteLaneComponent, routeLaneHeight } from '../route/route-lane.component';
import { RulerComponent } from './ruler.component';
import { TrackGroupLaneComponent } from './track-group-lane.component';
import { ClipHit, TAKE_ROW, TrackLaneComponent } from './track-lane.component';
import { withGroups } from '../../core/montage/groups';
import { takeRows } from '../../core/montage/takes';

/** A row of the timeline: a track (with its place among the tracks), or the header of a group with its tracks. */
type Row =
  | { id: string; track: Track; index: number; group?: undefined }
  | { id: string; track?: undefined; group: TrackGroup; tracks: Track[]; closed: boolean };

/** Replaces the envelope of a clip (none when empty). */
function withClipEnvelope(montage: Montage, clipId: string, points: EnvelopePoint[]): Montage {
  return {
    ...montage,
    tracks: montage.tracks.map((t) =>
      t.clips.some((c) => c.id === clipId)
        ? { ...t, clips: t.clips.map((c) => (c.id === clipId ? { ...c, envelope: points.length ? points : undefined } : c)) }
        : t,
    ),
  };
}

/** Moves a clip to the given start time on the track at `trackIndex`. */
function moveClip(montage: Montage, clipId: string, trackIndex: number, start: number, newTrack?: Track): Montage {
  const clip = montage.tracks.flatMap((t) => t.clips).find((c) => c.id === clipId);
  if (!clip) return montage;
  // each kind of clip only on its tracks
  const target = montage.tracks[trackIndex];
  if (target && trackKind(target) !== clipKind(clip)) return montage;
  const tracks = montage.tracks.map((track, index) => {
    const clips = track.clips.filter((c) => c.id !== clipId);
    if (index === trackIndex) clips.push({ ...clip, start });
    return clips.length === track.clips.length && index !== trackIndex ? track : { ...track, clips };
  });
  // below the last track (on the empty strips): a new track for the clip
  if (newTrack && trackIndex >= montage.tracks.length) tracks.push({ ...newTrack, clips: [{ ...clip, start }] });
  return { ...montage, tracks };
}

/** Browsers cap the size of an element: the scrollbar content never exceeds this width. */
const MAX_SCROLL_WIDTH = 10_000_000;
const WHEEL_ZOOM_STEP = 1.15;
/** Pointer movement (px) that turns a click on a lane into a range selection. */
const RANGE_THRESHOLD = 3;
/** Distance (px) within which a dragged clip aligns to the start or end of another clip. */
const EDGE_SNAP = 10;
/** Vertical distance (px) within which a dragged envelope point snaps to unity gain (0 dB). */
const UNITY_SNAP = 6;
/** Distance (px) within which a right click on the ruler is on a marker. */
const MARKER_GRAB = 6;
/** Seconds within which a dragged bar line lands on an attack. */
const BAR_ONSET_SNAP = 0.05;
/** Shortest beat a stretched bar map may get (seconds: 400 BPM). */
const MIN_BEAT = 60 / 400;

/** Multitrack view: time ruler, track headers and lanes with the waveforms. */
@Component({
  selector: 'app-timeline',
  imports: [
    CdkDrag,
    CdkDragHandle,
    CdkDropList,
    MatButtonModule,
    MatIconModule,
    MatMenuModule,
    MatDividerModule,
    MatProgressBarModule,
    MatProgressSpinnerModule,
    MatTooltipModule,
    TranslatePipe,
    RulerComponent,
    KnobComponent,
    TrackMeterComponent,
    TrackLaneComponent,
    TrackGroupLaneComponent,
    RouteLaneComponent,
    EffectChainComponent,
  ],
  templateUrl: './timeline.component.html',
  styleUrl: './timeline.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { '[style.--track-height]': "settings.trackHeight() + 'px'" },
})
export class TimelineComponent {
  protected readonly montages = inject(MontageService);
  protected readonly timeline = inject(TimelineService);
  protected readonly playback = inject(PlaybackService);
  protected readonly documents = inject(DocumentService);
  protected readonly edits = inject(EditService);
  protected readonly kitRegistry = inject(KitRegistryService);
  protected readonly charts = inject(ChartService);
  protected readonly routes = inject(RouteService);
  protected readonly routeDialogs = inject(RouteDialogService);
  private readonly library = inject(AudioLibraryService);
  private readonly tempos = inject(TempoService);
  private readonly dialogs = inject(MatDialog);
  private readonly theme = inject(ThemeColorsService);
  protected readonly settings = inject(SettingsService);
  private readonly i18n = inject(I18nService);
  private readonly asks = inject(AskService);
  protected readonly recorder = inject(RecordingService);
  protected readonly inputs = inject(TrackInputService);

  private readonly lanes = viewChild.required<ElementRef<HTMLElement>>('lanes');
  private readonly scroller = viewChild.required<ElementRef<HTMLElement>>('scroller');
  private readonly menuAnchor = viewChild.required<ElementRef<HTMLElement>>('menuAnchor');
  private readonly menuTrigger = viewChild.required<MatMenuTrigger>('menuTrigger');

  /**
   * What the context menu was opened on: the ruler (at a time, maybe on a marker) or the tracks
   * area (maybe on a clip, with its track).
   */
  protected readonly menu = signal<
    | { kind: 'ruler'; time: number; marker: Marker | null }
    /** A silent take, in its row under the track. */
    | { kind: 'take'; clipId: string; n: number }
    /** While marking the 1s: a bar of the grid (number as in the map) and a 1 under the pointer. */
    | { kind: 'bar'; bar: number | null; meter: number | null; mark: number | null }
    | {
        kind: 'tracks';
        /**
         * On a clip: `locked` the clip itself, `stuck` some clip of the selection it is in (they do not move nor go);
         * `take` its number when it is the take that plays of a passage.
         */
        clip: { clipId: string; track: Track; count: number; atPlayhead: boolean; locked: boolean; muted: boolean | null; stuck: boolean; take: number | null } | null;
        /** On a track: where Paste here puts the copied clips. */
        at?: { time: number; trackId: string };
      }
    | null
  >(null);

  protected readonly rulerMenu = computed(() => {
    const menu = this.menu();
    return menu?.kind === 'ruler' ? menu : null;
  });
  protected readonly takeMenu = computed(() => {
    const menu = this.menu();
    return menu?.kind === 'take' ? menu : null;
  });
  protected readonly barMenu = computed(() => {
    const menu = this.menu();
    return menu?.kind === 'bar' ? menu : null;
  });
  /** Meters a bar can be given from its menu. */
  protected readonly barMeters = [2, 3, 4, 5, 6];
  protected readonly tracksMenu = computed(() => {
    const menu = this.menu();
    return menu?.kind === 'tracks' ? menu : null;
  });

  /** Markers in view, with their x inside the lanes. */
  protected readonly visibleMarkers = computed(() =>
    this.edits.markers().flatMap((marker) => {
      const x = this.visibleX(marker.time);
      return x === null ? [] : [{ marker, x }];
    }),
  );

  /** Edges of the clips the loop repeats, in view. */
  protected readonly visibleLoopMarkers = computed(() =>
    this.edits.loopMarkers().flatMap((marker) => {
      const x = this.visibleX(marker.time);
      return x === null ? [] : [{ marker, x }];
    }),
  );

  /** Selected range in lanes coordinates (clipped to the view), null when none or out of view. */
  protected readonly rangeBox = computed(() => {
    const range = this.timeline.range();
    if (!range) return null;
    const width = this.timeline.viewWidth();
    const x0 = Math.max(0, this.timeline.timeToX(range.start));
    const x1 = Math.min(width, this.timeline.timeToX(range.end));
    return x1 > x0 ? { left: Math.round(x0), width: Math.round(x1 - x0) } : null;
  });

  /** Playhead x inside the lanes, null when out of view. */
  protected readonly playheadX = computed(() => this.visibleX(this.playback.position()));
  /** Start point of the stops, when set and in view. */
  protected readonly cueX = computed(() => {
    const cue = this.playback.cue();
    return cue === null ? null : this.visibleX(cue);
  });

  private visibleX(time: number): number | null {
    const x = this.timeline.timeToX(time);
    return x >= 0 && x <= this.timeline.viewWidth() ? Math.round(x) : null;
  }
  /** Playing state at the start of a scrub on the ruler. */
  private scrubResume = false;
  /** Range selection with Shift on the ruler. */
  private rulerRange?: { anchor: number; anchorX: number; extend: boolean; moved: boolean };
  /** Gesture in progress on a lane. */
  private gesture?:
    | {
        kind: 'move';
        from: Montage;
        clipId: string;
        /** Clips moving together: the selection when the grabbed clip is in it. */
        group: ReadonlySet<string>;
        trackIndex: number;
        /** Track the pointer was last on (index): it stays that one over the header of a group. */
        overIndex: number;
        clipStart: number;
        pointerTime: number;
        pointerX: number;
        pointerY: number;
        /** Track created when the clip is dragged on the empty strips (same id for the whole gesture). */
        newTrack: Track;
      }
    | { kind: 'trim'; from: Montage; clip: TrackClip; edge: 'start' | 'end' }
    | { kind: 'range'; anchor: number; anchorX: number }
    | {
        kind: 'envelope';
        from: Montage;
        clip: Clip;
        /** Points in source time of the clip. */
        points: EnvelopePoint[];
        index: number;
        lane: TrackLaneComponent;
        /** Timeline times the point snaps to. */
        anchors: number[];
      }
    | { kind: 'mark'; from: number[]; index: number }
    | {
        kind: 'bar';
        from: Montage;
        clip: Clip;
        tempo: Tempo;
        bar: number;
        /** Attacks of the source, to land the bar line on a hit (once computed). */
        curve: OnsetCurve | null;
      }
    | { kind: 'curve'; from: Montage; clipId: string; points: EnvelopePoint[]; index: number; lane: TrackLaneComponent }
    | {
        kind: 'pan';
        pointerX: number;
        scroll: number;
        moved: boolean;
        /** Where a click without moving puts the playhead (none on the empty strips). */
        seek: number | null;
      }
    /** Press on a clip not selected: a click selects it, a drag selects a time range from there. */
    | { kind: 'press'; clipId: string; anchor: number; anchorX: number }
    /**
     * Press inside the selected range (not on a selected clip): a drag moves the range, a click
     * is a plain click there (selects the clip under the pointer, or moves the playhead).
     */
    | { kind: 'shift'; from: { start: number; end: number }; pointerTime: number; pointerX: number; moved: boolean; clipId: string | null };

  /** Envelope point being dragged. */
  protected readonly activePoint = signal<{ clipId: string; index: number } | null>(null);


  /** Ids of the tracks heard in the mix. */
  protected readonly audible = computed(() => new Set(audibleTracks(this.montages.montage()).map((t) => t.id)));

  /**
   * Rows shown: the tracks, with a header before the ones of a group; the tracks of a closed group are left out, unless
   * one is ready to record (its controls are needed).
   */
  protected readonly rows = computed<Row[]>(() => {
    const montage = this.montages.montage();
    const closedGroups = this.montages.closedGroups();
    const armed = this.recorder.armedTrackId();
    let previous: string | undefined;
    let hidden = false;
    return montage.tracks.flatMap((track, index): Row[] => {
      const row: Row = { id: track.id, track, index };
      const group = track.group === previous ? undefined : montage.trackGroups?.find((g) => g.id === track.group);
      if (track.group !== previous) hidden = false;
      previous = track.group;
      if (!group) return hidden ? [] : [row];
      const tracks = groupTracks(montage, group.id);
      hidden = closedGroups.has(group.id) && !tracks.some((t) => t.id === armed);
      const header: Row = { id: group.id, group, tracks, closed: hidden };
      return hidden ? [header] : [header, row];
    });
  });

  protected colorOfGroup(groupId: string): string {
    return groupColor(this.montages.montage(), groupId, this.theme.colors().dark);
  }

  /** Width of the scrollbar content (px). */
  protected readonly scrollWidth = signal(0);
  /** Set when a montage is opened: the view fits it once all its sources are decoded and it has something to show. */
  private readonly fitPending = signal(true);

  constructor() {
    // lanes viewport width (the probe has the same width as the lanes)
    const destroyRef = inject(DestroyRef);
    afterNextRender(() => {
      const probe = this.lanes().nativeElement;
      const observer = new ResizeObserver(() => this.timeline.viewWidth.set(probe.clientWidth));
      observer.observe(probe);
      destroyRef.onDestroy(() => observer.disconnect());
    });
    effect(() => {
      this.montages.generation();
      untracked(() => this.fitPending.set(true));
    });
    // also a montage without audio files (only MIDI clips or sections of the structure); an empty one waits for
    // its first content
    effect(() => {
      if (!this.fitPending() || this.timeline.viewWidth() <= 0) return;
      const loaded = Object.values(this.library.sources()).every((s) => s.status === 'ready' || s.status === 'error');
      if (loaded && this.timeline.contentEnd() > 0) {
        this.fitPending.set(false);
        untracked(() => this.timeline.fit());
      }
    });
    // while playing (or recording), the playhead stops in the middle of the view and the tracks scroll under it
    // (at the ends of the montage the scroll stops and the playhead moves on); otherwise a playhead moved out of
    // the view (stop, Home, End, end of a recording) brings the view to it
    effect(() => {
      const position = this.playback.position();
      const following = this.playback.playing() || !!this.timeline.recordingClip();
      untracked(() => {
        const x = this.timeline.timeToX(position);
        const width = this.timeline.viewWidth();
        if (x < 0 || x > (following ? width / 2 : width)) this.timeline.centerOn(position);
      });
    });
    // native scrollbar <-> timeline scroll
    effect(() => {
      const view = this.timeline.viewWidth();
      const content = this.timeline.extent() * this.timeline.pxPerSec();
      this.scrollWidth.set(Math.min(MAX_SCROLL_WIDTH, Math.max(view, content)));
      const el = this.scroller().nativeElement;
      const left = this.scrollToLeft(this.timeline.scroll(), view, content);
      queueMicrotask(() => {
        if (Math.abs(el.scrollLeft - left) > 1) el.scrollLeft = left;
      });
    });
  }

  protected onScrollbar(): void {
    const el = this.scroller().nativeElement;
    const view = this.timeline.viewWidth();
    const content = this.timeline.extent() * this.timeline.pxPerSec();
    const range = this.scrollWidth() - view;
    const fraction = range > 0 ? el.scrollLeft / range : 0;
    const time = (fraction * Math.max(0, content - view)) / this.timeline.pxPerSec();
    if (Math.abs(time - this.timeline.scroll()) * this.timeline.pxPerSec() > 1) this.timeline.setScroll(time);
  }

  /**
   * A click on a clip selects it; dragging a selected clip moves the selection, dragging an edge
   * trims the clip. Elsewhere (also from a clip not selected) a drag selects a time range, and a
   * drag inside the selected range moves it; a click away from the clips moves the playhead.
   */
  protected onLaneDown(event: PointerEvent, lane: TrackLaneComponent, trackIndex: number): void {
    const target = event.currentTarget as HTMLElement;
    const marking = this.timeline.beatMarking();
    if (marking) {
      // marking the 1s: dragging a 1 moves it, a click elsewhere on the clip puts a new one
      if (event.button !== 0) return;
      const index = lane.markAt(this.xAt(event));
      if (index !== undefined) {
        target.setPointerCapture(event.pointerId);
        this.timeline.beatMarking.set({ ...marking, selected: index });
        this.gesture = { kind: 'mark', from: marking.marks, index };
      } else if (lane.onMarkingClip(this.xAt(event))) {
        void this.edits.addMark(this.timeAt(event));
      }
      return;
    }
    // locked: the clips cannot be touched, the lanes only move the playhead and select ranges
    const locked = this.montages.locked();
    // a click on a silent take makes it the one that plays
    const take = !locked && event.button === 0 ? lane.takeAt(this.xAt(event), event.clientY - target.getBoundingClientRect().top) : undefined;
    if (take) return this.edits.chooseTake(take.id);
    if (this.timeline.envelopeMode() && !locked) return this.onEnvelopeDown(event, lane, target);
    // Shift on a bar line of the grid: drag to pin the bar there, right click to unpin it
    const barLine = event.shiftKey && !locked ? lane.barLineAt(this.xAt(event)) : undefined;
    if (barLine) return this.onBarLineDown(event, barLine, target);
    if (event.button !== 0) return;
    this.edits.endNudge();
    target.setPointerCapture(event.pointerId);
    // an empty track: dragging pans the view, a click moves the playhead
    if (!lane.track().clips.length) return this.startPan(event, target, this.timeAt(event));
    // the view stays still under the pointer until the release
    this.timeline.holdExtent();
    const time = this.timeAt(event);
    const found = locked ? undefined : lane.clipAt(this.xAt(event));
    // a locked clip is only selected: its edges do not trim it
    const hit = found?.clip.locked ? { ...found, zone: 'body' as const } : found;
    const from = this.montages.montage();
    // Ctrl+click adds the clip to the selection or takes it away
    if (hit && (event.ctrlKey || event.metaKey)) return this.timeline.toggleClip(hit.clip.id);
    if (hit && hit.zone !== 'body') {
      this.timeline.selectClip(hit.clip.id);
      this.gesture = { kind: 'trim', from, clip: hit.clip, edge: hit.zone };
      return;
    }
    const selected = this.timeline.selectedClips();
    // a selection with a locked clip does not move: as from a clip not selected
    const still = !!hit && from.tracks.some((t) => t.clips.some((c) => c.locked && selected.has(c.id)));
    if (!hit || !selected.has(hit.clip.id) || still) {
      // inside the selected range a drag moves the range
      const range = this.timeline.range();
      if (range && time >= range.start && time <= range.end) {
        target.style.cursor = 'grabbing';
        this.gesture = { kind: 'shift', from: range, pointerTime: time, pointerX: event.clientX, moved: false, clipId: hit?.clip.id ?? null };
        return;
      }
      // a clip not selected: selected by a click, a drag selects a range
      if (hit) {
        this.gesture = { kind: 'press', clipId: hit.clip.id, anchor: time, anchorX: event.clientX };
        return;
      }
      this.timeline.selectClip(null);
      this.timeline.range.set(null);
      this.playback.seek(time);
      this.gesture = { kind: 'range', anchor: time, anchorX: event.clientX };
      return;
    }
    // grabbing a selected clip moves the whole selection, with their groups and the other takes of their passages
    target.style.cursor = 'grabbing';
    this.gesture = {
      kind: 'move',
      from,
      clipId: hit.clip.id,
      group: withGroups(from, selected),
      trackIndex,
      overIndex: trackIndex,
      clipStart: hit.clip.start,
      pointerTime: this.timeAt(event),
      pointerX: event.clientX,
      pointerY: event.clientY,
      newTrack: {
        id: crypto.randomUUID(),
        name: copyName(lane.track().name, from.tracks.map((t) => t.name)),
        // a MIDI clip goes to a MIDI track with the same instrument
        ...(isMidiTrack(lane.track()) ? { kind: 'midi' as const, instrument: lane.track().instrument } : {}),
        clips: [],
      },
    };
  }

  protected onLaneMove(event: PointerEvent): void {
    const gesture = this.gesture;
    if (!gesture) return;
    const time = this.timeAt(event);
    switch (gesture.kind) {
      case 'move': {
        const { from, group } = gesture;
        // the group stops when its first clip reaches 0
        const earliest = Math.min(...from.tracks.flatMap((t) => t.clips.filter((c) => group.has(c.id)).map((c) => c.start)));
        let delta = Math.max(-earliest, time - gesture.pointerTime);
        if (!event.altKey) {
          const length = (clip: TrackClip) => this.timeline.clipLength(clip);
          const section = chartClips(from).some((c) => c.id === gesture.clipId);
          // the edges of the other clips win over the grid (Alt: free); for a section only those of the other sections,
          // so that they can follow one another, else it goes from bar to bar, also past the end of the music
          const around = section ? { ...from, tracks: from.tracks.filter(isChartTrack) } : from;
          const edge = snapToEdges(around, group, delta, length, EDGE_SNAP / this.timeline.pxPerSec());
          if (edge !== null) delta += edge;
          else if (section) delta = Math.max(-earliest, this.charts.snapStart(gesture.clipStart + delta, group) - gesture.clipStart);
          // with the beat grid shown the clip moves beat by beat
          else if (this.timeline.beatGrid()) {
            const start = snapToBeats(from, gesture.clipId, gesture.clipStart + delta, gesture.clipStart, time, {
              tempoOf: (sourceId) => this.tempos.sourceTempo(sourceId),
              length,
              step: this.settings.snapStep(),
              moving: group,
            });
            delta = Math.max(-earliest, start - gesture.clipStart);
          }
        }
        // the sections have one track only
        const still = isChartTrack(from.tracks[gesture.trackIndex]);
        gesture.overIndex = this.trackIndexAt(event.clientY) ?? gesture.overIndex;
        const rows = still ? 0 : gesture.overIndex - gesture.trackIndex;
        if (group.size > 1) {
          // the group changes track only while all its clips stay on existing tracks
          const rowsOf = from.tracks.flatMap((t, i) => (t.clips.some((c) => group.has(c.id)) ? [i] : []));
          let shift = Math.min(from.tracks.length - 1 - Math.max(...rowsOf), Math.max(-Math.min(...rowsOf), rows));
          // and each clip lands on a track of its kind
          if (rowsOf.some((i) => trackKind(from.tracks[i]) !== trackKind(from.tracks[i + shift]))) shift = 0;
          // never from or to the tracks of a closed group, where it could not be seen
          const shown = new Set(this.rows().map((r) => r.id));
          if (rowsOf.some((i) => !shown.has(from.tracks[i].id) || !shown.has(from.tracks[i + shift].id))) shift = 0;
          return this.montages.preview(moveClips(from, group, delta, shift));
        }
        const start = gesture.clipStart + delta;
        // one row past the last track = a new track, unless the clip is alone on its track
        // (the new track would just replace the one left empty)
        const alone = gesture.from.tracks[gesture.trackIndex].clips.length === 1;
        const last = gesture.from.tracks.length - (alone ? 1 : 0);
        const trackIndex = Math.min(last, Math.max(0, gesture.trackIndex + rows));
        return this.montages.preview(moveClip(gesture.from, gesture.clipId, trackIndex, start, gesture.newTrack));
      }
      case 'trim': {
        const length = (clip: TrackClip) => this.timeline.clipLength(clip);
        const sourceLength = !isAudioClip(gesture.clip) ? 0 : this.timeline.sourceLength(gesture.clip);
        return this.montages.preview(
          trimClip(gesture.from, gesture.clip.id, gesture.edge, Math.max(0, time), length, sourceLength),
        );
      }
      case 'envelope': {
        const { clip, lane } = gesture;
        const y = event.clientY - (event.currentTarget as HTMLElement).getBoundingClientRect().top;
        // the point stays inside its clip; it snaps to the clip edges and the other envelopes (Alt: free)
        let at = Math.min(clip.start + this.length(clip), Math.max(clip.start, time));
        let gain = lane.yToGain(y);
        if (!event.altKey) {
          at = snapTime(at, gesture.anchors, EDGE_SNAP / this.timeline.pxPerSec()) ?? at;
          // and to unity gain (0 dB)
          if (Math.abs(y - lane.gainToY(1)) <= UNITY_SNAP) gain = 1;
        }
        const points = movePoint(gesture.points, gesture.index, toSource(clip, at), gain);
        return this.montages.preview(withClipEnvelope(gesture.from, clip.id, points));
      }
      case 'mark':
        return this.edits.moveMark(gesture.from, gesture.index, time);
      case 'bar': {
        let at = toSource(gesture.clip, time);
        // on the nearest attack (Alt: free)
        if (gesture.curve && !event.altKey) at = snapToOnsets(gesture.curve, [at], BAR_ONSET_SNAP)[0];
        const tempo = pinBar(gesture.tempo, gesture.bar, at, MIN_BEAT * beatsPerBar(gesture.tempo));
        return this.montages.preview(withSourceTempo(gesture.from, gesture.clip.sourceId, tempo));
      }
      case 'curve': {
        // the handle follows the pointer: the bend that puts the curve's midpoint there
        const y = event.clientY - (event.currentTarget as HTMLElement).getBoundingClientRect().top;
        const a = gesture.points[gesture.index];
        const b = gesture.points[gesture.index + 1];
        const fraction = (gesture.lane.yToGain(y) - a.gain) / (b.gain - a.gain);
        const points = setCurve(gesture.points, gesture.index, curveThroughMidpoint(fraction));
        return this.montages.preview(withClipEnvelope(gesture.from, gesture.clipId, points));
      }
      case 'press': {
        if (Math.abs(event.clientX - gesture.anchorX) < RANGE_THRESHOLD) return;
        // the press becomes a range selection from where it started
        this.timeline.selectClip(null);
        this.gesture = { kind: 'range', anchor: gesture.anchor, anchorX: gesture.anchorX };
        return this.onLaneMove(event);
      }
      case 'shift': {
        if (!gesture.moved && Math.abs(event.clientX - gesture.pointerX) < RANGE_THRESHOLD) return;
        gesture.moved = true;
        const delta = Math.max(-gesture.from.start, time - gesture.pointerTime);
        this.timeline.range.set({ start: gesture.from.start + delta, end: gesture.from.end + delta });
        return this.playback.seek(gesture.from.start + delta);
      }
      case 'pan': {
        const dx = event.clientX - gesture.pointerX;
        if (!gesture.moved && Math.abs(dx) < RANGE_THRESHOLD) return;
        gesture.moved = true;
        return this.timeline.setScroll(gesture.scroll - dx / this.timeline.pxPerSec());
      }
      case 'range': {
        if (Math.abs(event.clientX - gesture.anchorX) < RANGE_THRESHOLD) return this.timeline.range.set(null);
        const end = Math.max(0, time);
        this.timeline.range.set({ start: Math.min(gesture.anchor, end), end: Math.max(gesture.anchor, end) });
        return this.playback.seek(Math.min(gesture.anchor, end));
      }
    }
  }

  protected onLaneUp(event: PointerEvent): void {
    const gesture = this.gesture;
    const target = event.currentTarget as HTMLElement;
    if (target.hasPointerCapture(event.pointerId)) target.releasePointerCapture(event.pointerId);
    target.style.cursor = '';
    this.gesture = undefined;
    this.timeline.releaseExtent();
    this.activePoint.set(null);
    // a plain click (no move) on a clip of the selection selects just that clip
    if (gesture?.kind === 'move' && gesture.group.size > 1 && Math.abs(event.clientX - gesture.pointerX) < RANGE_THRESHOLD && Math.abs(event.clientY - gesture.pointerY) < RANGE_THRESHOLD) {
      this.montages.preview(gesture.from);
      this.timeline.selectClip(gesture.clipId);
    }
    if (gesture?.kind === 'press') return this.timeline.selectClip(gesture.clipId);
    if (gesture?.kind === 'shift') {
      if (gesture.moved) return;
      // a click inside the range: as anywhere else
      if (gesture.clipId) return this.timeline.selectClip(gesture.clipId);
      this.timeline.selectClip(null);
      this.timeline.range.set(null);
      return this.playback.seek(gesture.pointerTime);
    }
    if (gesture?.kind === 'pan') {
      if (!gesture.moved && gesture.seek !== null) {
        this.timeline.selectClip(null);
        this.timeline.range.set(null);
        this.playback.seek(gesture.seek);
      }
      return;
    }
    if (gesture?.kind === 'mark') return void this.edits.settleMark();
    if (gesture && gesture.kind !== 'range') this.montages.commit(gesture.from);
  }

  /** Empty strips below the tracks: dragging pans the view (the browse link keeps its click). */
  protected onPanDown(event: PointerEvent): void {
    if (event.button !== 0 || (event.target instanceof Element && event.target.closest('a'))) return;
    const target = event.currentTarget as HTMLElement;
    target.setPointerCapture(event.pointerId);
    this.startPan(event, target, null);
  }

  private startPan(event: PointerEvent, target: HTMLElement, seek: number | null): void {
    target.style.cursor = 'grabbing';
    this.gesture = { kind: 'pan', pointerX: event.clientX, scroll: this.timeline.scroll(), moved: false, seek };
  }

  /**
   * Right click in the tracks area: the menu of the tracks (markers) and, on a clip, the menu of
   * the clip before it; the clip is selected unless it is in the selection already. Not while
   * marking a bar, nor on an envelope point or a bar line with Shift: there the right click has
   * its own meaning.
   */
  protected onLaneContextMenu(event: MouseEvent, lane: TrackLaneComponent): void {
    event.preventDefault();
    if (this.gesture) return;
    const x = event.clientX - this.lanes().nativeElement.getBoundingClientRect().left;
    if (this.timeline.beatMarking()) return this.onMarkingContextMenu(event, lane, x);
    const y = event.clientY - (event.currentTarget as HTMLElement).getBoundingClientRect().top;
    const take = lane.takeAt(x, y);
    if (take) return this.openMenu(event, { kind: 'take', clipId: take.id, n: take.take?.n ?? 1 });
    if (this.timeline.envelopeMode() && lane.pointAt(x, y)) return;
    if (event.shiftKey && lane.barLineAt(x)) return;
    const hit = lane.clipAt(x);
    const at = { time: Math.max(0, this.timeline.xToTime(x)), trackId: lane.track().id };
    if (!hit) return this.openMenu(event, { kind: 'tracks', clip: null, at });
    if (!this.timeline.selectedClips().has(hit.clip.id)) this.timeline.selectClip(hit.clip.id);
    const position = this.playback.position();
    this.openMenu(event, {
      kind: 'tracks',
      clip: {
        clipId: hit.clip.id,
        track: lane.track(),
        count: this.timeline.selectedClipIds().length,
        atPlayhead: position > hit.clip.start && position < hit.clip.start + this.length(hit.clip),
        locked: !!hit.clip.locked,
        // null on a section: it does not play
        muted: canMute(hit.clip) ? !!hit.clip.muted : null,
        stuck: this.montages.montage().tracks.some((t) => t.clips.some((c) => c.locked && this.timeline.selectedClips().has(c.id))),
        take: isAudioClip(hit.clip) ? (hit.clip.take?.n ?? null) : null,
      },
      at,
    });
  }

  /** Right click while marking the 1s: the choices for the bar under the pointer, and the 1 there. */
  private onMarkingContextMenu(event: MouseEvent, lane: TrackLaneComponent, x: number): void {
    const mark = lane.markAt(x) ?? null;
    const bar = lane.markingBarAt(x) ?? null;
    if (mark === null && bar === null) return;
    const tempo = this.tempos.sourceTempo(this.timeline.beatMarking()!.sourceId);
    this.openMenu(event, { kind: 'bar', mark, bar, meter: bar !== null && tempo ? barMeter(tempo, bar) : null });
  }

  /** Right click on the empty strips below the tracks: the menu of the tracks. */
  protected onSlotsContextMenu(event: MouseEvent): void {
    event.preventDefault();
    if (!this.montages.isEmpty()) this.openMenu(event, { kind: 'tracks', clip: null });
  }

  /** Right click on the ruler: new marker there, or the commands of the marker under the pointer. */
  protected onRulerContextMenu(event: MouseEvent): void {
    event.preventDefault();
    if (this.montages.isEmpty()) return;
    const x = event.clientX - this.lanes().nativeElement.getBoundingClientRect().left;
    let marker: Marker | null = null;
    let distance: number = MARKER_GRAB;
    for (const { marker: m, x: mx } of this.visibleMarkers()) {
      if (Math.abs(mx - x) <= distance) {
        marker = m;
        distance = Math.abs(mx - x);
      }
    }
    this.openMenu(event, { kind: 'ruler', time: Math.max(0, this.timeline.xToTime(x)), marker });
  }

  private openMenu(event: MouseEvent, menu: NonNullable<ReturnType<typeof this.menu>>): void {
    this.menu.set(menu);
    const anchor = this.menuAnchor().nativeElement;
    anchor.style.left = `${event.clientX}px`;
    anchor.style.top = `${event.clientY}px`;
    this.menuTrigger().openMenu();
  }

  /** Moves the playhead to a marker (the view follows it). */
  protected goToMarker(marker: Marker): void {
    this.playback.seek(marker.time);
    this.timeline.centerOn(marker.time);
  }

  protected readonly formatTime = formatDuration;

  /**
   * Track (index) at a height of the window (the rows may have different heights): null on the header of a group, the
   * number of tracks below the last one.
   */
  private trackIndexAt(y: number): number | null {
    const elements = [...this.lanes().nativeElement.closest('.tracks')!.querySelectorAll(':scope > .track')];
    const at = elements.findIndex((row) => y < row.getBoundingClientRect().bottom);
    if (at < 0) return this.montages.montage().tracks.length;
    const row = this.rows()[at];
    return row?.track ? row.index : null;
  }

  /**
   * A track, or a group by its header, dragged to another place. A track dropped among the ones of an open group (or
   * right under its header) enters it; it leaves its own when dropped elsewhere, or below the last row.
   */
  protected onRowDropped(event: CdkDragDrop<unknown>): void {
    const rows = [...this.rows()];
    const row = rows[event.previousIndex];
    if (!row) return;
    moveItemInArray(rows, event.previousIndex, event.currentIndex);
    const following = rows.slice(event.currentIndex + 1);
    if (row.group) {
      const next = following.find((r) => r.track?.group !== row.id);
      return this.montages.update((m) => moveTrackGroup(m, row.id, (next?.track ?? next?.tracks?.[0])?.id ?? null));
    }
    const { track } = row;
    const rest = this.montages.montage().tracks.filter((t) => t.id !== track.id);
    const next = following.map((r) => r.track ?? r.tracks.find((t) => t.id !== track.id)).find((t) => !!t);
    const before = rows[event.currentIndex - 1];
    let group: string | null = null;
    if (before?.group) {
      if (!before.closed) group = before.id;
    } else if (before?.track.group) {
      const last = following[0]?.track?.group !== before.track.group;
      // at the end of a group only its own tracks stay in; dropped below everything they go out
      const slots = this.lanes().nativeElement.closest('.tracks')!.querySelector(':scope > .slots');
      const below = !!slots && event.dropPoint.y >= slots.getBoundingClientRect().top;
      if (!last || (track.group === before.track.group && !below)) group = before.track.group;
    }
    this.montages.update((m) => moveTrack(m, track.id, next ? rest.findIndex((t) => t.id === next.id) : rest.length, group));
  }

  /** The lane of a group: a click moves the playhead, a drag selects a time range or, inside the selected one, moves it. */
  protected onGroupLaneDown(event: PointerEvent): void {
    if (event.button !== 0 || this.timeline.beatMarking()) return;
    const target = event.currentTarget as HTMLElement;
    this.edits.endNudge();
    target.setPointerCapture(event.pointerId);
    this.timeline.holdExtent();
    const time = this.timeAt(event);
    const range = this.timeline.range();
    if (range && time >= range.start && time <= range.end) {
      target.style.cursor = 'grabbing';
      this.gesture = { kind: 'shift', from: range, pointerTime: time, pointerX: event.clientX, moved: false, clipId: null };
      return;
    }
    this.timeline.selectClip(null);
    this.timeline.range.set(null);
    this.playback.seek(time);
    this.gesture = { kind: 'range', anchor: time, anchorX: event.clientX };
  }

  /** Height of a track with silent takes: its rows under the clips (null: the height of all the tracks). */
  protected takesHeight(track: Track): number | null {
    const rows = takeRows(track).rows;
    return rows ? this.settings.trackHeight() + rows * TAKE_ROW : null;
  }

  protected routeHeight(track: Track): number {
    return routeLaneHeight(this.routes.plan(track.id));
  }

  /** The route of a sequence as text, with its length. */
  protected routeLabel(track: Track): string {
    const plan = this.routes.plan(track.id);
    return plan ? `${formatDuration(plan.duration)} · ${routeText(this.routes.sections(), track.route ?? [])}` : '';
  }

  /** Track height being dragged from the bottom edge of a header. */
  private resizing?: { pointerY: number; height: number; rows: number };

  /**
   * Bottom edge of a track header: dragging it changes the height of all the tracks; the edge
   * dragged stays under the pointer (all the tracks above it grow too).
   */
  protected onResizeDown(event: PointerEvent, index: number): void {
    if (event.button !== 0) return;
    event.preventDefault();
    (event.currentTarget as HTMLElement).setPointerCapture(event.pointerId);
    // the structure and the sequences keep their height
    const rows = this.rows().filter((r) => r.track && r.index <= index && isSoundTrack(r.track)).length;
    this.resizing = { pointerY: event.clientY, height: this.settings.trackHeight(), rows };
  }

  protected onResizeMove(event: PointerEvent): void {
    const resizing = this.resizing;
    if (resizing) this.settings.setTrackHeight(resizing.height + (event.clientY - resizing.pointerY) / resizing.rows, false);
  }

  protected onResizeUp(event: PointerEvent): void {
    const target = event.currentTarget as HTMLElement;
    if (target.hasPointerCapture(event.pointerId)) target.releasePointerCapture(event.pointerId);
    if (!this.resizing) return;
    this.resizing = undefined;
    this.settings.setTrackHeight(this.settings.trackHeight());
  }

  /** Back to the initial height. */
  protected resetTrackHeight(): void {
    this.settings.setTrackHeight(MIN_TRACK_HEIGHT);
  }

  /** Deletes the selected clips (not the time range, which the Delete key would take first). */
  protected deleteSelectedClips(): void {
    this.timeline.range.set(null);
    void this.edits.delete();
  }


  /**
   * Envelope editing, on the envelope of the clip under the pointer: dragging a point moves it,
   * clicking elsewhere on a clip adds a point (and drags it), right click on a point removes it.
   */
  private onEnvelopeDown(event: PointerEvent, lane: TrackLaneComponent, target: HTMLElement): void {
    const x = this.xAt(event);
    const y = event.clientY - target.getBoundingClientRect().top;
    const hit = lane.pointAt(x, y);
    const handle = hit ? undefined : lane.curveHandleAt(x, y);
    const from = this.montages.montage();
    // current state of the clip (the lane input is refreshed only at the next render)
    const current = (id?: string) => from.tracks.flatMap(audioClips).find((c) => c.id === id);
    if (handle && event.button === 0) {
      const clip = current(handle.clip.id);
      if (!clip) return;
      target.setPointerCapture(event.pointerId);
      this.gesture = { kind: 'curve', from, clipId: clip.id, points: clip.envelope ?? [], index: handle.index, lane };
      return;
    }
    if (event.button === 2) {
      const clip = current(hit?.clip.id);
      if (hit && clip) this.montages.update((m) => withClipEnvelope(m, clip.id, (clip.envelope ?? []).filter((_, i) => i !== hit.index)));
      return;
    }
    if (event.button !== 0) return;
    const clip = current(hit?.clip.id ?? lane.clipBodyAt(x)?.id);
    if (!clip) return;
    let points = clip.envelope ?? [];
    let index = hit?.index;
    if (index === undefined) {
      [points, index] = insertPoint(points, { time: toSource(clip, this.timeAt(event)), gain: lane.yToGain(y) });
      this.montages.preview(withClipEnvelope(from, clip.id, points));
    }
    target.setPointerCapture(event.pointerId);
    this.activePoint.set({ clipId: clip.id, index });
    // anchors: edges of every clip, points of the other clips
    const anchors = [...snapAnchors(from, this.length, new Set([clip.id])), clip.start, clip.start + this.length(clip)];
    this.gesture = { kind: 'envelope', from, clip, points, index, lane, anchors };
  }

  private readonly length = (clip: TrackClip) => this.timeline.clipLength(clip);

  /** Bar line of the grid with Shift: dragging pins the bar where it is dropped, right click unpins it. */
  private onBarLineDown(event: PointerEvent, line: { clip: Clip; bar: number; anchored: boolean }, target: HTMLElement): void {
    const tempo = this.tempos.sourceTempo(line.clip.sourceId);
    if (!tempo) return;
    if (event.button === 2) {
      if (line.anchored) this.edits.unpinBar(line.clip.sourceId, line.bar);
      return;
    }
    if (event.button !== 0) return;
    this.edits.endNudge();
    target.setPointerCapture(event.pointerId);
    const gesture = { kind: 'bar' as const, from: this.montages.montage(), clip: line.clip, tempo, bar: line.bar, curve: null as OnsetCurve | null };
    this.gesture = gesture;
    void this.tempos.onsetCurve(line.clip.sourceId).then((curve) => (gesture.curve = curve));
  }

  /** Double click on a clip: speed and pitch dialog; on an envelope bend handle: straight segment. */
  protected onLaneDoubleClick(event: MouseEvent, lane: TrackLaneComponent): void {
    // structure: a section opens in the chord editor (read only while locked), an empty spot gets a new section
    if (isChartTrack(lane.track())) {
      const x = event.clientX - this.lanes().nativeElement.getBoundingClientRect().left;
      const hit = lane.clipAt(x);
      if (hit) this.timeline.chartEditorClipId.set(hit.clip.id);
      else this.charts.addSection(Math.max(0, this.timeline.xToTime(x)));
      return;
    }
    // MIDI track: a clip opens in the note editor (read only while locked), an empty spot gets a new clip
    if (isMidiTrack(lane.track()) && !this.timeline.envelopeMode()) {
      const x = event.clientX - this.lanes().nativeElement.getBoundingClientRect().left;
      const hit = lane.clipAt(x);
      if (hit) this.timeline.midiEditorClipId.set(hit.clip.id);
      else if (!this.montages.locked()) this.addMidiClip(lane.track(), this.timeline.xToTime(x));
      return;
    }
    if (this.montages.locked()) return;
    if (this.timeline.envelopeMode()) {
      const y = event.clientY - (event.currentTarget as HTMLElement).getBoundingClientRect().top;
      const handle = lane.curveHandleAt(event.clientX - this.lanes().nativeElement.getBoundingClientRect().left, y);
      const clip = handle && this.montages.montage().tracks.flatMap(audioClips).find((c) => c.id === handle.clip.id);
      if (handle && clip?.envelope) this.montages.update((m) => withClipEnvelope(m, clip.id, setCurve(clip.envelope!, handle.index, 0)));
      return;
    }
    const hit = lane.clipAt(event.clientX - this.lanes().nativeElement.getBoundingClientRect().left);
    if (hit?.zone === 'body' && isAudioClip(hit.clip)) void this.edits.editTiming(hit.clip.id);
  }

  /** State before the track volume being dragged, for one undo step per gesture. */
  private volumeFrom?: Montage;
  /** Same for the pan. */
  private panFrom?: Montage;

  /** Pan shown in % from -100 (left) to 100 (right): C, L 30, R 45. */
  protected readonly panLabel = (value: number) =>
    value === 0 ? this.i18n.t('pan.center') : this.i18n.t(value < 0 ? 'pan.left' : 'pan.right', { v: Math.abs(value) });
  protected readonly wholePan = (value: number) => Math.round(value);

  protected panValue(track: Track): number {
    return Math.round(trackPan(track) * 100);
  }

  private withPan(montage: Montage, trackId: string, value: number): Montage {
    const pan = value === 0 ? undefined : Math.max(-1, Math.min(1, value / 100));
    return { ...montage, tracks: montage.tracks.map((t) => (t.id === trackId ? { ...t, pan } : t)) };
  }

  protected previewPan(track: Track, value: number): void {
    this.panFrom ??= this.montages.montage();
    this.montages.preview(this.withPan(this.panFrom, track.id, value));
  }

  protected commitPan(track: Track, value: number): void {
    const from = this.panFrom ?? this.montages.montage();
    this.panFrom = undefined;
    this.montages.preview(this.withPan(from, track.id, value));
    this.montages.commit(from);
  }

  protected readonly dbLabel = (db: number) => `${db > 0 ? '+' : ''}${db.toFixed(1)} dB`;
  /** Steps of the track volume (0.5 dB). */
  protected readonly halfDb = (db: number) => Math.round(db * 2) / 2;

  /** Volume of a track or of a group, in dB. */
  protected volumeDb(track: Pick<Track, 'volume'>): number {
    return Math.round(20 * Math.log10(trackVolume(track)) * 2) / 2;
  }

  private withVolume(montage: Montage, id: string, db: number): Montage {
    const volume = db === 0 ? undefined : Math.min(MAX_GAIN, Math.pow(10, db / 20));
    return withMix(montage, (t) => (t.id === id ? { ...t, volume } : t));
  }

  protected previewVolume(track: Track | TrackGroup, db: number): void {
    this.volumeFrom ??= this.montages.montage();
    this.montages.preview(this.withVolume(this.volumeFrom, track.id, db));
  }

  protected commitVolume(track: Track | TrackGroup, db: number): void {
    const from = this.volumeFrom ?? this.montages.montage();
    this.volumeFrom = undefined;
    this.montages.preview(this.withVolume(from, track.id, db));
    this.montages.commit(from);
  }

  /** The track has effects switched on. */
  protected hasEffects(track: Track): boolean {
    return !!track.effects?.some((e) => !e.bypass);
  }

  /** Some MIDI track has clips (to export as a MIDI file). */
  protected readonly hasMidiClips = computed(() => this.montages.montage().tracks.some((t) => t.kind === 'midi' && t.clips.length > 0));

  /** A group takes two tracks with a sound at least. */
  protected readonly canGroupTracks = computed(() => this.montages.montage().tracks.filter(isSoundTrack).length > 1);

  /** Adds an empty track ("Track n" with the lowest n not used). */
  protected addTrack(): void {
    const names = new Set(this.montages.montage().tracks.map((t) => t.name));
    let n = 1;
    while (names.has(this.i18n.t('track.newName', { n }))) n++;
    this.montages.addTrack(this.i18n.t('track.newName', { n }));
  }

  /**
   * Adds a track of an instrument with an empty clip of 4 bars, open in the note editor: at the start, or with
   * tempo, meter and start of the first MIDI clip of the montage (a bass line under the drums).
   */
  protected addInstrumentTrack(type: InstrumentType): void {
    const first = this.montages
      .montage()
      .tracks.flatMap((t) => t.clips)
      .filter(isMidiClip)
      .reduce<MidiClip | undefined>((a, c) => (!a || c.start < a.start ? c : a), undefined);
    const clip = first ? newMidiClip(first.start, first.bpm, 4, first.beatsPerBar, beatUnit(first)) : newMidiClip(0, 120, 4);
    this.montages.addMidiTrack(this.i18n.t(`midi.${type}`), defaultInstrument(type), [clip]);
    this.timeline.midiEditorClipId.set(clip.id);
  }

  /**
   * Adds an empty clip of 4 bars to a MIDI track where it was double-clicked: on the bar grid of the clip of
   * the track before it, with its tempo and meter (else 120 BPM, 4/4), and shortened not to run into the next one.
   */
  private addMidiClip(track: Track, time: number): void {
    const clips = track.clips.filter(isMidiClip).sort((a, b) => a.start - b.start);
    const before = clips.filter((c) => c.start <= time).at(-1) ?? clips[0];
    let start = Math.max(0, time);
    let clip = newMidiClip(start, before?.bpm ?? 120, 4, before?.beatsPerBar, before?.beatUnit);
    if (before) {
      const bar = barLength(before);
      start = before.start + Math.round((time - before.start) / bar) * bar;
      // not over the clip it was clicked after
      start = Math.max(start, time >= before.start ? before.start + midiClipLength(before) : 0, 0);
      clip = { ...clip, start };
    }
    const next = clips.find((c) => c.start > start + 1e-6);
    if (next) {
      const bars = Math.floor((next.start - start) / barLength(clip) + 1e-6);
      if (bars < 1) return;
      clip = { ...clip, bars: Math.min(clip.bars, bars) };
    }
    this.montages.updateTrack(track.id, (t) => ({ ...t, clips: [...t.clips, clip] }));
    this.timeline.selectClip(clip.id);
    this.timeline.midiEditorClipId.set(clip.id);
  }

  /** What the track in recording mode is doing, with the length of the take while recording. */
  protected readonly recordingStatus = computed(() => {
    const clip = this.timeline.recordingClip();
    switch (this.recorder.state()) {
      case 'preparing':
        return this.i18n.t('record.preparing');
      case 'recording':
        return this.i18n.t('record.length', { d: formatDuration(clip ? clip.end - clip.start : 0) });
      case 'saving':
        return this.i18n.t('record.saving');
      default:
        return this.i18n.t('record.ready', { t: formatDuration(this.playback.position()) });
    }
  });

  /** Name of the input the recording comes from. */

  /** Removes a track after a confirmation. */
  protected async removeTrack(track: Track): Promise<void> {
    if (this.montages.refusesLocked({ tracks: [track.id] })) return;
    const choice = await this.asks.ask(
      this.i18n.t('track.remove'),
      this.i18n.t(isRouteTrack(track) ? 'route.removeConfirm' : 'track.removeConfirm', { name: track.name, n: track.clips.length }),
      { yes: this.i18n.t('ask.delete'), danger: true },
    );
    if (choice === 'yes') this.montages.removeTrack(track.id);
  }

  /** Mute and solo exclude each other: switching one on switches the other off (a muted soloed track would stay silent). */
  protected toggleMute(track: Track | TrackGroup): void {
    this.montages.update((m) => toggleMute(m, track.id), true);
  }

  /** Exclusive solo (setting): switching it on switches off the solo of the other tracks and groups; switching it off touches only this one. */
  protected toggleSolo(track: Track | TrackGroup): void {
    this.montages.update((m) => toggleSolo(m, track.id, this.settings.soloMode() === 'exclusive'), true);
  }

  /**
   * Click or drag on the ruler moves the playhead; where it is released becomes the start point of the stops.
   * With Shift it selects a time range instead: dragging from the press point; a click extends the range
   * (its far edge stays put) or, with none, selects from the playhead.
   */
  protected onScrubStart(event: PointerEvent): void {
    if (event.button !== 0) return;
    const target = event.currentTarget as HTMLElement;
    target.setPointerCapture(event.pointerId);
    if (event.shiftKey) {
      const time = Math.max(0, this.timeAt(event));
      const range = this.timeline.range();
      const anchor = range ? (time - range.start > range.end - time ? range.start : range.end) : time;
      this.rulerRange = { anchor, anchorX: event.clientX, extend: !!range, moved: false };
      if (range) this.selectRange(anchor, time);
      return;
    }
    this.scrubResume = this.playback.playing();
    this.playback.pause();
    this.playback.seek(this.timeAt(event));
  }

  protected onScrubMove(event: PointerEvent): void {
    if (!(event.currentTarget as HTMLElement).hasPointerCapture(event.pointerId)) return;
    const range = this.rulerRange;
    if (!range) return this.playback.seek(this.timeAt(event));
    if (!range.moved && Math.abs(event.clientX - range.anchorX) < RANGE_THRESHOLD) return;
    range.moved = true;
    this.selectRange(range.anchor, Math.max(0, this.timeAt(event)));
  }

  protected onScrubEnd(event: PointerEvent): void {
    const target = event.currentTarget as HTMLElement;
    if (!target.hasPointerCapture(event.pointerId)) return;
    target.releasePointerCapture(event.pointerId);
    const range = this.rulerRange;
    if (range) {
      this.rulerRange = undefined;
      // Shift+click with no range: from the playhead to the click
      if (!range.extend && !range.moved) this.selectRange(this.playback.position(), range.anchor);
      return;
    }
    this.playback.setCue(this.playback.position());
    if (this.scrubResume) this.playback.play();
  }

  /** Selects the range between two times (in any order) and brings the playhead to its start. */
  private selectRange(a: number, b: number): void {
    if (a === b) return;
    this.timeline.range.set({ start: Math.min(a, b), end: Math.max(a, b) });
    this.playback.seek(Math.min(a, b));
  }

  private xAt(event: PointerEvent): number {
    return event.clientX - this.lanes().nativeElement.getBoundingClientRect().left;
  }

  private timeAt(event: PointerEvent): number {
    return this.timeline.xToTime(this.xAt(event));
  }

  /**
   * Shift+wheel (or horizontal wheel) scrolls the time; the wheel on the lanes or the ruler
   * (Ctrl+wheel anywhere) zooms around the pointer; on the track headers it scrolls the tracks.
   */
  protected onWheel(event: WheelEvent): void {
    const x = event.clientX - this.lanes().nativeElement.getBoundingClientRect().left;
    const dx = event.shiftKey ? event.deltaY : event.deltaX;
    if (dx) {
      event.preventDefault();
      this.timeline.setScroll(this.timeline.scroll() + dx / this.timeline.pxPerSec());
      return;
    }
    const onTime = event.target instanceof Element && event.target.closest('.lane, .ruler');
    if (event.deltaY && (event.ctrlKey || onTime)) {
      event.preventDefault();
      this.timeline.zoomBy(event.deltaY < 0 ? WHEEL_ZOOM_STEP : 1 / WHEEL_ZOOM_STEP, Math.max(0, x));
    }
  }

  /** State of the source played by the first clip of the track. */
  /**
   * Tracks being loaded: files dropped on them not yet added, or clips whose source is still
   * probed or decoded. Value: decoding progress (0–1), null while it is not known.
   */
  protected readonly loading = computed(() => {
    const drop = this.documents.pendingDrop();
    const sources = this.library.sources();
    const loading = new Map<string, number | null>();
    for (const track of this.montages.montage().tracks) {
      let progress: number | null | undefined = drop?.kind === 'track' && drop.trackId === track.id ? null : undefined;
      for (const clip of audioClips(track)) {
        const state = sources[clip.sourceId];
        if (state?.status === 'probing') progress = null;
        else if (state?.status === 'decoding' && progress !== null) progress = Math.min(progress ?? 1, state.progress);
      }
      if (progress !== undefined) loading.set(track.id, progress);
    }
    return loading;
  });

  /** Dropped files on their way to new tracks. */
  protected readonly loadingNew = computed(() => {
    const drop = this.documents.pendingDrop();
    return !!drop && drop.kind !== 'track';
  });

  protected sourceOf(track: Track): SourceState | undefined {
    const sourceId = audioClips(track)[0]?.sourceId;
    return sourceId ? this.library.sources()[sourceId] : undefined;
  }

  /** Color of the source of the track's first clip (the clips of each source share a color). */
  protected colorOf(track: Track): string | null {
    const montage = this.montages.montage();
    if (isChartTrack(track) || isRouteTrack(track)) return this.theme.colors().envelope;
    // as its clips (see TrackLaneComponent.drawMidiClip)
    if (isMidiTrack(track)) return midiColors(montage, track, this.theme.colors().dark).clipBorder;
    const sourceId = audioClips(track)[0]?.sourceId;
    const index = this.montages.montage().sources.findIndex((s) => s.id === sourceId);
    return index < 0 ? null : sourceColors(index, this.theme.colors().dark).clipBorder;
  }

  /** The track plays stereo audio: its meter has two bars. */
  protected isStereo(track: Track): boolean {
    const sources = this.library.sources();
    // the kits are stereo
    if (isMidiTrack(track)) return true;
    return audioClips(track).some((c) => {
      const state = sources[c.sourceId];
      return !!state && 'info' in state && (state.info?.channels ?? 0) > 1;
    });
  }

  protected readonly fileName = fileName;
  protected readonly isChartTrack = isChartTrack;
  protected readonly isRouteTrack = isRouteTrack;

  private scrollToLeft(time: number, view: number, content: number): number {
    const range = this.scrollWidth() - view;
    const max = Math.max(0, content - view);
    return max > 0 ? ((time * this.timeline.pxPerSec()) / max) * range : 0;
  }
}
