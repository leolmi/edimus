import { Injectable, computed, effect, inject, signal, untracked } from '@angular/core';
import { I18nService } from './i18n/i18n.service';
import { chartClips } from './montage/chart';
import { Montage, Track, isRouteTrack } from './montage/montage.model';
import { MontageService } from './montage/montage.service';
import { RoutePlan, planRoute, unroll } from './montage/route';
import { TimelineService } from './timeline/timeline.service';

/** How the montage is played: from the start to the end, the selected range over and over, or along a sequence (id of its track). */
export type PlayMode = 'normal' | 'loop' | (string & {});

/** What the mix plays: the montage as it is, or unrolled along a sequence. */
export interface PlayedMontage {
  montage: Montage;
  /** Where the last clip ends (s). */
  duration: number;
}

/** The sequences (tracks with a route along the sections of the structure) and the play mode, for the playback, the export and the interface. */
@Injectable({ providedIn: 'root' })
export class RouteService {
  private readonly montages = inject(MontageService);
  private readonly timeline = inject(TimelineService);
  private readonly i18n = inject(I18nService);

  readonly mode = signal<PlayMode>('normal');
  readonly tracks = computed<Track[]>(() => this.montages.montage().tracks.filter(isRouteTrack));
  /** Sections a route can go through, in time order. */
  readonly sections = computed(() => chartClips(this.montages.montage()));
  /** The sequences laid out in time, by track (the ones with no section to play are left out). */
  private readonly plans = computed(() => {
    const montage = this.montages.montage();
    return new Map(this.tracks().flatMap((t) => {
      const plan = planRoute(montage, t.id, this.timeline.duration());
      return plan ? [[t.id, plan] as const] : [];
    }));
  });
  /** The sequence being followed, null in the other modes (also when it was deleted, or has nothing to play). */
  readonly active = computed<RoutePlan | null>(() => this.plans().get(this.mode()) ?? null);

  constructor() {
    // another montage: the play mode it was saved with; then the mode chosen is the one to save (not the loop: its range is not saved).
    // One effect for both, or the mode of the montage before could overwrite the one just read
    let restored: number | null = null;
    effect(() => {
      const generation = this.montages.generation();
      const mode = this.mode();
      untracked(() => {
        if (generation !== restored) {
          restored = generation;
          this.mode.set(this.montages.playedRoute() ?? 'normal');
        } else if (mode !== 'loop') {
          this.montages.playedRoute.set(mode === 'normal' ? null : mode);
        }
      });
    });
    // the note editor open: the loop repeats its clip; closed, the mode there was before (unless changed meanwhile)
    let before: PlayMode | null = null;
    effect(() => {
      const open = !!this.timeline.midiEditorClipId();
      untracked(() => {
        if (open && before === null) {
          before = this.mode();
          this.mode.set('loop');
        } else if (!open && before !== null) {
          if (this.mode() === 'loop') this.mode.set(before);
          before = null;
        }
      });
    });
  }

  plan(trackId: string): RoutePlan | null {
    return this.plans().get(trackId) ?? null;
  }

  /** The montage as it is played along a sequence (as it is without). */
  played(plan: RoutePlan | null): PlayedMontage {
    const montage = this.montages.montage();
    if (!plan) return { montage, duration: this.timeline.duration() };
    return { montage: unroll(montage, plan, (clip) => this.timeline.clipLength(clip)), duration: plan.duration };
  }

  /** Adds a sequence with the sections once each, in order, and starts following it; returns the id of its track. */
  add(route = this.sections().map((s) => s.id), name = this.nextName()): string {
    const id = this.montages.addRouteTrack(name, route);
    if (this.tracks().some((t) => t.id === id)) this.mode.set(id);
    return id;
  }

  setRoute(trackId: string, route: string[]): void {
    this.montages.updateTrack(trackId, (t) => ({ ...t, route }));
  }

  private nextName(): string {
    const taken = new Set(this.montages.montage().tracks.map((t) => t.name));
    let n = 1;
    while (taken.has(this.i18n.t('route.track', { n }))) n++;
    return this.i18n.t('route.track', { n });
  }
}
