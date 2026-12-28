import { MAX_GAIN } from './envelope';
import { Montage, Track, TrackGroup, isSoundTrack, trackVolume } from './montage.model';

/**
 * Groups of tracks (not to be confused with the groups of clips, see groups.ts): tracks with a sound kept next to one
 * another, with a mute, a solo and a volume in common. The structure and the sequences are never in a group, and a
 * group is never inside another.
 */

/** Tracks of a group, in the order they are shown. */
export const groupTracks = (montage: Montage, groupId: string): Track[] => montage.tracks.filter((t) => t.group === groupId);

/** Tracks in this order, or the same montage when it is already the order they have. */
const withOrder = (montage: Montage, tracks: Track[]): Montage =>
  tracks.length === montage.tracks.length && tracks.every((t, i) => t === montage.tracks[i]) ? montage : { ...montage, tracks };

/**
 * Keeps the groups consistent: only tracks with a sound in a group that exists, the tracks of a group next to one
 * another (where the first one is), no group without tracks. The same montage when nothing is out of place.
 */
export function normalizeTrackGroups(montage: Montage): Montage {
  const { trackGroups, ...rest } = montage;
  if (!trackGroups && !montage.tracks.some((t) => t.group)) return montage;
  const known = new Set((trackGroups ?? []).map((g) => g.id));
  const tracks = montage.tracks.map((t) => (t.group && (!known.has(t.group) || !isSoundTrack(t)) ? { ...t, group: undefined } : t));
  const placed = new Set<string>();
  const ordered = tracks.flatMap((t) => {
    if (!t.group) return [t];
    if (placed.has(t.group)) return [];
    placed.add(t.group);
    return tracks.filter((o) => o.group === t.group);
  });
  const used = (trackGroups ?? []).filter((g) => placed.has(g.id));
  if (!used.length) return { ...rest, tracks: ordered };
  return withOrder(used.length === trackGroups!.length ? montage : { ...montage, trackGroups: used }, ordered);
}

/**
 * Moves a track to a place of the list. `group`: the group it ends up in (null = none); by default the one it lands in
 * the middle of, else its own as long as it stays next to it.
 */
export function moveTrack(montage: Montage, trackId: string, index: number, group?: string | null): Montage {
  const from = montage.tracks.findIndex((t) => t.id === trackId);
  if (from < 0) return montage;
  const track = montage.tracks[from];
  const rest = montage.tracks.filter((t) => t !== track);
  let to = Math.min(rest.length, Math.max(0, index));
  const before = rest[to - 1]?.group;
  const after = rest[to]?.group;
  let joined: string | undefined;
  if (!isSoundTrack(track)) joined = undefined;
  else if (group !== undefined) joined = group ?? undefined;
  else if (before && before === after) joined = before;
  else if (track.group && (before === track.group || after === track.group)) joined = track.group;
  // a track that stays out does not split a group: under it
  if (before && before === after && joined !== before) while (rest[to]?.group === before) to++;
  if (to === from && joined === track.group) return montage;
  rest.splice(to, 0, joined === track.group ? track : { ...track, group: joined });
  return normalizeTrackGroups({ ...montage, tracks: rest });
}

/** Moves a group with all its tracks before a track (null: at the end); in the middle of another group, under it. */
export function moveTrackGroup(montage: Montage, groupId: string, beforeId: string | null): Montage {
  const moved = groupTracks(montage, groupId);
  const rest = montage.tracks.filter((t) => t.group !== groupId);
  const found = beforeId === null ? -1 : rest.findIndex((t) => t.id === beforeId);
  let to = found < 0 ? rest.length : found;
  const inside = rest[to]?.group;
  if (inside && rest[to - 1]?.group === inside) while (rest[to]?.group === inside) to++;
  return withOrder(montage, [...rest.slice(0, to), ...moved, ...rest.slice(to)]);
}

/**
 * A group with this name and exactly these tracks: a new one, or `groupId` changed. The tracks in other groups leave
 * them; those left out of it go right under it. Null when no track with a sound is given.
 */
export function setTrackGroup(montage: Montage, name: string, trackIds: ReadonlySet<string>, groupId?: string): { montage: Montage; id: string } | null {
  if (!montage.tracks.some((t) => trackIds.has(t.id) && isSoundTrack(t))) return null;
  const groups = montage.trackGroups ?? [];
  const existing = groups.find((g) => g.id === groupId);
  const id = existing?.id ?? crypto.randomUUID();
  const tracks = montage.tracks.map((t) => {
    const group = trackIds.has(t.id) && isSoundTrack(t) ? id : t.group === id ? undefined : t.group;
    return group === t.group ? t : { ...t, group };
  });
  // a new group appears where its first track is; the ones left out of an existing one do not push it down
  const members = tracks.filter((t) => t.group === id);
  const first = existing ? montage.tracks.findIndex((t) => t.group === id) : -1;
  const ordered = first < 0 ? tracks : [...tracks.slice(0, first).filter((t) => t.group !== id), ...members, ...tracks.slice(first).filter((t) => t.group !== id)];
  const trackGroups = existing ? groups.map((g) => (g.id === id && g.name !== name ? { ...g, name } : g)) : [...groups, { id, name }];
  return { montage: normalizeTrackGroups({ ...montage, trackGroups, tracks: ordered }), id };
}

/** Changes the name, mute, solo or volume of a group. */
export function updateTrackGroup(montage: Montage, groupId: string, patch: Partial<Omit<TrackGroup, 'id'>>): Montage {
  return { ...montage, trackGroups: montage.trackGroups?.map((g) => (g.id === groupId ? { ...g, ...patch } : g)) };
}

/** Undoes a group; its mute, solo and volume pass to the tracks, so that the mix sounds the same. */
export function ungroupTracks(montage: Montage, groupId: string): Montage {
  const group = montage.trackGroups?.find((g) => g.id === groupId);
  if (!group) return montage;
  const tracks = montage.tracks.map((t) => {
    if (t.group !== groupId) return t;
    const volume = Math.min(MAX_GAIN, trackVolume(t) * trackVolume(group));
    const muted = !!t.muted || !!group.muted;
    return { ...t, group: undefined, volume: volume === 1 ? undefined : volume, muted, solo: !muted && (!!t.solo || !!group.solo) };
  });
  return normalizeTrackGroups({ ...montage, trackGroups: montage.trackGroups!.filter((g) => g.id !== groupId), tracks });
}

/** Mute of a track or of a group on or off; it excludes the solo (a muted soloed track would stay silent). */
export function toggleMute(montage: Montage, id: string): Montage {
  const flip = <T extends Track | TrackGroup>(item: T): T => (item.id === id ? { ...item, muted: !item.muted, solo: item.muted ? item.solo : false } : item);
  return withMix(montage, flip);
}

/**
 * Solo of a track or of a group on or off. On, it takes away its mute (and the one of the group the track is in, or it
 * would stay silent) and, when `exclusive`, the solo of all the others.
 */
export function toggleSolo(montage: Montage, id: string, exclusive: boolean): Montage {
  const target = [...montage.tracks, ...(montage.trackGroups ?? [])].find((t) => t.id === id);
  if (!target) return montage;
  const on = !target.solo;
  const parent = on ? montage.tracks.find((t) => t.id === id)?.group : undefined;
  return withMix(montage, (item) => {
    if (item.id === id) return { ...item, solo: on, muted: on ? false : item.muted };
    const solo = item.solo && !(on && exclusive);
    const muted = item.muted && item.id !== parent;
    return solo === item.solo && muted === item.muted ? item : { ...item, solo, muted };
  });
}

/** Changes the tracks and the groups of the mix in the same way. */
export function withMix(montage: Montage, change: <T extends Track | TrackGroup>(item: T) => T): Montage {
  const next = { ...montage, tracks: montage.tracks.map((t) => change(t)) };
  return montage.trackGroups ? { ...next, trackGroups: montage.trackGroups.map((g) => change(g)) } : next;
}
