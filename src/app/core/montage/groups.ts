import { Montage, TrackClip, isChartClip } from './montage.model';
import { withTakes } from './takes';

/**
 * Groups: clips (audio and MIDI, also on different tracks) handled as one. A click selects the whole group, a drag
 * moves it, copy and duplicate copy it as a new group; trim, envelope, fades, speed and notes stay of each clip.
 * The sections of the structure are never grouped.
 */

const EPSILON = 1e-6;

/** Group of a clip (none for a section or a plain clip). */
export const groupOf = (clip: TrackClip): string | undefined => (isChartClip(clip) ? undefined : clip.group);

/** The clips `ids` with all the clips of their groups (and the takes of their passages). */
export function withGroups(montage: Montage, ids: ReadonlySet<string>): Set<string> {
  const groups = new Set<string>();
  for (const track of montage.tracks)
    for (const c of track.clips) {
      const group = ids.has(c.id) ? groupOf(c) : undefined;
      if (group) groups.add(group);
    }
  const all = new Set(ids);
  if (groups.size) for (const track of montage.tracks) for (const c of track.clips) if (groups.has(groupOf(c) ?? '')) all.add(c.id);
  return withTakes(montage, all);
}

/** Clips that can be grouped among `ids`, with their groups and takes: all but the sections. */
export function groupable(montage: Montage, ids: ReadonlySet<string>): Set<string> {
  const all = withGroups(montage, ids);
  for (const track of montage.tracks) for (const c of track.clips) if (isChartClip(c)) all.delete(c.id);
  return all;
}

/**
 * Makes one group of the clips `ids` (with the groups they are in, which merge, and the takes of their passages).
 * Null when fewer than two clips can be grouped.
 */
export function groupClips(montage: Montage, ids: ReadonlySet<string>): { montage: Montage; group: string; ids: string[] } | null {
  const picked = groupable(montage, ids);
  if (picked.size < 2) return null;
  const group = crypto.randomUUID();
  return { montage: mapGroups(montage, (c) => (picked.has(c.id) ? group : groupOf(c))), group, ids: [...picked] };
}

/** Undoes the groups of the clips `ids`: all their clips become plain clips again. The same montage when none is grouped. */
export function ungroupClips(montage: Montage, ids: ReadonlySet<string>): Montage {
  const groups = new Set<string>();
  for (const track of montage.tracks) for (const c of track.clips) if (ids.has(c.id) && groupOf(c)) groups.add(groupOf(c)!);
  return groups.size ? mapGroups(montage, (c) => (groups.has(groupOf(c) ?? '') ? undefined : groupOf(c))) : montage;
}

/**
 * After a split at `time` of clips of the groups `cut`: the second halves (`right`) and the clips of each group
 * starting at or after the cut go to a new group, so the two halves of the passage can be taken apart (a half with
 * one clip becomes plain, see `normalizeGroups`).
 */
export function splitGroups(montage: Montage, cut: ReadonlySet<string>, time: number, right: ReadonlySet<string>): Montage {
  if (!cut.size) return montage;
  const after = new Map([...cut].map((g) => [g, crypto.randomUUID()]));
  return mapGroups(montage, (c) => {
    const group = groupOf(c);
    return group && cut.has(group) && (right.has(c.id) || c.start >= time - EPSILON) ? after.get(group) : group;
  });
}

/**
 * Keeps the groups consistent after any edit: a group left with a single clip (the others deleted, a part copied
 * alone) makes it a plain clip, and so does a group on a section or an id that is not a text (a hand-edited file).
 * The same montage when nothing changes.
 */
export function normalizeGroups(montage: Montage): Montage {
  const count = new Map<string, number>();
  for (const track of montage.tracks)
    for (const c of track.clips) {
      const group = groupOf(c);
      if (typeof group === 'string' && group) count.set(group, (count.get(group) ?? 0) + 1);
    }
  return mapGroups(montage, (c) => {
    const group = groupOf(c);
    return typeof group === 'string' && (count.get(group) ?? 0) > 1 ? group : undefined;
  });
}

/** Number of clips in each group. */
export function groupSizes(montage: Montage): Map<string, number> {
  const count = new Map<string, number>();
  for (const track of montage.tracks)
    for (const c of track.clips) {
      const group = groupOf(c);
      if (group) count.set(group, (count.get(group) ?? 0) + 1);
    }
  return count;
}

/** Sets the group of every clip to `groupFor(clip)` (undefined: none); the clips, tracks and montage that do not change stay the same. */
function mapGroups(montage: Montage, groupFor: (clip: TrackClip) => string | undefined): Montage {
  let changed = false;
  const tracks = montage.tracks.map((track) => {
    let touched = false;
    const clips = track.clips.map((c) => {
      const group = isChartClip(c) ? undefined : groupFor(c);
      if ((c as { group?: unknown }).group === group) return c;
      touched = true;
      const { group: _, ...plain } = c as TrackClip & { group?: string };
      return (group ? { ...plain, group } : plain) as TrackClip;
    });
    if (!touched) return track;
    changed = true;
    return { ...track, clips };
  });
  return changed ? { ...montage, tracks } : montage;
}
