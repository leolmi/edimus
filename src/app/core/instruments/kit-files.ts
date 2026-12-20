import type { KitEntry, KitOrigin } from '../platform/kit-store.port';
import { DrumKit, validateKit } from './kit';

/** The description of a kit, in its folder; written last when a kit is installed. */
export const KIT_FILE = 'kit.json';

/** Folder of the shipped kits among the assets. */
const BUILTIN = 'instruments';

/** A file name a kit may hold: no folders, nothing hidden (a kit.json may hold anything). */
export const isKitFileName = (name: string) =>
  /^[^/\\:*?"<>|]+$/.test(name) && !name.startsWith('.');

/** A folder name of a kind or of a kit, as validateKit wants its id. */
export const isKitFolderName = (name: string) => /^[a-z0-9-]+$/.test(name);

/** The entry of a kit from the text of its kit.json (undefined: the file cannot be read). */
export function kitEntry(
  text: string | undefined,
  instrument: string,
  id: string,
  origin: KitOrigin,
  size?: number,
): KitEntry {
  let kit: unknown;
  try {
    kit = text === undefined ? undefined : JSON.parse(text);
  } catch {
    kit = undefined;
  }
  const problem = validateKit(kit, instrument, id);
  return problem
    ? { instrument, id, origin, problem, size }
    : { instrument, id, origin, kit: kit as DrumKit, size };
}

/** URL of a file of a shipped kit. */
const builtinUrl = (instrument: string, id: string, file: string) =>
  `${BUILTIN}/${encodeURIComponent(instrument)}/${encodeURIComponent(id)}/${encodeURIComponent(file)}`;

/**
 * The shipped kits, in the order of instruments/index.json (written by `npm run kits`: a served folder cannot be
 * listed), the same on desktop and web. Nothing when the index cannot be read.
 */
export async function listBuiltinKits(): Promise<KitEntry[]> {
  let index: { kits?: { instrument: string; id: string }[] };
  try {
    const response = await fetch(`${BUILTIN}/index.json`);
    if (!response.ok) throw new Error(`${response.status}`);
    index = await response.json();
  } catch (err) {
    console.warn('List of the instrument kits not available', err);
    return [];
  }
  const kits = Array.isArray(index.kits)
    ? index.kits.filter(
        (k) => isKitFolderName(String(k?.instrument)) && isKitFolderName(String(k?.id)),
      )
    : [];
  return Promise.all(
    kits.map(async ({ instrument, id }) => {
      const text = await fetch(builtinUrl(instrument, id, KIT_FILE)).then(
        (r) => (r.ok ? r.text() : undefined),
        () => undefined,
      );
      return kitEntry(text, instrument, id, 'builtin');
    }),
  );
}

/** A file of a shipped kit. */
export async function readBuiltinFile(entry: KitEntry, file: string): Promise<ArrayBuffer> {
  const response = await fetch(builtinUrl(entry.instrument, entry.id, file));
  if (!response.ok) throw new Error(`${file}: ${response.status}`);
  return response.arrayBuffer();
}
