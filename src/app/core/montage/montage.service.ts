import { Injectable, computed, inject, signal } from '@angular/core';
import { AudioLibraryService } from '../audio/audio-library.service';
import type { Tempo } from '../audio/tempo';
import { FileSystemPort } from '../platform/file-system.port';
import { keepsLockedClips, withSourceTempo } from './edits';
import { readMontage, writeMontage } from './montage-file';
import { normalizeGroups } from './groups';
import { normalizeTrackGroups } from './track-groups';
import { addTake, normalizeTakes } from './takes';
import {
  AudioSource,
  Clip,
  TrackClip,
  clipRate,
  Instrument,
  MONTAGE_EXTENSION,
  MidiClip,
  MONTAGE_VERSION,
  Montage,
  Track,
  audioClips,
  baseName,
  isAudioClip,
  trackKind,
  isAudioFile,
  isMontageFile,
  isRouteTrack,
} from './montage.model';

const HISTORY_LIMIT = 200;

/** Drops the sources not referenced by any clip. */
function withoutUnusedSources(montage: Montage): Montage {
  const used = new Set(montage.tracks.flatMap((t) => audioClips(t).map((c) => c.sourceId)));
  const sources = montage.sources.filter((s) => used.has(s.id));
  return sources.length === montage.sources.length ? montage : { ...montage, sources };
}

const emptyMontage = (): Montage => ({ version: MONTAGE_VERSION, channels: 2, sources: [], tracks: [] });

/**
 * Holds the single montage governed by this app instance (a new, empty one at startup).
 * The montage is immutable: every edit replaces it, so the previous states form the undo history.
 */
@Injectable({ providedIn: 'root' })
export class MontageService {
  private readonly library = inject(AudioLibraryService);
  private readonly files = inject(FileSystemPort);

  readonly montage = signal<Montage>(emptyMontage());
  /** Path of the montage file; null while the montage has never been saved. */
  readonly path = signal<string | null>(null);
  /** Incremented every time another montage replaces the current one (not on edits). */
  readonly generation = signal(0);
  /** Montage as last saved (or opened); null when it has never been saved. */
  private readonly saved = signal<Montage | null>(this.montage());
  private readonly undoStack = signal<Montage[]>([]);
  private readonly redoStack = signal<Montage[]>([]);

  /** Name of the montage file, null for a new montage. */
  readonly fileName = computed(() => {
    const path = this.path();
    return path ? baseName(path) : null;
  });
  /** Title of its own, saved in the montage; null when the title is the file name. */
  readonly title = signal<string | null>(null);
  /**
   * Sequence to follow when the montage is opened again (null: normal play mode), written by the next save. Kept in step
   * with the play mode by `RouteService`; outside the montage, so that changing it is neither an undo step nor a change to save.
   */
  readonly playedRoute = signal<string | null>(null);
  /**
   * Groups of tracks shown closed, written by the next save: only a way of looking at the montage, so outside of it like
   * `playedRoute`. It may name groups no longer there (an undo brings them back as they were).
   */
  readonly closedGroups = signal<ReadonlySet<string>>(new Set());
  /** Name chosen by the user and not yet saved (applied by the next save). */
  readonly pendingName = signal<string | null>(null);
  /** Name shown: the chosen one, the title, or the file name; null for a new montage never named. */
  readonly displayName = computed(() => this.pendingName() ?? this.title() ?? this.fileName());
  readonly isEmpty = computed(() => this.montage().tracks.length === 0);
  /**
   * Format version of the file opened when it was older than `MONTAGE_VERSION` (the montage was upgraded on reading),
   * until the next save: the montage counts as changed, so saving confirms the upgrade.
   */
  readonly upgradedFrom = signal<number | null>(null);
  readonly dirty = computed(
    () =>
      (this.montage() !== this.saved() && !(this.saved() === null && this.isEmpty())) ||
      (this.path() !== null && this.pendingName() !== null) ||
      this.upgradedFrom() !== null,
  );
  /** A new, untouched montage: opening something can replace it in this instance. */
  readonly pristine = computed(() => this.path() === null && this.isEmpty() && !this.dirty());
  /**
   * Locked against accidental edits: the montage can be listened to (play, seek, mute, solo)
   * but every edit is ignored, undo and redo included. A new montage starts unlocked.
   */
  readonly locked = signal(false);
  readonly canUndo = computed(() => !this.locked() && this.undoStack().length > 0);
  readonly canRedo = computed(() => !this.locked() && this.redoStack().length > 0);
  /** Incremented every time an edit is refused because it would move, cut or remove a locked clip. */
  readonly clipLockRefusals = signal(0);

  /** Replaces the current montage with the one in the file (see `upgradedFrom`). */
  async openMontage(path: string): Promise<void> {
    const { montage, fileVersion } = await readMontage(this.files, path);
    this.reset(montage, path);
    if (fileVersion < MONTAGE_VERSION) this.upgradedFrom.set(fileVersion);
  }

  /** Starts over with a new, empty montage. */
  reset(opened: Montage = emptyMontage(), path: string | null = null): void {
    const { title, playedRoute, closedGroups, ...read } = opened;
    const montage = this.normalized(read);
    this.title.set(title ?? null);
    this.playedRoute.set(read.tracks.some((t) => isRouteTrack(t) && t.id === playedRoute) ? playedRoute! : null);
    this.closedGroups.set(new Set(closedGroups));
    this.montage.set(montage);
    this.path.set(path);
    this.saved.set(path ? montage : null);
    this.upgradedFrom.set(null);
    this.pendingName.set(null);
    this.undoStack.set([]);
    this.redoStack.set([]);
    this.locked.set(false);
    this.generation.update((g) => g + 1);
    void this.library.load(montage.sources);
  }

  /**
   * Applies an edit, recording the previous state for undo. Ignored while locked, unless it only
   * changes how the montage is heard (`listening`: mute, solo, a source found again).
   */
  update(edit: (montage: Montage) => Montage, listening = false): void {
    if (this.locked() && !listening) return;
    const current = this.montage();
    const next = edit(current);
    if (next === current) return;
    if (!keepsLockedClips(current, next)) return this.clipLockRefusals.update((n) => n + 1);
    this.undoStack.update((stack) => [...stack.slice(-HISTORY_LIMIT + 1), current]);
    this.redoStack.set([]);
    this.apply(next);
  }

  /**
   * Continuous edits (e.g. dragging): `preview` shows intermediate states without recording
   * them, `commit` records the whole gesture as one undo step from the state it started on.
   */
  preview(montage: Montage): void {
    if (this.locked()) return;
    // the gestures leave the locked clips alone: this only stops a step that would touch them
    if (!keepsLockedClips(this.montage(), montage)) return this.clipLockRefusals.update((n) => n + 1);
    this.apply(montage);
  }

  commit(from: Montage): void {
    if (this.locked() || this.montage() === from) return;
    this.undoStack.update((stack) => [...stack.slice(-HISTORY_LIMIT + 1), from]);
    this.redoStack.set([]);
  }

  /** Shows a group of tracks closed (one row) or open. */
  closeTrackGroup(groupId: string, closed: boolean): void {
    this.closedGroups.update((ids) => {
      const next = new Set(ids);
      if (closed) next.add(groupId);
      else next.delete(groupId);
      return next;
    });
  }

  /** Applies a structural edit (clips may disappear), dropping the sources left unused. */
  edit(edit: (montage: Montage) => Montage): void {
    this.update((m) => {
      const next = edit(m);
      return next === m ? m : withoutUnusedSources(next);
    });
  }

  /** Adds one track per audio file, decoding the new sources. */
  addAudio(paths: string[]): number {
    const audio = paths.filter(isAudioFile);
    if (!audio.length) return 0;
    const { sources, tracks } = this.tracksFromAudio(audio);
    this.update((m) => ({ ...m, sources: [...m.sources, ...sources], tracks: [...m.tracks, ...tracks] }));
    return audio.length;
  }

  /**
   * Adds audio files to a track, one after the other from `start` (`lengths`: their durations,
   * in seconds, to place them in sequence).
   */
  addAudioToTrack(trackId: string, paths: string[], start: number, lengths: number[]): number {
    const audio = paths.filter(isAudioFile);
    // only on an audio track
    if (!audio.length || !this.montage().tracks.some((t) => t.id === trackId && trackKind(t) === 'audio')) return 0;
    const sources: AudioSource[] = audio.map((path) => ({ id: crypto.randomUUID(), path }));
    let at = start;
    const clips = sources.map((source, i) => {
      const clip = { id: crypto.randomUUID(), sourceId: source.id, start: at, offset: 0, duration: 0 };
      at += lengths[paths.indexOf(audio[i])] ?? 0;
      return clip;
    });
    this.update((m) => ({
      ...m,
      sources: [...m.sources, ...sources],
      tracks: m.tracks.map((t) => (t.id === trackId ? { ...t, clips: [...t.clips, ...clips] } : t)),
    }));
    return audio.length;
  }

  /**
   * Adds a recording to a track at `start` (`length`: its duration, in seconds): a new take of the passage when it
   * covers a clip already there (see `addTake`), otherwise a plain clip.
   */
  addRecording(trackId: string, path: string, start: number, length: number): void {
    if (!this.montage().tracks.some((t) => t.id === trackId && trackKind(t) === 'audio')) return;
    const source: AudioSource = { id: crypto.randomUUID(), path };
    const clip: Clip = { id: crypto.randomUUID(), sourceId: source.id, start, offset: 0, duration: length };
    this.update((m) => addTake({ ...m, sources: [...m.sources, source] }, trackId, clip, this.knownLength));
  }

  /** Adds an empty track at the bottom (to record on it or to drop files on it); returns its id. */
  addTrack(name: string): string {
    const id = crypto.randomUUID();
    this.update((m) => ({ ...m, tracks: [...m.tracks, { id, name, clips: [] }] }));
    return id;
  }

  /** Adds a MIDI track at the bottom playing `instrument`, with its clips; returns its id. */
  addMidiTrack(name: string, instrument: Instrument, clips: MidiClip[] = []): string {
    const id = crypto.randomUUID();
    this.update((m) => ({ ...m, tracks: [...m.tracks, { id, name, kind: 'midi', instrument, clips }] }));
    return id;
  }

  /** Adds a sequence at the bottom, playing `route` (ids of sections); returns its id. */
  addRouteTrack(name: string, route: string[]): string {
    const id = crypto.randomUUID();
    this.update((m) => ({ ...m, tracks: [...m.tracks, { id, name, kind: 'route', route, clips: [] }] }));
    return id;
  }

  /** Points a source to another file (a missing source found again), decoding it. */
  relinkSource(sourceId: string, path: string, fingerprint?: string): void {
    this.update(
      (m) => ({
        ...m,
        sources: m.sources.map((s) => (s.id === sourceId ? { ...s, path, relativePath: undefined, fingerprint: fingerprint ?? s.fingerprint } : s)),
      }),
      true,
    );
    const source = this.montage().sources.find((s) => s.id === sourceId);
    if (source) void this.library.reload(source);
  }

  /** Sets (or, with null, removes) the tempo given by hand to a source. */
  setSourceTempo(sourceId: string, tempo: Tempo | null): void {
    this.update((m) => withSourceTempo(m, sourceId, tempo));
  }

  /**
   * True (and the refusal signalled) when some of the clips, or of the clips of the tracks, are
   * locked: checked before asking to confirm an edit that would then be refused.
   */
  refusesLocked(ids: { clips?: Iterable<string>; tracks?: Iterable<string> }): boolean {
    const clips = new Set(ids.clips);
    const tracks = new Set(ids.tracks);
    const locked = this.montage().tracks.some((t) => t.clips.some((c) => c.locked && (clips.has(c.id) || tracks.has(t.id))));
    if (locked) this.clipLockRefusals.update((n) => n + 1);
    return locked;
  }

  /** Replaces a track with the result of `edit` (`listening`: see `update`). */
  updateTrack(id: string, edit: (track: Track) => Track, listening = false): void {
    this.update((m) => ({ ...m, tracks: m.tracks.map((t) => (t.id === id ? edit(t) : t)) }), listening);
  }

  /** Removes a track and the sources no longer used by any clip. */
  removeTrack(id: string): void {
    this.update((m) => withoutUnusedSources({ ...m, tracks: m.tracks.filter((t) => t.id !== id) }));
  }

  /** Removes a clip (its track stays, also when emptied). */
  removeClip(id: string): void {
    this.removeClips([id]);
  }

  /** Removes clips in one undo step; their tracks stay, also when emptied. */
  removeClips(ids: readonly string[]): void {
    const removed = new Set(ids);
    this.update((m) =>
      withoutUnusedSources({
        ...m,
        tracks: m.tracks.map((t) => (t.clips.some((c) => removed.has(c.id)) ? { ...t, clips: t.clips.filter((c) => !removed.has(c.id)) } : t)),
      }),
    );
  }

  undo(): void {
    const stack = this.undoStack();
    if (this.locked() || !stack.length) return;
    this.redoStack.update((redo) => [...redo, this.montage()]);
    this.undoStack.set(stack.slice(0, -1));
    this.apply(stack[stack.length - 1]);
  }

  redo(): void {
    const stack = this.redoStack();
    if (this.locked() || !stack.length) return;
    this.undoStack.update((undo) => [...undo, this.montage()]);
    this.redoStack.set(stack.slice(0, -1));
    this.apply(stack[stack.length - 1]);
  }

  /** Chooses a new name, applied to the file by the next save (null: back to the file name). */
  rename(name: string | null): void {
    this.pendingName.set(name && name !== (this.title() ?? this.fileName()) ? name : null);
  }

  /**
   * Saves to the given path (adding the montage extension when missing). The title chosen by the
   * user stays when the file has another name.
   */
  async saveAs(path: string): Promise<string> {
    if (!isMontageFile(path)) path = `${path}.${MONTAGE_EXTENSION}`;
    const montage = this.montage();
    const chosen = this.pendingName() ?? this.title();
    const title = chosen === baseName(path) ? null : chosen;
    await writeMontage(this.files, path, this.fileContent(montage, title));
    this.path.set(path);
    this.title.set(title);
    this.saved.set(montage);
    this.upgradedFrom.set(null);
    this.pendingName.set(null);
    return path;
  }

  /** Writes the montage as it is now to `path`, as a copy: the open montage stays on its file, with its changes still to save. */
  async writeCopy(path: string): Promise<void> {
    await writeMontage(this.files, path, this.fileContent(this.montage(), this.title()));
  }

  /** The montage as written to the file, with what is kept outside of it while editing. */
  private fileContent(montage: Montage, title: string | null): Montage {
    const { version, ...content } = this.withLengths(montage);
    const followed = this.playedRoute();
    // a sequence deleted while it was followed is not worth remembering
    const playedRoute = montage.tracks.some((t) => isRouteTrack(t) && t.id === followed) ? followed : null;
    const closedGroups = (montage.trackGroups ?? []).map((g) => g.id).filter((id) => this.closedGroups().has(id));
    return { version, ...(title ? { title } : {}), ...(playedRoute ? { playedRoute } : {}), ...(closedGroups.length ? { closedGroups } : {}), ...content };
  }

  /**
   * The montage with the length of the clips that run to the end of their source written
   * out: a montage opened without its files still knows where its clips end.
   */
  private withLengths(montage: Montage): Montage {
    const length = (sourceId: string) => this.library.ready(sourceId)?.buffer.duration;
    return {
      ...montage,
      tracks: montage.tracks.map((track) => ({
        ...track,
        clips: track.clips.map((clip) => {
          if (!isAudioClip(clip)) return clip;
          const total = clip.duration > 0 ? undefined : length(clip.sourceId);
          return total ? { ...clip, duration: Math.max(0, total - clip.offset) } : clip;
        }),
      })),
    };
  }

  /** Length of an audio clip on the timeline; 0 when unknown (its source not decoded yet) or not an audio clip. */
  private readonly knownLength = (clip: TrackClip): number => {
    if (!isAudioClip(clip)) return 0;
    if (clip.duration > 0) return clip.duration / clipRate(clip);
    const source = this.library.ready(clip.sourceId);
    return source ? Math.max(0, source.buffer.duration - clip.offset) / clipRate(clip) : 0;
  };

  /** The montage with its takes, groups of clips and groups of tracks kept consistent. */
  private normalized(montage: Montage): Montage {
    return normalizeTrackGroups(normalizeGroups(normalizeTakes(montage, this.knownLength)));
  }

  /** Replaces the montage (kept consistent, see `normalized`), decoding the sources it adds. */
  private apply(edited: Montage): void {
    const before = this.montage().sources;
    const montage = this.normalized(edited);
    this.montage.set(montage);
    if (montage.sources !== before) void this.library.sync(montage.sources);
  }

  private tracksFromAudio(paths: string[]): { sources: AudioSource[]; tracks: Track[] } {
    const sources: AudioSource[] = paths.map((path) => ({ id: crypto.randomUUID(), path }));
    const tracks: Track[] = sources.map((source) => ({
      id: crypto.randomUUID(),
      name: baseName(source.path),
      clips: [{ id: crypto.randomUUID(), sourceId: source.id, start: 0, offset: 0, duration: 0 }],
    }));
    return { sources, tracks };
  }
}
