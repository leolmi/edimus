import { Injectable, isDevMode } from '@angular/core';
import { filesystem, os } from '@neutralinojs/lib';
import {
  KIT_FILE,
  isKitFileName,
  isKitFolderName,
  kitEntry,
  listBuiltinKits,
  readBuiltinFile,
} from '../../app/core/instruments/kit-files';
import { KitEntry, KitFile, KitFolder, KitStore } from '../../app/core/platform/kit-store.port';
import { appPath, nativePath } from './app-paths';

const slashes = (path: string) => path.replaceAll('\\', '/');

/** Sub-folders of a folder (none when it is not there). */
async function folders(path: string): Promise<string[]> {
  const entries = await filesystem.readDirectory(path).catch(() => []);
  return entries
    .filter((e) => e.type === 'DIRECTORY' && e.entry !== '.' && e.entry !== '..')
    .map((e) => e.entry);
}

/**
 * Kits of the desktop app: the shipped ones among the assets, the user ones in `kits/` beside the app (from the
 * sources `tools/kits/`, out of git, as yt-dlp); the updates of the app do not touch it.
 */
@Injectable()
export class NeutralinoKitStore extends KitStore {
  private root?: Promise<string>;

  async list(): Promise<KitEntry[]> {
    const [builtin, user] = await Promise.all([listBuiltinKits(), this.listUser()]);
    return [...builtin, ...user];
  }

  read(entry: KitEntry, file: string): Promise<ArrayBuffer> {
    if (entry.origin === 'builtin') return readBuiltinFile(entry, file);
    if (!isKitFileName(file)) return Promise.reject(new Error(`${file}: not a file of the kit`));
    return this.folder().then((root) =>
      filesystem.readBinaryFile(`${root}/${entry.instrument}/${entry.id}/${file}`),
    );
  }

  async install(
    instrument: string,
    id: string,
    files: AsyncIterable<KitFile> | Iterable<KitFile>,
  ): Promise<void> {
    if (!isKitFolderName(instrument) || !isKitFolderName(id))
      throw new Error(`${instrument}/${id}: not a kit folder`);
    const dir = `${await this.folder()}/${instrument}/${id}`;
    await filesystem.remove(dir).catch(() => undefined);
    await filesystem.createDirectory(dir);
    let description: ArrayBuffer | undefined;
    for await (const file of files) {
      if (!isKitFileName(file.name)) throw new Error(`${file.name}: not a file of the kit`);
      if (file.name === KIT_FILE) description = file.data;
      else await filesystem.writeBinaryFile(`${dir}/${file.name}`, file.data);
    }
    if (!description) throw new Error(`${instrument}/${id}: ${KIT_FILE} missing`);
    await filesystem.writeBinaryFile(`${dir}/${KIT_FILE}`, description);
  }

  async remove(entry: KitEntry): Promise<void> {
    if (entry.origin !== 'user') throw new Error(`${entry.id}: a kit of the app cannot be removed`);
    await filesystem.remove(`${await this.folder()}/${entry.instrument}/${entry.id}`);
  }

  async chooseFolder(title: string): Promise<KitFolder | null> {
    const chosen = await os.showFolderDialog(title);
    if (!chosen) return null;
    const dir = slashes(chosen).replace(/\/+$/, '');
    const entries = await filesystem.readDirectory(dir);
    return {
      name: dir.slice(dir.lastIndexOf('/') + 1),
      files: entries
        .filter((e) => e.type === 'FILE')
        .map((e) => ({ name: e.entry, read: () => filesystem.readBinaryFile(`${dir}/${e.entry}`) })),
    };
  }

  override async reveal(): Promise<void> {
    const dir = await this.folder();
    await filesystem.createDirectory(dir).catch(() => undefined);
    await os.open(nativePath(dir));
  }

  private async listUser(): Promise<KitEntry[]> {
    const root = await this.folder();
    const entries: KitEntry[] = [];
    for (const instrument of await folders(root)) {
      for (const id of await folders(`${root}/${instrument}`)) {
        const dir = `${root}/${instrument}/${id}`;
        const files = (await filesystem.readDirectory(dir).catch(() => [])).filter(
          (e) => e.type === 'FILE',
        );
        if (!files.some((f) => f.entry === KIT_FILE)) {
          // an unfinished download
          await filesystem.remove(dir).catch(() => undefined);
          continue;
        }
        let size = 0;
        for (const file of files)
          size += await filesystem.getStats(`${dir}/${file.entry}`).then(
            (s) => s.size,
            () => 0,
          );
        const text = await filesystem.readFile(`${dir}/${KIT_FILE}`).catch(() => undefined);
        entries.push(kitEntry(text, instrument, id, 'user', size));
      }
    }
    return entries;
  }

  /** Folder of the user kits (not created until a kit is written). */
  private folder(): Promise<string> {
    this.root ??= appPath().then(
      (path) => `${slashes(path)}/${isDevMode() ? 'tools/kits' : 'kits'}`,
    );
    return this.root;
  }
}
