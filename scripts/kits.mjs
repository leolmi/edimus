// Checks the kits shipped with the app (public/instruments/<type>/<id>/kit.json) and writes
// public/instruments/index.json, the list the app reads: a browser cannot list a served folder.
// Order: by kind of instrument, the default kit first, then the others by name.
// Runs src/app/core/instruments/kit.ts as is (Node strips the types): the app and the build check the same way.
import { existsSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { DEFAULT_KITS, KIT_FORMAT, validateKit } from '../src/app/core/instruments/kit.ts';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const dir = join(root, 'public/instruments');
const isDir = (path) => existsSync(path) && statSync(path).isDirectory();

const errors = [];
const kits = [];
for (const type of readdirSync(dir).filter((name) => isDir(join(dir, name)))) {
  for (const id of readdirSync(join(dir, type)).filter((name) => isDir(join(dir, type, name)))) {
    const folder = join(dir, type, id);
    let kit;
    try {
      kit = JSON.parse(readFileSync(join(folder, 'kit.json'), 'utf8'));
    } catch (e) {
      errors.push(`${type}/${id}: ${e.message}`);
      continue;
    }
    const problem = validateKit(kit, type, id);
    if (problem) {
      errors.push(`${type}/${id}: ${problem}`);
      continue;
    }
    // shipped kits must be complete: here, unlike in the app, the samples are checked too
    const missing = Object.values(kit.notes)
      .flatMap((piece) => piece.layers.flatMap((layer) => layer.samples))
      .filter((file) => !existsSync(join(folder, file)));
    if (missing.length) errors.push(`${type}/${id}: missing ${[...new Set(missing)].join(', ')}`);
    if (!/^\d+\.\d+\.\d+$/.test(kit.version ?? '')) errors.push(`${type}/${id}: version "${kit.version}" is not x.y.z`);
    if (!kit.label?.it || !kit.label?.en || !kit.summary?.it || !kit.summary?.en) errors.push(`${type}/${id}: label and summary need it and en`);
    kits.push({ instrument: type, id, name: kit.name });
  }
}
const types = Object.keys(DEFAULT_KITS);
for (const type of types) if (!kits.some((k) => k.instrument === type && k.id === DEFAULT_KITS[type])) errors.push(`${type}: the default kit "${DEFAULT_KITS[type]}" is missing`);
if (errors.length) {
  console.error(`invalid kits:\n  ${errors.join('\n  ')}`);
  process.exit(1);
}

kits.sort(
  (a, b) =>
    types.indexOf(a.instrument) - types.indexOf(b.instrument) ||
    Number(b.id === DEFAULT_KITS[b.instrument]) - Number(a.id === DEFAULT_KITS[a.instrument]) ||
    a.name.localeCompare(b.name),
);
const index = { format: KIT_FORMAT, kits: kits.map(({ instrument, id }) => ({ instrument, id })) };
writeFileSync(join(dir, 'index.json'), JSON.stringify(index, null, 1) + '\n');
console.log(`public/instruments/index.json: ${kits.map((k) => `${k.instrument}/${k.id}`).join(', ')}`);
