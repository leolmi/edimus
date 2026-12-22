// Checks the kits of the repository and writes the two lists the app reads:
// - public/instruments/index.json: the kits shipped with the app (public/instruments/<type>/<id>/), since a browser
//   cannot list a served folder. Order: by kind of instrument, the default kit first, then the others by name.
// - kits/catalog.json: every kit, shipped or only downloadable (kits/<type>/<id>/), with the size and sha256 of each
//   file: the app downloads them one by one from raw.githubusercontent.com (see KitCatalogService).
// Runs src/app/core/instruments/kit.ts as is (Node strips the types): the app and the build check the same way.
import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { DEFAULT_KITS, KIT_FORMAT, validateKit } from '../src/app/core/instruments/kit.ts';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const SHIPPED = 'public/instruments';
const DOWNLOADABLE = 'kits';
/** The phrase heard before downloading a kit, in its folder but not a file of it; made by scripts/kit-previews.mjs. */
const PREVIEW = '_preview.ogg';
const isDir = (path) => existsSync(path) && statSync(path).isDirectory();
const folders = (path) => (isDir(path) ? readdirSync(path).filter((name) => isDir(join(path, name))) : []);

const errors = [];
const kits = [];
for (const base of [SHIPPED, DOWNLOADABLE]) {
  for (const type of folders(join(root, base))) {
    for (const id of folders(join(root, base, type))) {
      const path = `${base}/${type}/${id}`;
      const folder = join(root, path);
      let kit;
      try {
        kit = JSON.parse(readFileSync(join(folder, 'kit.json'), 'utf8'));
      } catch (e) {
        errors.push(`${path}: ${e.message}`);
        continue;
      }
      const problem = validateKit(kit, type, id);
      if (problem) {
        errors.push(`${path}: ${problem}`);
        continue;
      }
      // kits of the repository must be complete: here, unlike in the app, the samples are checked too
      const missing = Object.values(kit.notes)
        .flatMap((piece) => piece.layers.flatMap((layer) => layer.samples))
        .filter((file) => !existsSync(join(folder, file)));
      if (missing.length) errors.push(`${path}: missing ${[...new Set(missing)].join(', ')}`);
      if (!/^\d+\.\d+\.\d+$/.test(kit.version ?? '')) errors.push(`${path}: version "${kit.version}" is not x.y.z`);
      if (!kit.label?.it || !kit.label?.en || !kit.summary?.it || !kit.summary?.en) errors.push(`${path}: label and summary need it and en`);
      if (!kit.license) errors.push(`${path}: license missing (only kits that can be redistributed go in the catalog)`);
      if (kits.some((k) => k.id === id)) errors.push(`${path}: the id "${id}" is taken by ${kits.find((k) => k.id === id).path}`);
      if (!existsSync(join(folder, PREVIEW))) errors.push(`${path}: no ${PREVIEW} (npm run previews)`);
      kits.push({ instrument: type, id, path, kit, shipped: base === SHIPPED });
    }
  }
}
const types = Object.keys(DEFAULT_KITS);
for (const type of types)
  if (!kits.some((k) => k.shipped && k.instrument === type && k.id === DEFAULT_KITS[type])) errors.push(`${type}: the default kit "${DEFAULT_KITS[type]}" is not in ${SHIPPED}`);
if (errors.length) {
  console.error(`invalid kits:\n  ${errors.join('\n  ')}`);
  process.exit(1);
}

kits.sort(
  (a, b) =>
    types.indexOf(a.instrument) - types.indexOf(b.instrument) ||
    Number(b.id === DEFAULT_KITS[b.instrument]) - Number(a.id === DEFAULT_KITS[a.instrument]) ||
    a.kit.name.localeCompare(b.kit.name),
);

const shipped = kits.filter((k) => k.shipped);
const index = { format: KIT_FORMAT, kits: shipped.map(({ instrument, id }) => ({ instrument, id })) };
writeFileSync(join(root, SHIPPED, 'index.json'), JSON.stringify(index, null, 1) + '\n');
console.log(`${SHIPPED}/index.json: ${shipped.map((k) => `${k.instrument}/${k.id}`).join(', ')}`);

/** Size and sha256 of the bytes raw.githubusercontent.com serves: git stores text files with LF, whatever the working copy has. */
const checksum = (path) => {
  const read = readFileSync(join(root, path));
  const data = read.includes(0) ? read : Buffer.from(read.toString('latin1').replaceAll('\r\n', '\n'), 'latin1');
  return { size: data.length, sha256: createHash('sha256').update(data).digest('hex') };
};
/** Files of a kit folder (nothing hidden, no preview), kit.json last: the order they are written in when installed. */
const files = (path) =>
  readdirSync(join(root, path))
    .filter((name) => !name.startsWith('.') && name !== PREVIEW && statSync(join(root, path, name)).isFile())
    .sort((a, b) => Number(a === 'kit.json') - Number(b === 'kit.json') || a.localeCompare(b))
    .map((name) => ({ name, ...checksum(`${path}/${name}`) }));
const catalog = {
  format: 1,
  kits: kits.map(({ instrument, id, path, kit }) => ({
    id,
    version: kit.version,
    instrument,
    format: kit.format,
    label: kit.label,
    summary: kit.summary,
    license: kit.license,
    source: kit.source,
    url: kit.url,
    path,
    // apart from the files: not part of the kit
    preview: { path: `${path}/${PREVIEW}`, ...checksum(`${path}/${PREVIEW}`) },
    files: files(path),
  })),
};
writeFileSync(join(root, DOWNLOADABLE, 'catalog.json'), JSON.stringify(catalog, null, 1) + '\n');
const mb = (k) => (k.files.reduce((sum, f) => sum + f.size, 0) / 1e6).toFixed(1);
console.log(`${DOWNLOADABLE}/catalog.json: ${catalog.kits.map((k) => `${k.instrument}/${k.id} ${mb(k)} MB`).join(', ')}`);
