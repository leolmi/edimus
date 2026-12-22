import { Injectable, effect, inject, signal, untracked } from '@angular/core';
import type { Instrument } from '../montage/montage.model';
import { MontageService } from '../montage/montage.service';
import { KitStore } from '../platform/kit-store.port';
import { DrumKit, joinLoop } from './kit';
import { KitRegistryService } from './kit-registry.service';

/** A kit with its samples decoded, by file name. */
export interface LoadedKit {
  kit: DrumKit;
  samples: Map<string, AudioBuffer>;
}

export type KitState = { status: 'loading' } | { status: 'ready'; loaded: LoadedKit } | { status: 'error'; error: string };

/** Files decoded at the same time while loading a kit. */
const PARALLEL = 8;

/** A kit by id, or the kit that plays an instrument (the default of its kind when its own is not installed). */
export type KitRef = string | Instrument;

/**
 * Samples of the kits of the virtual instruments: a kit is loaded once per session, when a track of
 * the montage first uses it (files read through `KitStore`, shipped or of the user).
 */
@Injectable({ providedIn: 'root' })
export class InstrumentService {
  private readonly montages = inject(MontageService);
  private readonly registry = inject(KitRegistryService);
  private readonly store = inject(KitStore);

  /** Kits by id. */
  readonly kits = signal<Record<string, KitState>>({});

  constructor() {
    effect(() => {
      const kits = new Set(this.montages.montage().tracks.flatMap((t) => (t.kind === 'midi' && t.instrument ? [this.resolve(t.instrument)] : [])));
      untracked(() => kits.forEach((kit) => void this.load(kit)));
    });
    // a kit updated, replaced or removed: loaded again when used
    effect(() => {
      const available = this.registry.available();
      untracked(() => {
        const stale = [...this.versions].filter(([id, version]) => {
          const entry = available.find((e) => e.id === id);
          return !entry || `${entry.origin}@${entry.kit.version}` !== version;
        });
        if (!stale.length) return;
        for (const [id] of stale) {
          this.versions.delete(id);
          this.loading.delete(id);
        }
        this.kits.update((all) => Object.fromEntries(Object.entries(all).filter(([id]) => !stale.some(([s]) => s === id))));
      });
    });
  }

  /** Id of the kit a reference plays. */
  resolve(ref: KitRef): string {
    return typeof ref === 'string' ? ref : this.registry.played(ref);
  }

  /** The kit with its samples, when loaded. */
  ready(ref: KitRef): LoadedKit | undefined {
    const state = this.kits()[this.resolve(ref)];
    return state?.status === 'ready' ? state.loaded : undefined;
  }

  /** Loads a kit (once: later calls wait for the same load); undefined when it cannot be loaded. */
  async load(ref: KitRef): Promise<LoadedKit | undefined> {
    const id = this.resolve(ref);
    const state = this.kits()[id];
    if (state?.status === 'ready') return state.loaded;
    if (state) return this.loading.get(id);
    const loading = this.fetchKit(id);
    this.loading.set(id, loading);
    return loading;
  }

  private readonly loading = new Map<string, Promise<LoadedKit | undefined>>();
  /** Origin and version of the loaded kits, by id. */
  private readonly versions = new Map<string, string>();

  /** The description of a kit (its kit.json) without decoding the samples; throws when it is not installed. */
  async info(ref: KitRef): Promise<DrumKit> {
    await this.registry.whenLoaded();
    const id = this.resolve(ref);
    const entry = this.registry.entry(id);
    if (!entry) throw new Error(`Instrument kit ${id} not installed`);
    return entry.kit;
  }

  private async fetchKit(id: string): Promise<LoadedKit | undefined> {
    this.kits.update((all) => ({ ...all, [id]: { status: 'loading' } }));
    try {
      await this.registry.whenLoaded();
      const entry = this.registry.entry(id);
      if (!entry) {
        // asked before the kits were listed: its tracks play the default kit, nothing failed
        this.loading.delete(id);
        this.kits.update(({ [id]: _, ...rest }) => rest);
        return undefined;
      }
      const kit = entry.kit;
      this.versions.set(id, `${entry.origin}@${kit.version}`);
      const files = [...new Set(Object.values(kit.notes).flatMap((p) => p.layers.flatMap((l) => l.samples)))];
      // decoded at the rate of the kit: the playback resamples as needed
      const decoder = new OfflineAudioContext({ numberOfChannels: 2, length: 1, sampleRate: kit.sampleRate ?? 48000 });
      const loops = new Map(Object.values(kit.notes).flatMap((p) => p.layers.flatMap((l) => (l.loop ? l.samples.map((s) => [s, l.loop!] as const) : []))));
      const samples = new Map<string, AudioBuffer>();
      const failed: string[] = [];
      let next = 0;
      const worker = async () => {
        while (next < files.length) {
          const file = files[next++];
          try {
            const buffer = await decoder.decodeAudioData(await this.store.read(entry, file));
            const loop = loops.get(file);
            if (loop) for (let c = 0; c < buffer.numberOfChannels; c++) joinLoop(buffer.getChannelData(c), buffer.sampleRate, loop);
            samples.set(file, buffer);
          } catch {
            // only its layer is silent
            failed.push(file);
          }
        }
      };
      await Promise.all(Array.from({ length: PARALLEL }, worker));
      if (failed.length) console.warn(`Instrument kit ${id}: ${failed.length} sample files missing or unreadable`, failed);
      if (!samples.size) throw new Error(`kit ${id}: no sample file could be read`);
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
