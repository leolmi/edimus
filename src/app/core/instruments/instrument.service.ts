import { Injectable, effect, inject, signal, untracked } from '@angular/core';
import { MontageService } from '../montage/montage.service';
import { DrumKit, drumKitUrl } from './kit';

/** A kit with its samples decoded, by file name. */
export interface LoadedKit {
  kit: DrumKit;
  samples: Map<string, AudioBuffer>;
}

export type KitState = { status: 'loading' } | { status: 'ready'; loaded: LoadedKit } | { status: 'error'; error: string };

/** Files decoded at the same time while loading a kit. */
const PARALLEL = 8;

/**
 * Samples of the kits of the virtual instruments: a kit is loaded once per session, when a track of
 * the montage first uses it (public assets, the same on desktop and web).
 */
@Injectable({ providedIn: 'root' })
export class InstrumentService {
  private readonly montages = inject(MontageService);

  /** Drum kits by id. */
  readonly kits = signal<Record<string, KitState>>({});

  constructor() {
    effect(() => {
      const kits = new Set(this.montages.montage().tracks.flatMap((t) => (t.kind === 'midi' && t.instrument ? [t.instrument.kit] : [])));
      untracked(() => kits.forEach((kit) => void this.load(kit)));
    });
  }

  /** The kit with its samples, when loaded. */
  ready(kit: string): LoadedKit | undefined {
    const state = this.kits()[kit];
    return state?.status === 'ready' ? state.loaded : undefined;
  }

  /** Loads a kit (once: later calls wait for the same load); undefined when it cannot be loaded. */
  async load(id: string): Promise<LoadedKit | undefined> {
    const state = this.kits()[id];
    if (state?.status === 'ready') return state.loaded;
    if (state) return this.loading.get(id);
    const loading = this.fetchKit(id);
    this.loading.set(id, loading);
    return loading;
  }

  private readonly loading = new Map<string, Promise<LoadedKit | undefined>>();
  private readonly infos = new Map<string, Promise<DrumKit>>();

  /** The description of a kit (its kit.json) without decoding the samples; throws when missing. */
  info(id: string): Promise<DrumKit> {
    const ready = this.ready(id);
    if (ready) return Promise.resolve(ready.kit);
    let info = this.infos.get(id);
    if (!info) {
      info = fetch(drumKitUrl(id, 'kit.json')).then((r) => {
        if (!r.ok) throw new Error(`Instrument kit ${id} not found`);
        return r.json() as Promise<DrumKit>;
      });
      // a failure is retried next time
      info.catch(() => this.infos.delete(id));
      this.infos.set(id, info);
    }
    return info;
  }

  private async fetchKit(id: string): Promise<LoadedKit | undefined> {
    this.kits.update((all) => ({ ...all, [id]: { status: 'loading' } }));
    try {
      const response = await fetch(drumKitUrl(id, 'kit.json'));
      if (!response.ok) throw new Error(`kit ${id}: ${response.status}`);
      const kit = (await response.json()) as DrumKit;
      const files = [...new Set(Object.values(kit.notes).flatMap((p) => p.layers.flatMap((l) => l.samples)))];
      // decoded at the rate of the kit: the playback resamples as needed
      const decoder = new OfflineAudioContext({ numberOfChannels: 2, length: 1, sampleRate: kit.sampleRate ?? 48000 });
      const samples = new Map<string, AudioBuffer>();
      let next = 0;
      const worker = async () => {
        while (next < files.length) {
          const file = files[next++];
          const data = await fetch(drumKitUrl(id, file)).then((r) => {
            if (!r.ok) throw new Error(`${file}: ${r.status}`);
            return r.arrayBuffer();
          });
          samples.set(file, await decoder.decodeAudioData(data));
        }
      };
      await Promise.all(Array.from({ length: PARALLEL }, worker));
      const loaded = { kit, samples };
      this.kits.update((all) => ({ ...all, [id]: { status: 'ready', loaded } }));
      return loaded;
    } catch (err) {
      console.warn(`Instrument kit ${id} not available`, err);
      this.kits.update((all) => ({ ...all, [id]: { status: 'error', error: String((err as { message?: string }).message ?? err) } }));
      return undefined;
    }
  }
}
