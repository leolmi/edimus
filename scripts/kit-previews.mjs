// Renders the previews of the kits of the repository, _preview.ogg in the folder of each: a short phrase to hear a kit before
// downloading it. The app downloads them one at a time, when asked (see KitCatalogService.preview); they are not files
// of the kits (scripts/kits.mjs lists them apart, the build of the app leaves them out), so making them again does not change the version of a kit. Then run `npm run kits`, which lists them.
//   node scripts/kit-previews.mjs [id...]     (no id: the kits without a preview; --all: every kit)
// Runs src/app/core/instruments/kit-preview.ts as is: the app plays the same phrase for the installed kits.
import { execFile } from 'node:child_process';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { registerHooks } from 'node:module';
import { availableParallelism } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

// the sources of the app import each other without the extension, which Node wants
registerHooks({ resolve: (name, context, next) => next(/^\.\.?\//.test(name) && !/\.\w+$/.test(name) ? `${name}.ts` : name, context) });
const { PREVIEW_RATE, previewFiles, renderPreview } = await import('../src/app/core/instruments/kit-preview.ts');

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const local = join(root, 'tools/ffmpeg/bin/ffmpeg.exe');
const ffmpeg = existsSync(local) ? local : 'ffmpeg';
const PREVIEW = '_preview.ogg';
const args = process.argv.slice(2);
const ids = args.filter((a) => !a.startsWith('--'));

const run = (options, input) =>
  new Promise((resolve, reject) => {
    const child = execFile(ffmpeg, ['-v', 'error', ...options], { encoding: 'buffer', maxBuffer: 1 << 30 }, (err, stdout) => (err ? reject(err) : resolve(stdout)));
    child.stdin.on('error', () => undefined);
    child.stdin.end(input);
  });

async function decode(path) {
  const raw = await run(['-i', path, '-f', 'f32le', '-ac', '2', '-ar', String(PREVIEW_RATE), '-']);
  const n = Math.floor(raw.length / 8);
  const channels = [new Float32Array(n), new Float32Array(n)];
  for (let i = 0; i < n; i++) for (let c = 0; c < 2; c++) channels[c][i] = raw.readFloatLE((i * 2 + c) * 4);
  return { sampleRate: PREVIEW_RATE, channels };
}

const subfolders = (path) => readdirSync(path, { withFileTypes: true }).filter((e) => e.isDirectory()).map((e) => e.name);
const folders = ['public/instruments', 'kits'].flatMap((base) =>
  subfolders(join(root, base)).flatMap((type) => subfolders(join(root, base, type)).map((id) => ({ id, folder: join(root, base, type, id) }))),
);
const unknown = ids.filter((id) => !folders.some((f) => f.id === id));
if (unknown.length) {
  console.error(`no such kit: ${unknown.join(', ')}`);
  process.exit(1);
}
const wanted = folders.filter(({ id, folder }) => (ids.length ? ids.includes(id) : args.includes('--all') || !existsSync(join(folder, PREVIEW))));

async function make({ id, folder }) {
  const kit = JSON.parse(readFileSync(join(folder, 'kit.json'), 'utf8'));
  const samples = new Map();
  for (const file of previewFiles(kit)) samples.set(file, await decode(join(folder, file)));
  const audio = renderPreview(kit, samples);
  if (!audio) throw new Error(`${id}: nothing to play`);
  const [left, right] = audio;
  const pcm = Buffer.alloc(left.length * 8);
  let sum = 0;
  let peak = 0;
  for (let i = 0; i < left.length; i++) {
    pcm.writeFloatLE(left[i], i * 8);
    pcm.writeFloatLE(right[i], i * 8 + 4);
    sum += left[i] ** 2 + right[i] ** 2;
    peak = Math.max(peak, Math.abs(left[i]), Math.abs(right[i]));
  }
  // bitexact: the same phrase gives the same file, hence the same sha256
  await run(['-y', '-f', 'f32le', '-ar', String(PREVIEW_RATE), '-ac', '2', '-i', '-', '-map_metadata', '-1', '-fflags', '+bitexact', '-flags:a', '+bitexact', '-c:a', 'libopus', '-b:a', '96k', join(folder, PREVIEW)], pcm);
  const db = (x) => (20 * Math.log10(x)).toFixed(1);
  console.log(`${id}: ${(left.length / PREVIEW_RATE).toFixed(1)} s, rms ${db(Math.sqrt(sum / (2 * left.length)))} dB, peak ${db(peak)} dB, ${samples.size} samples`);
}
const queue = [...wanted];
await Promise.all(Array.from({ length: Math.min(8, availableParallelism()) }, async () => {
  while (queue.length) await make(queue.shift());
}));
console.log(wanted.length ? 'now: npm run kits' : 'every kit has its preview');
