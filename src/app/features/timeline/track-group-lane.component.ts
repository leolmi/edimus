import { ChangeDetectionStrategy, Component, ElementRef, computed, effect, inject, input, viewChild } from '@angular/core';
import { AudioLibraryService } from '../../core/audio/audio-library.service';
import { rangePeak } from '../../core/audio/peaks';
import { ProcessedAudioService } from '../../core/audio/processed-audio.service';
import { clipGainAt } from '../../core/montage/envelope';
import { Clip, MidiClip, Track, beatLength, clipRate, isAudioClip, isHeard, isMidiClip, isProcessed, mixVolume } from '../../core/montage/montage.model';
import { MontageService } from '../../core/montage/montage.service';
import { SourceColors, midiColors, sourceColors } from '../../core/source-colors';
import { ThemeColorsService } from '../../core/theme-colors.service';
import { TimelineService } from '../../core/timeline/timeline.service';
import { observeSize, prepareCanvas } from './canvas';

/** Free room (px) above and under the notes and the waveforms. */
const MARGIN = 6;
/** Opacity of the background of the clips (they lie over one another) and of what is not heard. */
const CLIP_ALPHA = 0.3;
const SILENT_ALPHA = 0.25;

/** Lane of a closed group of tracks: the clips of all its tracks over one another, each in its own color. Only to look at. */
@Component({
  selector: 'app-track-group-lane',
  template: `<canvas #canvas></canvas>`,
  styles: `
    :host {
      display: block;
      position: relative;
      overflow: hidden;
    }
    canvas {
      position: absolute;
      inset: 0;
    }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class TrackGroupLaneComponent {
  readonly tracks = input.required<Track[]>();
  /** Ids of the tracks heard in the mix: the others are faded. */
  readonly audible = input.required<ReadonlySet<string>>();

  private readonly montages = inject(MontageService);
  private readonly library = inject(AudioLibraryService);
  private readonly processed = inject(ProcessedAudioService);
  private readonly timeline = inject(TimelineService);
  private readonly theme = inject(ThemeColorsService);
  private readonly canvas = viewChild.required<ElementRef<HTMLCanvasElement>>('canvas');
  private readonly size = observeSize();

  /** Notes from the lowest to the highest, of all the instruments with a pitch together (so their harmony shows) and of the drums. */
  private readonly ranges = computed(() => {
    const range = (drums: boolean) => {
      let low = Infinity;
      let high = -Infinity;
      for (const track of this.tracks()) {
        if ((track.instrument?.type === 'drums') !== drums) continue;
        for (const clip of track.clips) {
          if (!isMidiClip(clip)) continue;
          for (const { note } of clip.notes) {
            low = Math.min(low, note);
            high = Math.max(high, note);
          }
        }
      }
      return { low: low - 1, high: high + 1 };
    };
    return { pitched: range(false), drums: range(true) };
  });

  constructor() {
    effect(() => this.draw());
  }

  private draw(): void {
    const size = this.size();
    const { dark } = this.theme.colors();
    const ctx = prepareCanvas(this.canvas().nativeElement, size);
    const montage = this.montages.montage();
    const clips = this.tracks().flatMap((track) =>
      track.clips.flatMap((clip) => {
        // the silent takes are left out
        if (isAudioClip(clip) && !isHeard(clip)) return [];
        const x0 = this.timeline.timeToX(clip.start);
        const x1 = this.timeline.timeToX(clip.start + this.timeline.clipLength(clip));
        if (x1 < 0 || x0 > size.width) return [];
        const colors = isAudioClip(clip) ? sourceColors(montage.sources.findIndex((s) => s.id === clip.sourceId), dark) : midiColors(montage, track, dark);
        const muted = (isAudioClip(clip) || isMidiClip(clip)) && !!clip.muted;
        return [{ track, clip, x0, x1, colors, alpha: muted || !this.audible().has(track.id) ? SILENT_ALPHA : 1 }];
      }),
    );
    // all the backgrounds first: they do not cover the notes
    for (const { x0, x1, colors, alpha } of clips) {
      const left = Math.max(-2, Math.round(x0));
      const right = Math.min(size.width + 2, Math.round(x1));
      ctx.globalAlpha = alpha * CLIP_ALPHA;
      ctx.fillStyle = colors.clip;
      ctx.fillRect(left, 1, right - left, size.height - 2);
      ctx.strokeStyle = colors.clipBorder;
      ctx.strokeRect(left + 0.5, 1.5, right - left - 1, size.height - 3);
    }
    for (const { track, clip, x0, x1, colors, alpha } of clips) {
      ctx.globalAlpha = alpha;
      if (isMidiClip(clip)) this.drawNotes(ctx, track, clip, x0, x1, colors, size);
      else if (isAudioClip(clip)) this.drawWaveform(ctx, clip, x0, x1, colors, size, mixVolume(montage, track));
    }
    ctx.globalAlpha = 1;
  }

  private drawNotes(ctx: CanvasRenderingContext2D, track: Track, clip: MidiClip, x0: number, x1: number, colors: SourceColors, size: { width: number; height: number }): void {
    const pxPerBeat = beatLength(clip) * this.timeline.pxPerSec();
    const height = size.height - 2 * MARGIN;
    if (height < 6 || pxPerBeat < 2) return;
    const { low, high } = track.instrument?.type === 'drums' ? this.ranges().drums : this.ranges().pitched;
    const mark = Math.max(2, Math.min(4, height / 16));
    ctx.fillStyle = colors.waveform;
    for (const note of clip.notes) {
      const x = x0 + note.beat * pxPerBeat;
      const width = note.len ? Math.max(1.5, note.len * pxPerBeat - 1) : Math.max(1.5, Math.min(3, pxPerBeat / 8));
      if (x + width < 0 || x > Math.min(x1, size.width)) continue;
      ctx.fillRect(Math.round(x), MARGIN + (1 - (note.note - low) / (high - low)) * (height - mark), width, mark);
    }
  }

  private drawWaveform(ctx: CanvasRenderingContext2D, clip: Clip, x0: number, x1: number, colors: SourceColors, size: { width: number; height: number }, volume: number): void {
    const processed = isProcessed(clip);
    const audio = processed ? this.processed.ready(clip) : this.library.ready(clip.sourceId);
    if (!audio) return;
    const { buffer, peaks } = audio;
    const data = buffer.getChannelData(0);
    // a rendered source runs at the speed of the clip
    const offset = processed ? clip.offset / clipRate(clip) : clip.offset;
    const mid = size.height / 2;
    const scale = mid - MARGIN;
    const samplesPerPx = buffer.sampleRate / this.timeline.pxPerSec();
    const base = ctx.globalAlpha;
    // see-through: the waveforms under it still show
    ctx.globalAlpha = base * 0.7;
    ctx.fillStyle = colors.waveform;
    for (let x = Math.max(0, Math.floor(x0)); x < Math.min(size.width, x1); x++) {
      const from = Math.max(0, offset * buffer.sampleRate + (x - x0) * samplesPerPx);
      const to = Math.min(data.length, Math.max(from + 1, from + samplesPerPx));
      if (to <= from) break;
      const [lo, hi] = rangePeak(data, peaks[0], from, to);
      const gain = volume * clipGainAt(clip, this.timeline.xToTime(x));
      const y0 = mid - Math.min(1, hi * gain) * scale;
      const y1 = mid - Math.max(-1, lo * gain) * scale;
      ctx.fillRect(x, y0, 1, Math.max(1, y1 - y0));
    }
    ctx.globalAlpha = base;
  }
}
