import { Injectable, inject } from '@angular/core';
import { MontageService } from '../montage/montage.service';
import { CountBeat, countInBeats } from '../timeline/beat-snap';
import { TimelineService } from '../timeline/timeline.service';
import { plainCountIn } from './metronome';
import { TempoService } from './tempo.service';

/** The bar of metronome before the playback or a recording. */
@Injectable({ providedIn: 'root' })
export class CountInService {
  private readonly montages = inject(MontageService);
  private readonly timeline = inject(TimelineService);
  private readonly tempos = inject(TempoService);

  /** The bar of beats leading into a time of the montage, in its tempo there (a plain 4 when it has none). */
  beats(time: number): CountBeat[] {
    const beats = countInBeats(this.montages.montage(), time, {
      tempoOf: (sourceId) => this.tempos.sourceTempo(sourceId),
      length: (clip) => this.timeline.clipLength(clip),
    });
    return beats ?? plainCountIn(time);
  }
}
