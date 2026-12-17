import type { ClipLength } from './edits';
import { Clip, ClipTake, Montage, Track, TrackClip, isAudioClip } from './montage.model';

/**
 * Takes: the recordings of the same passage on a track. They overlap and only the active one of the group plays;
 * the others stay silent under it, ready to be chosen. A take keeps its number for good ("take 3"), so that whoever
 * listens can name the one to keep.
 */

const EPSILON = 1e-6;

/** Share of the shorter clip a new recording must cover to become a take of a clip already there. */
const TAKE_OVERLAP = 0.5;

const overlap = (a: { start: number; end: number }, b: { start: number; end: number }) => Math.min(a.end, b.end) - Math.max(a.start, b.start);

/**
 * Puts a new recording on a track: when it covers most of an audio clip already there (or of the shorter of the
 * two), it becomes the next take of that clip's group (a plain clip becomes take 1) and the one that plays;
 * otherwise a plain clip.
 */
export function addTake(montage: Montage, trackId: string, clip: Clip, length: ClipLength): Montage {
  const track = montage.tracks.find((t) => t.id === trackId);
  if (!track) return montage;
  const span = (c: TrackClip) => ({ start: c.start, end: c.start + length(c) });
  const own = span(clip);
  let best: Clip | undefined;
  let widest = 0;
  for (const other of track.clips) {
    if (!isAudioClip(other)) continue;
    const o = span(other);
    const shared = overlap(own, o);
    if (shared < TAKE_OVERLAP * Math.min(own.end - own.start, o.end - o.start) || shared <= widest) continue;
    [best, widest] = [other, shared];
  }
  if (!best) return withTrackClips(montage, trackId, [...track.clips, clip]);
  const group = best.take?.group ?? crypto.randomUUID();
  const members = track.clips.filter((c): c is Clip => isAudioClip(c) && (c === best || (!!best.take && c.take?.group === group)));
  const n = Math.max(1, ...members.map((c) => c.take?.n ?? 1)) + 1;
  const clips = track.clips.map((c) => {
    if (!members.includes(c as Clip)) return c;
    const take: ClipTake = { group, n: (c as Clip).take?.n ?? 1 };
    return { ...c, take };
  });
  return withTrackClips(montage, trackId, [...clips, { ...clip, take: { group, n, active: true } }]);
}

/** Makes a take the one that plays in its group (the others go silent). */
export function chooseTake(montage: Montage, clipId: string): Montage {
  const track = montage.tracks.find((t) => t.clips.some((c) => c.id === clipId));
  const chosen = track?.clips.find((c) => c.id === clipId);
  if (!track || !chosen || !isAudioClip(chosen) || !chosen.take || chosen.take.active) return montage;
  const group = chosen.take.group;
  const clips = track.clips.map((c) => {
    if (!isAudioClip(c) || c.take?.group !== group) return c;
    const active = c.id === clipId;
    return !!c.take.active === active ? c : { ...c, take: { group, n: c.take.n, ...(active ? { active } : {}) } };
  });
  return withTrackClips(montage, track.id, clips);
}

/** The takes of the group of a clip, sorted by number (none when it is a plain clip). */
export function takesOf(track: Track, clip: TrackClip): Clip[] {
  if (!isAudioClip(clip) || !clip.take) return [];
  const group = clip.take.group;
  return track.clips.filter((c): c is Clip => isAudioClip(c) && c.take?.group === group).sort((a, b) => a.take!.n - b.take!.n);
}

/** The clips `ids` with all the takes of their groups: they move, and are cut, together. */
export function withTakes(montage: Montage, ids: ReadonlySet<string>): Set<string> {
  const all = new Set(ids);
  for (const track of montage.tracks) {
    const groups = new Set(track.clips.flatMap((c) => (ids.has(c.id) && isAudioClip(c) && c.take ? [c.take.group] : [])));
    if (groups.size) for (const c of track.clips) if (isAudioClip(c) && c.take && groups.has(c.take.group)) all.add(c.id);
  }
  return all;
}

/**
 * Row of every silent take of a track under the active one (1 the first), by number: the groups never overlap, so
 * they share the rows. `rows`: how many there are.
 */
export function takeRows(track: Track): { row: Map<string, number>; rows: number } {
  const row = new Map<string, number>();
  const groups = new Map<string, Clip[]>();
  for (const c of track.clips) if (isAudioClip(c) && c.take && !c.take.active) groups.set(c.take.group, [...(groups.get(c.take.group) ?? []), c]);
  let rows = 0;
  for (const silent of groups.values()) {
    silent.sort((a, b) => a.take!.n - b.take!.n).forEach((c, i) => row.set(c.id, i + 1));
    rows = Math.max(rows, silent.length);
  }
  return { row, rows };
}

/**
 * Keeps the takes consistent after any edit: the takes of a group that no longer overlap (cut in two, moved
 * away, a range deleted between them) make groups of their own; a group left with one clip turns it into a plain
 * clip; a group with no active take (or more than one) plays the highest numbered one. `length` may be Infinity
 * when unknown (the source not decoded yet): such a clip keeps its group. The same montage when nothing changes.
 */
export function normalizeTakes(montage: Montage, length: ClipLength): Montage {
  let changed = false;
  const tracks = montage.tracks.map((track) => {
    const fixed = normalizeTrack(track, length);
    if (fixed !== track) changed = true;
    return fixed;
  });
  return changed ? { ...montage, tracks } : montage;
}

function normalizeTrack(track: Track, length: ClipLength): Track {
  const groups = new Map<string, Clip[]>();
  for (const c of track.clips) if (isAudioClip(c) && c.take) groups.set(c.take.group, [...(groups.get(c.take.group) ?? []), c]);
  if (!groups.size) return track;
  const replaced = new Map<string, Clip>();
  for (const [group, members] of groups) {
    clusters(members, length).forEach((cluster, i) => {
      // the first keeps the id of the group: the others are new groups
      const id = i === 0 ? group : crypto.randomUUID();
      const active = cluster.filter((c) => c.take!.active);
      const playing = active.length === 1 ? active[0] : (active.length ? active : cluster).reduce((a, b) => (b.take!.n > a.take!.n ? b : a));
      for (const c of cluster) {
        const take: ClipTake | undefined = cluster.length < 2 ? undefined : { group: id, n: c.take!.n, ...(c === playing ? { active: true } : {}) };
        if (sameTake(c.take, take)) continue;
        const { take: _, ...plain } = c;
        replaced.set(c.id, take ? { ...plain, take } : plain);
      }
    });
  }
  if (!replaced.size) return track;
  return { ...track, clips: track.clips.map((c) => replaced.get(c.id) ?? c) };
}

/** Takes of a group in sets that overlap (by time), earliest first. */
function clusters(members: Clip[], length: ClipLength): Clip[][] {
  const sorted = [...members].sort((a, b) => a.start - b.start);
  const out: Clip[][] = [];
  let end = -Infinity;
  for (const c of sorted) {
    const len = length(c);
    // unknown length (0: not decoded yet): it overlaps everything after it
    const until = c.start + (len > 0 ? len : Infinity);
    if (out.length && c.start < end - EPSILON) {
      out[out.length - 1].push(c);
      end = Math.max(end, until);
    } else {
      out.push([c]);
      end = until;
    }
  }
  return out;
}

const sameTake = (a: ClipTake | undefined, b: ClipTake | undefined) => a?.group === b?.group && a?.n === b?.n && !!a?.active === !!b?.active;

function withTrackClips(montage: Montage, trackId: string, clips: TrackClip[]): Montage {
  return { ...montage, tracks: montage.tracks.map((t) => (t.id === trackId ? { ...t, clips } : t)) };
}
