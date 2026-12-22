import { Injectable, inject, signal } from '@angular/core';
import { KitStore } from '../platform/kit-store.port';
import { SettingsService } from '../settings.service';
import { DEFAULT_KITS, KIT_FORMAT } from './kit';
import { isKitFileName, isKitFolderName } from './kit-files';
import { KitRegistryService, compareVersions } from './kit-registry.service';

/** Branch of the repository the catalog is read from. */
const BRANCH = 'master';
/** The catalog in the repository, written by `npm run kits`. */
const CATALOG = 'kits/catalog.json';

/** A file of a kit of the catalog. */
export interface CatalogFile {
  name: string;
  size: number;
  sha256: string;
}

/** A kit of kits/catalog.json. */
export interface CatalogKit {
  id: string;
  version: string;
  instrument: string;
  format: number;
  label?: { it: string; en: string };
  summary?: { it: string; en: string };
  license?: string;
  source?: string;
  url?: string;
  /** Folder in the repository. */
  path: string;
  /** A short phrase to hear before downloading the kit, apart from its files. */
  preview?: { path: string; size: number; sha256: string };
  /** kit.json included. */
  files: CatalogFile[];
}

/** A kit of the catalog compared to the installed ones: to install, newer than the installed one, installed, too new for the app. */
export type CatalogStatus = 'install' | 'update' | 'installed' | 'newer';

/** A download under way. */
export interface KitDownload {
  /** Kit being downloaded. */
  id: string;
  /** Bytes downloaded and to download, of all the kits asked. */
  done: number;
  total: number;
}

/** Outcome of a download: the kits installed, the error that stopped it, whether it was cancelled. */
export interface DownloadResult {
  installed: string[];
  error?: string;
  cancelled?: boolean;
}

const errorMessage = (err: unknown) => String((err as { message?: string })?.message ?? err);
const isAbort = (err: unknown) => (err as { name?: string })?.name === 'AbortError';

/** Hex sha256 of some bytes. */
async function sha256(data: ArrayBuffer): Promise<string> {
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', data));
  return Array.from(digest, (b) => b.toString(16).padStart(2, '0')).join('');
}

/** The well-formed kits of a catalog (a kit with odd folders or file names is left out). */
function catalogKits(json: unknown): CatalogKit[] {
  const kits = (json as { kits?: unknown })?.kits;
  if (!Array.isArray(kits)) throw new Error('catalog without kits');
  return kits.filter(
    (k): k is CatalogKit =>
      !!k &&
      isKitFolderName(String(k.id)) &&
      isKitFolderName(String(k.instrument)) &&
      typeof k.version === 'string' &&
      typeof k.path === 'string' &&
      Array.isArray(k.files) &&
      k.files.every((f: CatalogFile) => isKitFileName(String(f?.name)) && Number.isInteger(f.size) && /^[0-9a-f]{64}$/.test(String(f.sha256))),
  );
}

/**
 * The kits of the catalog of the repository (setting `updateRepo`), read only when the user asks (Instruments
 * window, Download of a missing kit), and their download: file by file from raw.githubusercontent.com, which answers
 * with CORS (the same code on desktop and web), each checked against its size and sha256, then written by
 * `KitStore.install` with kit.json last, so a failed or cancelled download leaves no kit.
 */
@Injectable({ providedIn: 'root' })
export class KitCatalogService {
  private readonly store = inject(KitStore);
  private readonly registry = inject(KitRegistryService);
  private readonly settings = inject(SettingsService);

  /** The catalog, once read. */
  readonly kits = signal<CatalogKit[] | null>(null);
  readonly loading = signal(false);
  /** Why the catalog could not be read. */
  readonly error = signal<string | null>(null);
  /** The download under way. */
  readonly progress = signal<KitDownload | null>(null);

  private abort?: AbortController;
  private reading?: Promise<CatalogKit[] | null>;

  private url(path: string): string {
    const encoded = path.split('/').map(encodeURIComponent).join('/');
    return `https://raw.githubusercontent.com/${this.settings.updateRepo()}/${BRANCH}/${encoded}`;
  }

  /** Reads the catalog (again); null when it cannot be read (`error` says why). */
  load(): Promise<CatalogKit[] | null> {
    this.reading ??= (async () => {
      this.loading.set(true);
      this.error.set(null);
      try {
        const response = await fetch(this.url(CATALOG), { cache: 'no-cache', signal: AbortSignal.timeout(20000) });
        if (!response.ok) throw new Error(`${CATALOG}: ${response.status}`);
        const kits = catalogKits(await response.json());
        this.kits.set(kits);
        return kits;
      } catch (err) {
        this.error.set(errorMessage(err));
        return null;
      } finally {
        this.loading.set(false);
        this.reading = undefined;
      }
    })();
    return this.reading;
  }

  /** The kit of the catalog with an id. */
  find(id: string): CatalogKit | undefined {
    return this.kits()?.find((k) => k.id === id);
  }

  /** A kit of the catalog compared to the installed ones. */
  status(kit: CatalogKit): CatalogStatus {
    if (kit.format > KIT_FORMAT || !Object.hasOwn(DEFAULT_KITS, kit.instrument)) return 'newer';
    const installed = this.registry.entry(kit.id);
    if (!installed) return 'install';
    return compareVersions(kit.version, installed.kit.version) > 0 ? 'update' : 'installed';
  }

  /** Bytes of a kit of the catalog. */
  size(kit: CatalogKit): number {
    return kit.files.reduce((sum, f) => sum + f.size, 0);
  }

  /** Downloads and installs kits of the catalog, one after the other, then lists the kits again. */
  async install(kits: CatalogKit[]): Promise<DownloadResult> {
    if (this.progress()) return { installed: [], error: 'a download is already under way' };
    const abort = (this.abort = new AbortController());
    const progress: KitDownload = { id: kits[0]?.id ?? '', done: 0, total: kits.reduce((sum, k) => sum + this.size(k), 0) };
    this.progress.set({ ...progress });
    const installed: string[] = [];
    try {
      for (const kit of kits) {
        progress.id = kit.id;
        this.progress.set({ ...progress });
        await this.store.install(kit.instrument, kit.id, this.files(kit, abort.signal, (bytes) => {
          progress.done += bytes;
          this.progress.set({ ...progress });
        }));
        installed.push(kit.id);
      }
      return { installed };
    } catch (err) {
      return abort.signal.aborted || isAbort(err) ? { installed, cancelled: true } : { installed, error: errorMessage(err) };
    } finally {
      this.abort = undefined;
      this.progress.set(null);
      // the folder of a download that failed has no kit.json: removed by the listing
      await this.registry.refresh();
    }
  }

  /** Stops the download under way: the kit being downloaded is not installed. */
  cancel(): void {
    this.abort?.abort();
  }

  /**
   * Downloads the kits with these ids that the catalog has (reading it first), to install or newer than the
   * installed ones; `unknown`: the ids it does not have, or has only for a newer edimus.
   */
  async installIds(ids: string[]): Promise<DownloadResult & { unknown: string[] }> {
    const catalog = await this.load();
    if (!catalog) return { installed: [], unknown: [], error: this.error() ?? undefined };
    const found = ids.map((id) => catalog.find((k) => k.id === id));
    const unknown = ids.filter((_, i) => !found[i] || this.status(found[i]!) === 'newer');
    const wanted = found.filter((k): k is CatalogKit => !!k && (this.status(k) === 'install' || this.status(k) === 'update'));
    if (!wanted.length) return { installed: [], unknown };
    return { ...(await this.install(wanted)), unknown };
  }

  /** The preview of a kit of the catalog (Ogg Opus), downloaded when asked. */
  preview(kit: CatalogKit, signal: AbortSignal): Promise<ArrayBuffer> {
    if (!kit.preview) throw new Error(`${kit.id}: no preview in the catalog`);
    return this.fetchFile(kit.preview.path, kit.preview, signal);
  }

  /** The LICENSE file of a kit of the catalog, downloaded when asked; undefined when it has none. */
  async license(kit: CatalogKit): Promise<string | undefined> {
    const file = kit.files.find((f) => f.name === 'LICENSE');
    return file && new TextDecoder().decode(await this.fetchFile(`${kit.path}/${file.name}`, file, AbortSignal.timeout(20000)));
  }

  /** A file of the repository, checked against the catalog. */
  private async fetchFile(path: string, expected: { size: number; sha256: string }, signal: AbortSignal): Promise<ArrayBuffer> {
    const response = await fetch(this.url(path), { cache: 'no-cache', signal });
    if (!response.ok) throw new Error(`${path}: ${response.status}`);
    const data = await response.arrayBuffer();
    if (data.byteLength !== expected.size || (await sha256(data)) !== expected.sha256) throw new Error(`${path}: the file is not the one of the catalog`);
    return data;
  }

  /** The files of a kit, downloaded and checked one by one. */
  private async *files(kit: CatalogKit, signal: AbortSignal, downloaded: (bytes: number) => void) {
    for (const file of kit.files) {
      const data = await this.fetchFile(`${kit.path}/${file.name}`, file, signal);
      downloaded(data.byteLength);
      yield { name: file.name, data };
    }
  }
}
