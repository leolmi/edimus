import { Injectable, effect, inject, signal, untracked } from '@angular/core';
import { PlaybackService } from '../audio/playback.service';
import { KitStore } from '../platform/kit-store.port';
import { CatalogKit, KitCatalogService } from './kit-catalog.service';
import { PREVIEW_RATE, PreviewSample, previewFiles, renderPreview } from './kit-preview';
import type { AvailableKit } from './kit-registry.service';

/** What to hear: an installed kit, or one of the catalog. */
export type PreviewSource = { installed: AvailableKit } | { catalog: CatalogKit };

/**
 * Previews of the kits (Instruments window), one at a time: a short phrase, downloaded when asked for a kit of the
 * catalog, played with the samples on this PC for an installed one (no network, and it works for the kits added too).
 */
@Injectable({ providedIn: 'root' })
export class KitPreviewService {
  private readonly playback = inject(PlaybackService);
  private readonly catalog = inject(KitCatalogService);
  private readonly store = inject(KitStore);

  /** The preview asked, by the key given to `toggle`. */
  readonly current = signal<{ key: string; loading: boolean } | null>(null);

  /** Previews already heard, by origin, id and version. */
  private readonly buffers = new Map<string, AudioBuffer>();
  private abort?: AbortController;
  private stopSound?: () => void;

  constructor() {
    // the montage starts playing (from the AI too): the preview gives way
    effect(() => {
      if (this.playback.playing()) untracked(() => this.stop());
    });
  }

  /** Starts a preview, or stops it when it is the one going; throws when it cannot be had. */
  async toggle(key: string, source: PreviewSource): Promise<void> {
    const same = this.current()?.key === key;
    this.stop();
    if (same) return;
    const abort = (this.abort = new AbortController());
    this.playback.pause();
    this.current.set({ key, loading: true });
    try {
      const buffer = await this.buffer(source, abort.signal);
      if (abort.signal.aborted) return;
      this.stopSound = this.playback.playBuffer(buffer, () => {
        if (this.abort === abort) this.stop();
      });
      this.current.set({ key, loading: false });
    } catch (err) {
      // stopped meanwhile: nothing to say
      if (abort.signal.aborted) return;
      this.stop();
      throw err;
    }
  }

  stop(): void {
    this.abort?.abort();
    this.abort = undefined;
    this.stopSound?.();
    this.stopSound = undefined;
    this.current.set(null);
  }

  private async buffer(source: PreviewSource, signal: AbortSignal): Promise<AudioBuffer> {
    const kit = 'installed' in source ? source.installed : source.catalog;
    const version = 'installed' in source ? `${source.installed.origin}@${source.installed.kit.version}` : `catalog@${source.catalog.version}`;
    const id = `${kit.id}/${version}`;
    const held = this.buffers.get(id);
    if (held) return held;
    const decoder = new OfflineAudioContext({ numberOfChannels: 2, length: 1, sampleRate: PREVIEW_RATE });
    const buffer = 'installed' in source ? await this.render(source.installed, decoder) : await decoder.decodeAudioData(await this.catalog.preview(source.catalog, signal));
    this.buffers.set(id, buffer);
    return buffer;
  }

  /** The phrase played by the samples of an installed kit; the files that cannot be read are left out. */
  private async render(entry: AvailableKit, decoder: OfflineAudioContext): Promise<AudioBuffer> {
    const samples = new Map<string, PreviewSample>();
    await Promise.all(
      previewFiles(entry.kit).map(async (file) => {
        try {
          const buffer = await decoder.decodeAudioData(await this.store.read(entry, file));
          samples.set(file, { sampleRate: buffer.sampleRate, channels: Array.from({ length: buffer.numberOfChannels }, (_, c) => buffer.getChannelData(c)) });
        } catch (err) {
          console.warn(`Preview of ${entry.id}: ${file} not read`, err);
        }
      }),
    );
    const audio = renderPreview(entry.kit, samples);
    if (!audio) throw new Error(`${entry.id}: no sample to play`);
    const buffer = new AudioBuffer({ numberOfChannels: 2, length: audio[0].length, sampleRate: PREVIEW_RATE });
    audio.forEach((data, c) => buffer.copyToChannel(data, c));
    return buffer;
  }
}
