import { Injectable } from '@angular/core';
import {
  KIT_FILE,
  isKitFileName,
  isKitFolderName,
  kitEntry,
  listBuiltinKits,
  readBuiltinFile,
} from '../../app/core/instruments/kit-files';
import { KitEntry, KitFile, KitFolder, KitStore } from '../../app/core/platform/kit-store.port';

const DIR = 'kits';

type Entries = AsyncIterable<[string, FileSystemHandle]>;

/** Handles of a folder of a kind. */
async function children<K extends FileSystemHandleKind>(
  dir: FileSystemDirectoryHandle,
  kind: K,
): Promise<[string, K extends 'file' ? FileSystemFileHandle : FileSystemDirectoryHandle][]> {
  const found: [string, never][] = [];
  for await (const [name, handle] of dir as unknown as Entries)
    if (handle.kind === kind) found.push([name, handle as never]);
  return found;
}

/** Kits of the web app: the shipped ones among the assets, the user ones in the Origin Private File System. */
@Injectable()
export class WebKitStore extends KitStore {
  private root?: Promise<FileSystemDirectoryHandle>;

  async list(): Promise<KitEntry[]> {
    const [builtin, user] = await Promise.all([listBuiltinKits(), this.listUser().catch(() => [])]);
    return [...builtin, ...user];
  }

  async read(entry: KitEntry, file: string): Promise<ArrayBuffer> {
    if (entry.origin === 'builtin') return readBuiltinFile(entry, file);
    if (!isKitFileName(file)) throw new Error(`${file}: not a file of the kit`);
    const dir = await (
      await (await this.folder()).getDirectoryHandle(entry.instrument)
    ).getDirectoryHandle(entry.id);
    return (await (await dir.getFileHandle(file)).getFile()).arrayBuffer();
  }

  async install(
    instrument: string,
    id: string,
    files: AsyncIterable<KitFile> | Iterable<KitFile>,
  ): Promise<void> {
    if (!isKitFolderName(instrument) || !isKitFolderName(id))
      throw new Error(`${instrument}/${id}: not a kit folder`);
    const type = await (await this.folder()).getDirectoryHandle(instrument, { create: true });
    await type.removeEntry(id, { recursive: true }).catch(() => undefined);
    const dir = await type.getDirectoryHandle(id, { create: true });
    const write = async (name: string, data: ArrayBuffer) => {
      const stream = await (await dir.getFileHandle(name, { create: true })).createWritable();
      await stream.write(data);
      await stream.close();
    };
    let description: ArrayBuffer | undefined;
    for await (const file of files) {
      if (!isKitFileName(file.name)) throw new Error(`${file.name}: not a file of the kit`);
      if (file.name === KIT_FILE) description = file.data;
      else await write(file.name, file.data);
    }
    if (!description) throw new Error(`${instrument}/${id}: ${KIT_FILE} missing`);
    await write(KIT_FILE, description);
  }

  async remove(entry: KitEntry): Promise<void> {
    if (entry.origin !== 'user') throw new Error(`${entry.id}: a kit of the app cannot be removed`);
    await (
      await (await this.folder()).getDirectoryHandle(entry.instrument)
    ).removeEntry(entry.id, { recursive: true });
  }

  chooseFolder(): Promise<KitFolder | null> {
    // the folder chooser of the page works in every browser; the files are read only when installed
    return new Promise((resolve) => {
      const input = document.createElement('input');
      input.type = 'file';
      input.webkitdirectory = true;
      input.onchange = () => {
        const all = [...(input.files ?? [])];
        if (!all.length) return resolve(null);
        // "<folder>/<file>": the files of the folder itself, not of its sub-folders
        const parts = (f: File) => f.webkitRelativePath.split('/');
        const own = all.filter((f) => parts(f).length === 2);
        resolve({ name: parts(all[0])[0], files: own.map((f) => ({ name: f.name, read: () => f.arrayBuffer() })) });
      };
      input.oncancel = () => resolve(null);
      input.click();
    });
  }

  private async listUser(): Promise<KitEntry[]> {
    const entries: KitEntry[] = [];
    for (const [instrument, type] of await children(await this.folder(), 'directory')) {
      for (const [id, dir] of await children(type, 'directory')) {
        const files = await Promise.all(
          (await children(dir, 'file')).map(async ([name, handle]) => ({
            name,
            file: await handle.getFile(),
          })),
        );
        const description = files.find((f) => f.name === KIT_FILE);
        if (!description) {
          // an unfinished download
          await type.removeEntry(id, { recursive: true }).catch(() => undefined);
          continue;
        }
        const size = files.reduce((sum, f) => sum + f.file.size, 0);
        entries.push(
          kitEntry(
            await description.file.text().catch(() => undefined),
            instrument,
            id,
            'user',
            size,
          ),
        );
      }
    }
    return entries;
  }

  private folder(): Promise<FileSystemDirectoryHandle> {
    this.root ??= navigator.storage
      .getDirectory()
      .then((root) => root.getDirectoryHandle(DIR, { create: true }));
    return this.root;
  }
}
