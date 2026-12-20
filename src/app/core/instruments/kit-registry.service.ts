import { Injectable, computed, inject, signal } from '@angular/core';
import type { Instrument, InstrumentType } from '../montage/montage.model';
import { KitEntry, KitStore } from '../platform/kit-store.port';
import { SettingsService } from '../settings.service';
import { DEFAULT_KITS, DrumKit, KitProblem, validateKit } from './kit';
import { KIT_FILE, isKitFileName } from './kit-files';

/** A usable kit (one with its kit.json read). */
export type AvailableKit = KitEntry & { kit: DrumKit };

/** Compares two x.y.z versions (missing or odd parts count as 0). */
export function compareVersions(a: string, b: string): number {
  const parts = (v: string) =>
    String(v ?? '')
      .split('.')
      .map((n) => Number.parseInt(n, 10) || 0);
  const [pa, pb] = [parts(a), parts(b)];
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const d = (pa[i] ?? 0) - (pb[i] ?? 0);
    if (d) return d;
  }
  return 0;
}

/**
 * The kits the app can play, from `KitStore`: filled at startup and again by `refresh` (a kit added, downloaded
 * or removed). The default kit of each kind is shipped with the app, so it is always there.
 */
@Injectable({ providedIn: 'root' })
export class KitRegistryService {
  private readonly store = inject(KitStore);
  private readonly settings = inject(SettingsService);

  /** Every kit found, the ones that cannot be used included. */
  readonly entries = signal<KitEntry[]>([]);
  /** The first listing is done: before it no kit is known to be missing. */
  readonly loaded = signal(false);

  private readonly first: Promise<void>;

  constructor() {
    this.first = this.refresh();
  }

  /** Waits for the first listing. */
  whenLoaded(): Promise<void> {
    return this.first;
  }

  /** Lists the kits again. */
  async refresh(): Promise<void> {
    try {
      this.entries.set(await this.store.list());
    } catch (err) {
      console.warn('Instrument kits not listed', err);
    }
    this.loaded.set(true);
  }

  /**
   * One usable kit per id: the highest version, the shipped one on the same version (so an update of a shipped
   * kit does not touch the folder of the app). Shipped kits in the order of instruments/index.json, then the
   * user ones by name; an updated shipped kit keeps its place.
   */
  readonly available = computed(() => {
    const usable = this.entries().filter((e): e is AvailableKit => !!e.kit);
    const builtin = usable.filter((e) => e.origin === 'builtin');
    const user = usable
      .filter((e) => e.origin === 'user')
      .sort((a, b) => this.label(a.kit).localeCompare(this.label(b.kit)));
    const byId = new Map<string, AvailableKit>();
    for (const entry of [...builtin, ...user]) {
      const held = byId.get(entry.id);
      if (!held) byId.set(entry.id, entry);
      else if (compareVersions(entry.kit.version, held.kit.version) > 0) byId.set(entry.id, entry);
    }
    // a Map keeps the place of the first key set
    return [...byId.values()];
  });

  /** Usable kits of a kind of instrument, in the order of the menus. */
  kits(type: InstrumentType): AvailableKit[] {
    return this.available().filter((e) => e.instrument === type);
  }

  /** The usable kit with an id. */
  entry(id: string): AvailableKit | undefined {
    return this.available().find((e) => e.id === id);
  }

  /** Whether a kit of a kind is installed. */
  has(type: InstrumentType, id: string): boolean {
    return this.entry(id)?.instrument === type;
  }

  /** The kit of an instrument is not installed (false until the kits are listed). */
  missing(instrument: Instrument): boolean {
    return this.loaded() && !this.has(instrument.type, instrument.kit);
  }

  /** The kit that plays an instrument: its own, else, when it is not installed, the default of its kind. */
  played(instrument: Instrument): string {
    return this.missing(instrument) ? DEFAULT_KITS[instrument.type] : instrument.kit;
  }

  /**
   * Copies a folder chosen by the user into the user kits, once its kit.json is checked (the folder may be named
   * otherwise: the kit goes in `<instrument>/<id>/` of its kit.json). Null when cancelled.
   */
  async addFromFolder(title: string): Promise<{ added: AvailableKit } | { problem: KitProblem } | null> {
    const folder = await this.store.chooseFolder(title);
    if (!folder) return null;
    const description = folder.files.find((f) => f.name === KIT_FILE);
    let kit: Partial<DrumKit> | undefined;
    try {
      kit = description ? JSON.parse(new TextDecoder().decode(await description.read())) : undefined;
    } catch {
      kit = undefined;
    }
    if (!kit || typeof kit !== 'object') return { problem: 'json' };
    const instrument = String(kit.instrument ?? 'drums');
    const problem = validateKit(kit, instrument, String(kit.id));
    if (problem) return { problem };
    const files = folder.files.filter((f) => isKitFileName(f.name));
    await this.store.install(
      instrument,
      kit.id!,
      (async function* () {
        for (const file of files) yield { name: file.name, data: await file.read() };
      })(),
    );
    await this.refresh();
    const added = this.entries().find((e): e is AvailableKit => e.origin === 'user' && e.id === kit.id && !!e.kit);
    return added ? { added } : { problem: 'json' };
  }

  /** Removes a user kit and lists the kits again. */
  async remove(entry: KitEntry): Promise<void> {
    await this.store.remove(entry);
    await this.refresh();
  }

  /** The folder of the user kits in the file manager, where the platform has one. */
  readonly canReveal = !!this.store.reveal;
  reveal(): Promise<void> {
    return this.store.reveal?.() ?? Promise.resolve();
  }

  /** A file of a kit (its LICENSE, for Info and licenses). */
  read(entry: KitEntry, file: string): Promise<ArrayBuffer> {
    return this.store.read(entry, file);
  }

  /** Name of a kit in the language of the app. */
  label(kit: DrumKit): string {
    return kit.label?.[this.settings.language()] || kit.name || kit.id;
  }

  /** One line about a kit in the language of the app. */
  summary(kit: DrumKit): string {
    return kit.summary?.[this.settings.language()] || kit.description || '';
  }
}
