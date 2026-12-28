import { Zippable, strFromU8, strToU8, unzipSync, zipSync } from 'fflate';
import type { FileSystemPort } from '../platform/file-system.port';
import { type EnvelopePoint, MAX_GAIN } from './envelope';
import { sanitizeEffects } from '../effects/effects';
import { fileFingerprint } from './fingerprint';
import { sanitizeChartClip } from './chart';
import { sanitizeMidiClip } from './midi';
import { normalizeKey } from './keys';
import { INSTRUMENT_TYPES, ChartClip, InstrumentType, LEAD_SHEET_PARTS, LeadSheet, MONTAGE_VERSION, MidiClip, Montage, Track, TrackGroup, audioClips, withMaster, dirName, fileName, isBundleFile, isChartTrack, isRouteTrack, toSource } from './montage.model';
import { defaultInstrument } from '../instruments/kit';
import { sanitizeSound } from '../instruments/sound';

/** Track of a version 1 montage: one volume envelope over the timeline. */
type TrackV1 = Track & { envelope?: EnvelopePoint[] };

/**
 * Version 1 → 2: the envelope of a track becomes the envelope of each of its clips, mapped to
 * source time (same gain at every instant, curves included: the mapping is linear).
 */
function upgradeV1(montage: Montage): Montage {
  return {
    ...montage,
    version: MONTAGE_VERSION,
    tracks: montage.tracks.map((track) => {
      const { envelope, ...rest } = track as TrackV1;
      if (!envelope?.length) return rest;
      return {
        ...rest,
        clips: audioClips(rest).map((clip) => ({ ...clip, envelope: envelope.map((p) => ({ ...p, time: toSource(clip, p.time) })) })),
      };
    }),
  };
}

/** Name of the montage inside a bundle. */
const BUNDLE_MONTAGE = 'montage.edimus';

/** A montage saved by a newer edimus: its format cannot be read without losing what it adds. */
export class NewerMontageError extends Error {
  constructor(
    readonly version: number,
    path: string,
  ) {
    super(`Montage format ${version} is newer than this edimus (${MONTAGE_VERSION}): ${path}`);
  }
}

/** A montage as read, with the format version of its file (older than `MONTAGE_VERSION` when it was upgraded). */
export interface ReadMontage {
  montage: Montage;
  fileVersion: number;
}

function parseMontage(text: string, path: string): ReadMontage {
  let montage = JSON.parse(text) as Montage;
  if (!Array.isArray(montage.tracks) || !Array.isArray(montage.sources)) throw new Error(`Unsupported montage format: ${path}`);
  const fileVersion = montage.version;
  if (typeof fileVersion === 'number' && fileVersion > MONTAGE_VERSION) throw new NewerMontageError(fileVersion, path);
  if (montage.version === 1) montage = upgradeV1(montage);
  // 2 → 3 only adds the effects, 3 → 4 the markers, 4 → 5 the track inputs, 5 → 6 the MIDI tracks, 6 → 7 the structure,
  // 7 → 8 the piano and its pedal, 8 → 9 the trumpet (the versions before would play them with the drums),
  // 9 → 10 the sequences, 10 → 11 the takes (the versions before would play them all), 11 → 12 the master channel,
  // 12 → 13 the muted clips (the versions before would play them), 13 → 14 the trombone and the sax (the versions before
  // would play them with the drums), 14 → 15 the lead sheet and the key of the sections (the versions before would lose
  // them), 15 → 16 the groups of clips (the versions before would lose them),
  // 16 → 17 the parametric equalizer, 17 → 18 the sound of the instruments (the versions before would drop them),
  // 18 → 19 the groups of tracks (the versions before would not hear their mute, solo and volume): nothing to convert
  if (montage.version >= 2 && montage.version < MONTAGE_VERSION) montage = { ...montage, version: MONTAGE_VERSION };
  if (montage.version !== MONTAGE_VERSION) throw new Error(`Unsupported montage format: ${path}`);
  return { montage: withValidTrackGroups(withValidLeadSheet(withValidTitle(withValidMarkers(withValidChart(withValidEffects(withValidMidi(montage))))))), fileVersion };
}

/** The title as a text with something in it, or none. */
function withValidTitle(montage: Montage): Montage {
  const { title, ...rest } = montage;
  const valid = typeof title === 'string' ? title.trim() : '';
  return valid ? { ...rest, title: valid } : rest;
}

/** The choices for the lead sheet with texts and known parts only. */
function withValidLeadSheet(montage: Montage): Montage {
  const { leadSheet, ...rest } = montage;
  if (!leadSheet || typeof leadSheet !== 'object') return rest;
  const text = (value: unknown) => (typeof value === 'string' && value.trim() ? value.trim() : undefined);
  const sheets = (Array.isArray(leadSheet.sheets) ? leadSheet.sheets : []).flatMap((item) => {
    const trackId = text(item?.trackId);
    return LEAD_SHEET_PARTS.includes(item?.part) ? [{ ...(trackId ? { trackId } : {}), part: item.part }] : [];
  });
  const valid: LeadSheet = { sheets };
  for (const field of ['composer', 'style', 'routeTrackId'] as const) {
    const value = text(leadSheet[field]);
    if (value) valid[field] = value;
  }
  const key = normalizeKey(text(leadSheet.key) ?? '');
  if (key) valid.key = key;
  return { ...rest, leadSheet: valid };
}

/** Groups of tracks with an id and a name, and values in range (who is in them is checked by `normalizeTrackGroups`). */
function withValidTrackGroups(montage: Montage): Montage {
  const { trackGroups, closedGroups, ...rest } = montage;
  const groups = (Array.isArray(trackGroups) ? trackGroups : []).flatMap((g): TrackGroup[] => {
    if (typeof g?.id !== 'string' || !g.id) return [];
    const volume = typeof g.volume === 'number' && Number.isFinite(g.volume) ? Math.max(0, Math.min(MAX_GAIN, g.volume)) : undefined;
    return [{ id: g.id, name: typeof g.name === 'string' ? g.name : '', ...(g.muted ? { muted: true } : {}), ...(g.solo ? { solo: true } : {}), ...(volume !== undefined ? { volume } : {}) }];
  });
  const closed = (Array.isArray(closedGroups) ? closedGroups : []).filter((id) => groups.some((g) => g.id === id));
  return { ...rest, ...(groups.length ? { trackGroups: groups } : {}), ...(closed.length ? { closedGroups: closed } : {}) };
}

/** Markers with a time and a name only (a hand-edited file may hold anything). */
function withValidMarkers(montage: Montage): Montage {
  const { markers, ...rest } = montage;
  const valid = Array.isArray(markers)
    ? markers.filter((m) => typeof m?.time === 'number' && m.time >= 0 && typeof m.name === 'string').map((m) => ({ id: String(m.id ?? crypto.randomUUID()), time: m.time, name: m.name }))
    : [];
  return valid.length ? { ...rest, markers: valid } : rest;
}

/**
 * MIDI tracks with an instrument and only valid MIDI clips (notes sorted, one per beat and note, inside the
 * clip); audio tracks with audio clips only.
 */
function withValidMidi(montage: Montage): Montage {
  return {
    ...montage,
    tracks: montage.tracks.map((track): Track => {
      // see withValidChart
      if (isChartTrack(track)) return track;
      // nothing about sound; a section no longer there is left out by whoever reads the route
      if (isRouteTrack(track)) {
        const route = Array.isArray(track.route) ? track.route.filter((id) => typeof id === 'string') : [];
        return { id: track.id, name: track.name, kind: 'route', route, clips: [] };
      }
      if (track.kind !== 'midi') {
        const rest = { ...track, clips: audioClips(track) };
        delete rest.kind;
        delete rest.instrument;
        return rest;
      }
      const type = INSTRUMENT_TYPES.includes(track.instrument?.type as InstrumentType) ? track.instrument!.type : 'drums';
      // a kit not installed stays written (its track plays the default kit), so saving does not lose it
      const kit = track.instrument?.kit;
      const sound = sanitizeSound(track.instrument?.sound);
      const instrument = { ...(typeof kit === 'string' && /^[a-z0-9-]+$/.test(kit) ? { type, kit } : defaultInstrument(type)), ...(sound ? { sound } : {}) };
      const clips = track.clips.map(sanitizeMidiClip).filter((c): c is MidiClip => c !== null);
      return { ...track, instrument, clips };
    }),
  };
}

/** One structure track at most (where the first one is), with valid sections only and nothing about sound. */
function withValidChart(montage: Montage): Montage {
  const charts = montage.tracks.filter(isChartTrack);
  if (!charts.length) return montage;
  const clips = charts.flatMap((t) => t.clips.map(sanitizeChartClip)).filter((c): c is ChartClip => c !== null);
  const chart: Track = { id: charts[0].id, name: charts[0].name, kind: 'chart', clips };
  return { ...montage, tracks: montage.tracks.flatMap((t) => (t === charts[0] ? [chart] : isChartTrack(t) ? [] : [t])) };
}

/** The effects of the tracks checked against their descriptors (unknown types dropped, values in range). */
function withValidEffects(montage: Montage): Montage {
  const master = montage.master;
  const volume = typeof master?.volume === 'number' && Number.isFinite(master.volume) ? Math.max(0, Math.min(MAX_GAIN, master.volume)) : undefined;
  return {
    ...withMaster(montage, { volume, effects: sanitizeEffects(master?.effects) }),
    tracks: montage.tracks.map((track) => {
      const { effects, ...rest } = track;
      const valid = sanitizeEffects(effects);
      return valid ? { ...rest, effects: valid } : rest;
    }),
  };
}

/** Reads a montage file (or bundle), relocating the sources moved together with it. */
export async function readMontage(files: FileSystemPort, path: string): Promise<ReadMontage> {
  if (isBundleFile(path)) return readBundle(files, path);
  const read = parseMontage(await files.readText(path), path);
  const montage = read.montage;
  const dir = dirName(path);
  for (const source of montage.sources) {
    if (source.relativePath && !(await files.exists(source.path))) {
      const relocated = await files.resolvePath(dir, source.relativePath);
      if (await files.exists(relocated)) source.path = relocated;
    }
  }
  return read;
}

/**
 * Writes the montage (or bundle), storing each source path also relative to the montage file,
 * and its fingerprint (kept from the montage when the file is missing).
 */
export async function writeMontage(files: FileSystemPort, path: string, montage: Montage): Promise<void> {
  if (isBundleFile(path)) return writeBundle(files, path, montage);
  const dir = dirName(path);
  const sources = await Promise.all(
    montage.sources.map(async (source) => ({
      ...source,
      relativePath: await files.relativePath(source.path, dir),
      fingerprint: (await fileFingerprint(files, source.path)) ?? source.fingerprint,
    })),
  );
  await files.writeText(path, JSON.stringify({ ...montage, sources }));
}

/**
 * Bundle: a zip with the montage and a copy of every source (`sources/<n>-<name>`, the path of
 * the source in the bundled montage), to move or share a montage as one file.
 */
async function writeBundle(files: FileSystemPort, path: string, montage: Montage): Promise<void> {
  const entries: Zippable = {};
  const bundled = new Map<string, string>();
  const sources = [];
  for (const source of montage.sources) {
    let entry = bundled.get(source.path);
    if (!entry) {
      entry = `sources/${bundled.size + 1}-${fileName(source.path)}`;
      // stored as they are: audio files are already compressed
      entries[entry] = [new Uint8Array(await files.readBinary(source.path)), { level: 0 }];
      bundled.set(source.path, entry);
    }
    const fingerprint = (await fileFingerprint(files, source.path)) ?? source.fingerprint;
    sources.push({ ...source, path: entry, relativePath: undefined, fingerprint });
  }
  entries[BUNDLE_MONTAGE] = strToU8(JSON.stringify({ ...montage, sources }));
  await files.writeBinary(path, zipSync(entries).buffer as ArrayBuffer);
}

/** Opens a bundle, making its sources available as files (see `FileSystemPort.importFile`). */
async function readBundle(files: FileSystemPort, path: string): Promise<ReadMontage> {
  const entries = unzipSync(new Uint8Array(await files.readBinary(path)));
  const text = entries[BUNDLE_MONTAGE];
  if (!text) throw new Error(`Unsupported montage format: ${path}`);
  const read = parseMontage(strFromU8(text), path);
  const montage = read.montage;
  const imported = new Map<string, string>();
  for (const source of montage.sources) {
    const data = entries[source.path];
    if (!data) continue;
    let file = imported.get(source.path);
    if (!file) {
      file = await files.importFile(fileName(source.path), data.slice().buffer, path);
      imported.set(source.path, file);
    }
    source.path = file;
  }
  return read;
}
