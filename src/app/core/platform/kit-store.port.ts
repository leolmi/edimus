import type { DrumKit, KitProblem } from '../instruments/kit';

/** Where a kit comes from: shipped with the app or in the folder of the user kits. */
export type KitOrigin = 'builtin' | 'user';

/** A kit found by `KitStore.list`: a usable one has `kit`, one that cannot be used has `problem`. */
export interface KitEntry {
  /** Names of its folders, `<instrument>/<id>/`. */
  instrument: string;
  id: string;
  origin: KitOrigin;
  kit?: DrumKit;
  problem?: KitProblem;
  /** Bytes of its files (user kits). */
  size?: number;
}

/** A file of a kit to install. */
export interface KitFile {
  name: string;
  data: ArrayBuffer;
}

/** A folder chosen by the user to add as a kit: its name and its files (not the sub-folders), read when needed. */
export interface KitFolder {
  name: string;
  files: { name: string; read(): Promise<ArrayBuffer> }[];
}

/**
 * Kits of the virtual instruments: the ones shipped with the app (assets listed in instruments/index.json) and
 * the ones of the user (folder `kits/` beside the app, `tools/kits/` from the sources; the Origin Private File
 * System in the browser), both as `<instrument>/<id>/kit.json` with the sample files beside it.
 */
export abstract class KitStore {
  /** Every kit found, checked (`validateKit`); a user folder without kit.json, an unfinished download, is removed. */
  abstract list(): Promise<KitEntry[]>;
  /** A file of a kit. */
  abstract read(entry: KitEntry, file: string): Promise<ArrayBuffer>;
  /** Writes a user kit, replacing one with the same folder; kit.json last, so a failure leaves no kit. */
  abstract install(
    instrument: string,
    id: string,
    files: AsyncIterable<KitFile> | Iterable<KitFile>,
  ): Promise<void>;
  /** Removes a user kit (a shipped one cannot be removed). */
  abstract remove(entry: KitEntry): Promise<void>;
  /** A folder chosen by the user, to add as a kit (null when cancelled); checked and installed by KitRegistryService. */
  abstract chooseFolder(title: string): Promise<KitFolder | null>;
  /** Opens the folder of the user kits in the file manager, where the platform has one. */
  reveal?(): Promise<void>;
}
