import type { Tempo } from '../audio/tempo';
import { addChartClips, chartPortion, splitChart, trimChart } from './chart';
import { midiPortion, splitMidiClip, trimMidiClip } from './midi';
import { groupOf, splitGroups, withGroups } from './groups';
import { withTakes } from './takes';
import { AudioSource, ChartClip, canMute, Montage, Track, TrackClip, clipKind, clipRate, copyName, isAudioClip, isChartClip, isMidiClip, trackKind } from './montage.model';

/** Length of a clip on the timeline (resolves `duration: 0` with the source length). */
export type ClipLength = (clip: TrackClip) => number;

/** Shortest clip a trim can leave (seconds). */
export const MIN_CLIP_LENGTH = 0.01;

const EPSILON = 1e-6;

function mapClips(montage: Montage, map: (clip: TrackClip) => TrackClip[]): Montage {
  let changed = false;
  const tracks = montage.tracks.map((track) => {
    const clips = track.clips.flatMap((clip) => {
      const result = map(clip);
      if (result.length !== 1 || result[0] !== clip) changed = true;
      return result;
    });
    return clips.length === track.clips.length && clips.every((c, i) => c === track.clips[i]) ? track : { ...track, clips };
  });
  return changed ? { ...montage, tracks } : montage;
}

/** Portion [from, to) of a clip (timeline times), placed at `start`; null when empty (MIDI clips and sections: whole bars, see `midiPortion`). */
function portion(clip: TrackClip, length: number, from: number, to: number, start: number): TrackClip | null {
  if (isMidiClip(clip)) return midiPortion(clip, from, to, start);
  if (isChartClip(clip)) return chartPortion(clip, from, to, start);
  const a = Math.max(from, clip.start);
  const b = Math.min(to, clip.start + length);
  if (b - a < EPSILON) return null;
  const keepId = a === clip.start;
  return {
    ...clip,
    id: keepId ? clip.id : crypto.randomUUID(),
    start,
    offset: clip.offset + (a - clip.start) * clipRate(clip),
    duration: (b - a) * clipRate(clip),
  };
}

/**
 * Moves an edge of a clip to `time` (timeline), keeping the other edge still.
 * `sourceLength` bounds the clip to the audio available in its source.
 */
export function trimClip(
  montage: Montage,
  clipId: string,
  edge: 'start' | 'end',
  time: number,
  length: ClipLength,
  sourceLength: number,
): Montage {
  return mapClips(montage, (clip) => {
    if (clip.id !== clipId) return [clip];
    if (isMidiClip(clip)) return [trimMidiClip(clip, edge, time)];
    if (isChartClip(clip)) return [trimChart(clip, edge, time)];
    const rate = clipRate(clip);
    const end = clip.start + length(clip);
    if (edge === 'end') {
      const max = (sourceLength - clip.offset) / rate;
      return [{ ...clip, duration: Math.min(max, Math.max(MIN_CLIP_LENGTH, time - clip.start)) * rate }];
    }
    // the start cannot go before the beginning of the source, nor before 0 on the timeline
    const min = Math.max(clip.start - clip.offset / rate, 0);
    const start = Math.min(end - MIN_CLIP_LENGTH, Math.max(min, time));
    return [{ ...clip, start, offset: clip.offset + (start - clip.start) * rate, duration: (end - start) * rate }];
  });
}

/**
 * Moves a set of clips (with the clips of their groups and the other takes of their passages) by `delta` seconds and
 * `rows` tracks, keeping their spacing; the caller keeps every clip on an existing track and at or after 0.
 */
export function moveClips(montage: Montage, moving: ReadonlySet<string>, delta: number, rows: number): Montage {
  // a take moves with the others of its passage, a clip with its group
  const clipIds = withGroups(montage, moving);
  const moved = montage.tracks.map((track) => track.clips.filter((c) => clipIds.has(c.id)).map((c) => ({ ...c, start: c.start + delta })));
  return {
    ...montage,
    tracks: montage.tracks.map((track, index) => {
      const incoming = moved[index - rows] ?? [];
      const kept = track.clips.filter((c) => !clipIds.has(c.id));
      return kept.length === track.clips.length && !incoming.length ? track : { ...track, clips: [...kept, ...incoming] };
    }),
  };
}

/**
 * Splits the clips crossing `time` in two (only `clipIds` when given, with the other takes of their passages; never
 * the locked ones). The takes of a passage cut in two make two groups (see `normalizeTakes`): a take can be chosen
 * for each part. So does a group of clips cut (see `splitGroups`): each half can be moved on its own.
 */
export function splitAt(montage: Montage, time: number, length: ClipLength, picked?: Set<string>): Montage {
  const clipIds = picked && withTakes(montage, picked);
  // groups with a clip cut
  const cut = new Set<string>();
  // second halves of the clips cut
  const right = new Set<string>();
  const split = mapClips(montage, (clip) => {
    const len = length(clip);
    if ((clipIds && !clipIds.has(clip.id)) || clip.locked) return [clip];
    if (time <= clip.start + EPSILON || time >= clip.start + len - EPSILON) return [clip];
    const parts = isMidiClip(clip)
      ? splitMidiClip(clip, time)
      : isChartClip(clip)
        ? splitChart(clip, time)
        : [portion(clip, len, clip.start, time, clip.start)!, portion(clip, len, time, clip.start + len, time)!];
    if (!parts) return [clip];
    const group = groupOf(clip);
    if (group) cut.add(group);
    right.add(parts[1].id);
    return parts;
  });
  return splitGroups(split, cut, time, right);
}

/** Keeps only [from, to) of every track, moved to the start of the timeline (envelopes travel with the clips). */
export function cropToRange(montage: Montage, from: number, to: number, length: ClipLength): Montage {
  return mapClips(montage, (clip) => {
    const part = portion(clip, length(clip), from, to, Math.max(clip.start, from) - from);
    return part ? [part] : [];
  });
}

/** Removes [from, to) from every track, moving what follows back to close the gap. */
export function deleteRange(montage: Montage, from: number, to: number, length: ClipLength): Montage {
  const gap = to - from;
  return mapClips(montage, (clip) => {
    const len = length(clip);
    const end = clip.start + len;
    if (end <= from + EPSILON) return [clip];
    if (clip.start >= to - EPSILON) return [{ ...clip, start: clip.start - gap }];
    const parts = [
      portion(clip, len, clip.start, from, clip.start),
      portion(clip, len, to, end, Math.max(from, clip.start - gap)),
    ];
    return parts.filter((p): p is TrackClip => p !== null);
  });
}

/** Sets speed and pitch of a clip, keeping its start (the end moves with the speed). */
export function setClipTiming(
  montage: Montage,
  clipId: string,
  rate: number,
  pitch: number,
  sourceLength: number,
  varispeed = false,
): Montage {
  return mapClips(montage, (clip) => {
    if (clip.id !== clipId || !isAudioClip(clip)) return [clip];
    // a fixed source portion: "up to the end" becomes explicit
    const duration = clip.duration > 0 ? clip.duration : Math.max(0, sourceLength - clip.offset);
    return [
      {
        ...clip,
        duration,
        rate: rate === 1 ? undefined : rate,
        pitch: pitch === 0 ? undefined : pitch,
        varispeed: varispeed && rate !== 1 ? true : undefined,
      },
    ];
  });
}

/** Sets (or, with null, removes) the tempo given by hand to a source. */
export function withSourceTempo(montage: Montage, sourceId: string, tempo: Tempo | null): Montage {
  return { ...montage, sources: montage.sources.map((s) => (s.id === sourceId ? { ...s, tempo: tempo ?? undefined } : s)) };
}

/** Clips locked against edits (see `Clip.locked`), by id, with the id of their track. */
function lockedClips(montage: Montage): Map<string, { clip: TrackClip; track: string }> {
  const locked = new Map<string, { clip: TrackClip; track: string }>();
  montage.tracks.forEach((track) => track.clips.forEach((clip) => clip.locked && locked.set(clip.id, { clip, track: track.id })));
  return locked;
}

/**
 * True when `next` leaves every clip locked in `current` where it was: same track, place,
 * portion of the source and timing (the envelope may change, and the lock itself).
 */
export function keepsLockedClips(current: Montage, next: Montage): boolean {
  const before = lockedClips(current);
  if (!before.size) return true;
  const after = new Map(next.tracks.flatMap((track) => track.clips.map((clip) => [clip.id, { clip, track: track.id }] as const)));
  for (const [id, { clip, track }] of before) {
    const now = after.get(id);
    if (!now) return false;
    const c = now.clip;
    if (c === clip) {
      if (now.track !== track) return false;
      continue;
    }
    if (now.track !== track || c.start !== clip.start) return false;
    if (!isAudioClip(c) || !isAudioClip(clip)) {
      // the notes and the chords may change (like the envelope of an audio clip), not the place and timing
      if (isAudioClip(c) || isAudioClip(clip) || c.kind !== clip.kind || c.bpm !== clip.bpm || c.bars !== clip.bars || c.beatsPerBar !== clip.beatsPerBar || c.beatUnit !== clip.beatUnit) return false;
      if (isChartClip(c) && isChartClip(clip) && c.barStarts !== clip.barStarts) return false;
      continue;
    }
    if (
      c.sourceId !== clip.sourceId ||
      c.start !== clip.start ||
      c.offset !== clip.offset ||
      c.duration !== clip.duration ||
      clipRate(c) !== clipRate(clip) ||
      (c.pitch ?? 0) !== (clip.pitch ?? 0) ||
      !!c.varispeed !== !!clip.varispeed
    )
      return false;
  }
  return true;
}

/**
 * Clips copied for a later paste: each one with its start from the earliest one, its row from the topmost track
 * copied and what makes a track for it; the sources travel along, so a cut (which may drop them) can be pasted.
 */
export interface CopiedClips {
  items: { clip: TrackClip; row: number; track: Pick<Track, 'name' | 'kind' | 'instrument'> }[];
  sources: AudioSource[];
  /** From the earliest start to the latest end (s). */
  length: number;
  /** Topmost track the clips came from. */
  trackId: string;
}

/** The clips `clipIds` copied (null when none is in the montage); the copies are not locked. */
export function copyClips(montage: Montage, clipIds: ReadonlySet<string>, length: ClipLength): CopiedClips | null {
  const picked = montage.tracks.flatMap((track, index) => track.clips.filter((c) => clipIds.has(c.id)).map((clip) => ({ clip, index, track })));
  if (!picked.length) return null;
  const top = Math.min(...picked.map((p) => p.index));
  const start = Math.min(...picked.map((p) => p.clip.start));
  const end = Math.max(...picked.map((p) => p.clip.start + length(p.clip)));
  const used = new Set(picked.map((p) => (isAudioClip(p.clip) ? p.clip.sourceId : '')));
  // a clip copied without the others of its group is copied as a plain clip
  const groups = new Map<string, number>();
  for (const { clip } of picked) if (groupOf(clip)) groups.set(groupOf(clip)!, (groups.get(groupOf(clip)!) ?? 0) + 1);
  const ungrouped = (clip: TrackClip): TrackClip => ((groups.get(groupOf(clip) ?? '') ?? 0) > 1 || isChartClip(clip) ? clip : { ...clip, group: undefined });
  return {
    items: picked.map(({ clip, index, track }) => ({
      clip: { ...ungrouped(clip), start: clip.start - start, locked: undefined },
      row: index - top,
      track: { name: track.name, kind: track.kind, instrument: track.instrument },
    })),
    sources: montage.sources.filter((s) => used.has(s.id)),
    length: end - start,
    trackId: montage.tracks[top].id,
  };
}

/**
 * Copied clips pasted from `at` (timeline) with their topmost row on the track `row`, as new clips. A clip whose
 * track is missing or of another kind (audio, MIDI) goes on a new track like the one it came from; the sections
 * always go on the structure track (made when missing).
 */
export function pasteClips(montage: Montage, copied: CopiedClips, at: number, row: number): { montage: Montage; ids: string[] } {
  const tracks = [...montage.tracks];
  const ids: string[] = [];
  // copied row -> new track made for it
  const made = new Map<number, number>();
  const sections: ChartClip[] = [];
  let sectionsTrack = '';
  // copied group of takes -> its new group
  const groups = new Map<string, string>();
  // copied group of clips -> its new group: the copy is a group of its own
  const clipGroups = new Map<string, string>();
  for (const item of copied.items) {
    const start = Math.max(0, at + item.clip.start);
    if (isChartClip(item.clip)) {
      sections.push({ ...item.clip, id: crypto.randomUUID(), start });
      sectionsTrack = item.track.name;
      ids.push(sections.at(-1)!.id);
      continue;
    }
    let index = row + item.row;
    const target = montage.tracks[index];
    if (!target || made.has(item.row) || trackKind(target) !== clipKind(item.clip)) {
      index = made.get(item.row) ?? tracks.length;
      if (index === tracks.length) {
        const kind = item.track.kind === 'midi' ? { kind: 'midi' as const, instrument: item.track.instrument } : {};
        tracks.push({ id: crypto.randomUUID(), name: copyName(item.track.name, tracks.map((t) => t.name)), ...kind, clips: [] });
        made.set(item.row, index);
      }
    }
    const clip = { ...item.clip, id: crypto.randomUUID(), start };
    if (!isChartClip(clip) && clip.group) {
      const group = clipGroups.get(clip.group) ?? crypto.randomUUID();
      clipGroups.set(clip.group, group);
      clip.group = group;
    }
    // the takes copied together make a group of their own (a take copied alone becomes a plain clip, see normalizeTakes)
    if (isAudioClip(clip) && clip.take) {
      const group = groups.get(clip.take.group) ?? crypto.randomUUID();
      groups.set(clip.take.group, group);
      clip.take = { ...clip.take, group };
    }
    ids.push(clip.id);
    tracks[index] = { ...tracks[index], clips: [...tracks[index].clips, clip] };
  }
  const known = new Set(montage.sources.map((s) => s.id));
  const sources = [...montage.sources, ...copied.sources.filter((s) => !known.has(s.id))];
  const next = { ...montage, sources, tracks };
  return { montage: sections.length ? addChartClips(next, sections, sectionsTrack) : next, ids };
}

/** Removes clips, keeping their tracks also when emptied (a cut, to paste them elsewhere). */
export function removeClips(montage: Montage, clipIds: ReadonlySet<string>): Montage {
  return mapClips(montage, (clip) => (clipIds.has(clip.id) ? [] : [clip]));
}

/** Moves a track to the place of another one (the ones in between shift). */
export function moveTrack(montage: Montage, trackId: string, index: number): Montage {
  const from = montage.tracks.findIndex((t) => t.id === trackId);
  const to = Math.min(montage.tracks.length - 1, Math.max(0, index));
  if (from < 0 || from === to) return montage;
  const tracks = [...montage.tracks];
  tracks.splice(to, 0, ...tracks.splice(from, 1));
  return { ...montage, tracks };
}

/** Locks a clip against edits, or unlocks it. */
/** Mutes or unmutes a clip that plays sound (audio or MIDI). */
export function withClipMuted(montage: Montage, clipId: string, muted: boolean): Montage {
  return mapClips(montage, (clip) => (clip.id !== clipId || !canMute(clip) || !!clip.muted === muted ? [clip] : [{ ...clip, muted: muted || undefined }]));
}

export function withClipLocked(montage: Montage, clipId: string, locked: boolean): Montage {
  return mapClips(montage, (clip) => (clip.id !== clipId || !!clip.locked === locked ? [clip] : [{ ...clip, locked: locked || undefined }]));
}
