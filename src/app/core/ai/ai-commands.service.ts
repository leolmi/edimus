import { Injectable, inject } from '@angular/core';
import { AudioDevicesService } from '../audio/audio-devices.service';
import { AudioLibraryService } from '../audio/audio-library.service';
import { ExportOptions, ExportService } from '../audio/export.service';
import { MixService } from '../audio/mix.service';
import { PlaybackService } from '../audio/playback.service';
import { ProcessedAudioService } from '../audio/processed-audio.service';
import { BarFileService } from '../audio/bar-file.service';
import { TempoService } from '../audio/tempo.service';
import { beatsPerBar } from '../audio/tempo';
import { anchorOf, barMeter, gridPoints, isVariable, meanBpm, pinBar } from '../audio/tempo-map';
import { type RhythmReport, type TrackOptions, UNCERTAIN_BAR } from '../audio/rhythm';
import { GestureService } from '../gesture.service';
import { EFFECTS, TrackEffect, sanitizeEffects, setTrackEffects } from '../effects/effects';
import { applyCrossfade, findCrossfade } from '../montage/crossfade';
import { copyClips, moveClips, cropToRange, deleteRange, pasteClips, setClipTiming, splitAt, trimClip, withClipLocked, withClipMuted } from '../montage/edits';
import { EnvelopePoint, clipGainAt, withFade } from '../montage/envelope';
import {
  MONTAGE_EXTENSION,
  Montage,
  Track,
  TrackInput,
  audibleTracks,
  beatUnit,
  clipRate,
  copyName,
  fileName,
  isMontageFile,
  isProcessed,
  isSoundTrack,
  toSource,
  toTimeline,
  trackPan,
  trackVolume,
  mixVolume,
  TrackGroup,
  type Clip,
  type InstrumentSound,
  type InstrumentType,
  INSTRUMENT_TYPES,
  type MidiClip,
  type TrackClip,
  type ChartClip,
  clipKind,
  isAudioClip,
  isChartClip,
  isChartTrack,
  isMidiClip,
  isMidiTrack,
  isRouteTrack,
  trackKind,
  MASTER_ID,
  masterVolume,
  withMasterVolume,
  canMute,
  type LeadSheet,
  type LeadSheetItem,
} from '../montage/montage.model';
import { LeadSheetService } from '../leadsheet.service';
import { InstrumentService } from '../instruments/instrument.service';
import { MidiFilesService } from '../midi-files.service';
import { DEFAULT_KITS, DrumKit, defaultInstrument, kitNotes, noteName } from '../instruments/kit';
import { KitCatalogService } from '../instruments/kit-catalog.service';
import { withSound } from '../instruments/sound';
import { SettingsService } from '../settings.service';
import { AvailableKit, KitRegistryService } from '../instruments/kit-registry.service';
import {
  GRID_LEGEND,
  GRID_RESOLUTIONS,
  PIANO_LEGEND,
  PITCHED_LEGEND,
  Pattern,
  applyPattern,
  formatPattern,
  notesIn,
  parsePattern,
  pedalIn,
  repeatPattern,
  rowNote,
  toEvent,
  toPedalEvent,
} from '../instruments/drum-grid';
import { MAX_MIDI_BPM, MIN_MIDI_BPM, sanitizeMidiClip, withMidiClip } from '../montage/midi';
import { addChartClips, chartBarTime, chartBeatTime, chartClips, chartOverlaps, chartTrack, newChartClip, retimeChart, withChartGrid } from '../montage/chart';
import { type ChartIssue, formatChart, isKnownChord, parseChart, withChartText } from '../montage/chart-text';
import { normalizeKey } from '../montage/keys';
import { ChartService } from '../chart.service';
import { I18nService } from '../i18n/i18n.service';
import { chooseTake, takesOf } from '../montage/takes';
import { groupClips, groupOf, ungroupClips, withGroups } from '../montage/groups';
import { MontageService } from '../montage/montage.service';
import { EditService } from '../edit.service';
import { SourceFilesService } from '../montage/source-files.service';
import { FileSystemPort } from '../platform/file-system.port';
import { LinkImportPort } from '../platform/link-import.port';
import { PlatformInfo } from '../platform/platform-info';
import { linkStem } from '../link-import.service';
import { AlignOptions, alignTempo } from '../montage/tempo-align';
import { sortedMarkers, withMarkers } from '../montage/markers';
import { groupTracks, moveTrack, setTrackGroup, toggleMute, toggleSolo, ungroupTracks, updateTrackGroup } from '../montage/track-groups';
import { parseRoute, rowAt, routeText, toMontageTime } from '../montage/route';
import { RouteService } from '../route.service';
import { TimelineService } from '../timeline/timeline.service';

type Params = Record<string, unknown>;
type Handler = (params: Params) => Promise<unknown>;

/** Gains at or below this level (dB) are silence. */
const SILENCE_DB = -100;
const READY_TIMEOUT = 90_000;

const round = (value: number, decimals = 3) => Math.round(value * 10 ** decimals) / 10 ** decimals;
const toDb = (gain: number) => (gain <= 1e-5 ? SILENCE_DB : round(20 * Math.log10(gain), 2));
const fromDb = (db: number) => (db <= SILENCE_DB ? 0 : Math.min(2, Math.pow(10, db / 20)));
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** Bends of the fade shapes (see envelope curve). */
/** Commands refused while the user keeps the montage locked. */
const LOCKED_COMMANDS = new Set([
  'undo',
  'redo',
  'move_clip',
  'duplicate_clips',
  'trim_clip',
  'split',
  'delete_clip',
  'delete_range',
  'crop',
  'set_track',
  'transform_track',
  'set_effects',
  'delete_track',
  'set_envelope',
  'fade',
  'crossfade',
  'set_clip_timing',
  'set_tempo',
  'align_tempo',
  'set_bar_map',
  'add_midi_track',
  'set_midi_clip',
  'set_pattern',
  'import_midi',
  'set_chart',
  'set_route',
  'unroll_route',
  'move_track',
  'choose_take',
  'group_clips',
  'ungroup_clips',
  'set_track_group',
  'ungroup_tracks',
]);

/** Other commands that change the montage or write it: with the ones above, they wait for the end of a gesture of the user. */
const WRITING_COMMANDS = new Set(['new_montage', 'open', 'save', 'lock_clip', 'mute_clip', 'set_markers', 'export_leadsheet']);

/** set_track (or set_track_group) changing only mute and solo: how the montage is heard, allowed while locked. */
const onlyListening = (p: Params) =>
  p['name'] === undefined && p['trackIds'] === undefined && p['volumeDb'] === undefined && p['pan'] === undefined && p['input'] === undefined && p['kit'] === undefined && !SOUND_PARAMS.some((k) => p[k] !== undefined);

/** Parameters of set_track for the sound of an instrument. */
const SOUND_PARAMS = ['attack', 'release', 'dynamics'] as const;

/** A clip sent to a track of another kind. */
const ONE_KIND = 'Each kind of clip goes on its own tracks only: audio clips, MIDI clips, sections of the structure (none on a sequence)';

const FADE_CURVES = { linear: 0, exponential: 4, logarithmic: -4, smooth: 2 } as const;

/**
 * Commands executed for the AI (through the MCP bridge): each one reads or edits the montage of
 * this window with the same services as the interface, so edits are undoable and visible.
 */
@Injectable({ providedIn: 'root' })
export class AiCommandsService {
  private readonly montages = inject(MontageService);
  private readonly files = inject(FileSystemPort);
  private readonly sourceFiles = inject(SourceFilesService);
  private readonly edits = inject(EditService);
  private readonly gestures = inject(GestureService);
  private readonly timeline = inject(TimelineService);
  private readonly library = inject(AudioLibraryService);
  private readonly processed = inject(ProcessedAudioService);
  private readonly tempos = inject(TempoService);
  private readonly barFiles = inject(BarFileService);
  private readonly playback = inject(PlaybackService);
  private readonly mixer = inject(MixService);
  private readonly instruments = inject(InstrumentService);
  private readonly kitRegistry = inject(KitRegistryService);
  private readonly kitCatalog = inject(KitCatalogService);
  private readonly settings = inject(SettingsService);
  private readonly midiFiles = inject(MidiFilesService);
  private readonly charts = inject(ChartService);
  private readonly leadSheets = inject(LeadSheetService);
  private readonly routes = inject(RouteService);
  private readonly exporter = inject(ExportService);
  private readonly devices = inject(AudioDevicesService);
  private readonly links = inject(LinkImportPort);
  private readonly platform = inject(PlatformInfo);
  private readonly i18n = inject(I18nService);

  private readonly length = (clip: TrackClip) => this.timeline.clipLength(clip);
  private stopTimer?: ReturnType<typeof setTimeout>;

  private readonly handlers: Record<string, Handler> = {
    get_state: async () => this.state(),

    // --- project
    new_montage: async (p) => {
      this.ensureDiscardable(p);
      this.montages.reset();
      return this.state();
    },
    open: async (p) => {
      let paths = this.strings(p, 'paths');
      const montagePath = paths.find(isMontageFile);
      // files of missing sources relink them, as in the window
      const relinked = montagePath ? [] : await this.sourceFiles.relink(paths);
      // here also from import_link, after its download
      await this.gestures.ended();
      paths = paths.filter((path) => !relinked.includes(path));
      if (montagePath) {
        this.ensureDiscardable(p);
        await this.montages.openMontage(montagePath);
      } else if (!paths.length) {
        // only relinked files
      } else if (this.montages.locked()) {
        throw new Error('The montage is locked against edits by the user: ask the user to unlock it to add files');
      } else if (p['trackId'] !== undefined) {
        const track = this.track(String(p['trackId']));
        if (trackKind(track) !== 'audio') throw new Error(`Track ${track.id} is not an audio track`);
        const lengths = await Promise.all(paths.map(() => 0));
        this.montages.addAudioToTrack(track.id, paths, Number(p['start'] ?? 0), lengths);
      } else if (!this.montages.addAudio(paths)) {
        throw new Error('None of the paths is an audio file or a .edimus montage (MIDI files: import_midi)');
      }
      await this.waitReady();
      await this.waitTempo();
      await this.gestures.ended();
      if (p['trackId'] !== undefined && !montagePath && paths.length) this.placeInSequence(String(p['trackId']), Number(p['start'] ?? 0), paths.length);
      return this.state();
    },
    import_link: async (p) => {
      if (!this.platform.canImportLinks) throw new Error('This version of edimus cannot import links (desktop app on Windows only)');
      if (this.montages.locked()) throw new Error('The montage is locked against edits by the user: ask the user to unlock it to add files');
      // yt-dlp is downloaded only after the user agrees, from the window
      if (!(await this.links.toolVersion())) {
        throw new Error('yt-dlp is not installed: ask the user to import a link once from Open > From a link, which offers to download it');
      }
      const stem = linkStem(String(p['path']));
      if (!p['overwrite']) {
        for (const ext of ['m4a', 'opus']) {
          if (await this.files.exists(`${stem}.${ext}`)) throw new Error(`${stem}.${ext} exists: pass overwrite true to replace it`);
        }
      }
      const file = await this.links.download(String(p['url']), stem, () => undefined);
      const state = await this.handlers['open']({ paths: [file], trackId: p['trackId'], start: p['start'] });
      return { file, state };
    },
    save: async (p) => {
      let path = (p['path'] as string | undefined) ?? this.montages.path();
      if (!path) throw new Error('The montage was never saved: give a path');
      if (!isMontageFile(path)) path = `${path}.${MONTAGE_EXTENSION}`;
      if (path !== this.montages.path() && !p['overwrite'] && (await this.files.exists(path))) {
        throw new Error(`${path} exists: pass overwrite true to replace it`);
      }
      return { saved: await this.montages.saveAs(path) };
    },
    export: async (p) => {
      const format = String(p['format']) as ExportOptions['format'];
      let path = String(p['path']);
      const extension = format === 'ogg' ? 'ogg' : format;
      if (!path.toLowerCase().endsWith(`.${extension}`)) path = `${path}.${extension}`;
      if (!p['overwrite'] && (await this.files.exists(path))) throw new Error(`${path} exists: pass overwrite true to replace it`);
      await this.waitReady();
      const options: ExportOptions = {
        format,
        channels: (p['channels'] as 1 | 2) ?? this.montages.montage().channels,
        sampleRate: format === 'opus' ? 48000 : ((p['sampleRate'] as number) ?? this.mixer.sampleRate()),
        bitDepth: (p['bitDepth'] as 16 | 24 | 32) ?? 16,
        bitrate: (p['bitrate'] as number) ?? 192,
        quality: (p['quality'] as number) ?? 6,
        normalize: !!p['normalize'],
        trailingSilence: (p['trailingSilence'] as number | undefined) || undefined,
        route: p['route'] !== undefined ? this.routeTrack(String(p['route'])).id : undefined,
      };
      await this.exporter.export(path, options);
      return { exported: path, duration: round(this.exporter.length(options)), options };
    },

    // --- transport and history
    play: async (p) => {
      clearTimeout(this.stopTimer);
      if (p['mode'] !== undefined) {
        const mode = String(p['mode']);
        if (mode === 'loop' && !this.timeline.loopSpan()) {
          throw new Error('loop repeats the selected range, else the clip open in the note editor, else the selected clips: set one first with select {from, to}, show_note_editor or select {clipIds}');
        }
        this.routes.mode.set(mode === 'normal' || mode === 'loop' ? mode : this.routeTrack(mode).id);
      }
      const countIn = p['countIn'] === true;
      const plan = this.routes.active();
      if (plan) {
        if (p['to'] !== undefined) throw new Error('to does not apply along a sequence: use stop, or mode "normal"');
        const pass = p['pass'] !== undefined ? Math.round(Number(p['pass'])) : undefined;
        const row = plan.spans.find((s) => s.row + 1 === pass);
        if (pass !== undefined && !row) throw new Error(`The sequence has ${plan.rows} passes`);
        const start = p['from'] !== undefined ? Number(p['from']) : (row?.from ?? this.playback.position());
        this.playback.play(start, row?.at, countIn);
        return { playing: true, mode: plan.trackId, ...this.routePosition() };
      }
      if (p['pass'] !== undefined) throw new Error('pass applies along a sequence only: give its trackId as mode');
      const from = p['from'] !== undefined ? Number(p['from']) : this.playback.position();
      const wait = this.playback.play(from, undefined, countIn);
      if (p['to'] !== undefined) {
        const to = Number(p['to']);
        if (to <= from) throw new Error('to must be after from');
        this.stopTimer = setTimeout(() => this.playback.pause(), (wait + to - from) * 1000);
      }
      return { playing: true, from: round(from) };
    },
    stop: async () => {
      clearTimeout(this.stopTimer);
      this.playback.pause();
      return { playing: false, playhead: round(this.playback.position()) };
    },
    seek: async (p) => {
      this.playback.seek(Number(p['time']));
      return { playhead: round(this.playback.position()) };
    },
    select: async (p) => {
      const ids = (p['clipIds'] as string[] | undefined) ?? [];
      ids.forEach((id) => this.anyClip(id));
      this.timeline.selectedClipIds.set([...new Set(ids)]);
      if (p['from'] === undefined && p['to'] === undefined) this.timeline.range.set(null);
      else {
        const [start, end] = this.range(p);
        this.timeline.range.set({ start, end });
      }
      return this.selection();
    },
    undo: async () => {
      if (!this.montages.canUndo()) throw new Error('Nothing to undo');
      this.montages.undo();
      return this.state();
    },
    redo: async () => {
      if (!this.montages.canRedo()) throw new Error('Nothing to redo');
      this.montages.redo();
      return this.state();
    },

    // --- clips and tracks
    move_clip: async (p) => {
      const { clip, track } = this.anyClip(String(p['clipId']));
      const start = p['start'] !== undefined ? Number(p['start']) : clip.start;
      const target = p['newTrack'] ? null : p['trackId'] !== undefined ? this.track(String(p['trackId'])) : track;
      if (target && trackKind(target) !== clipKind(clip)) throw new Error(ONE_KIND);
      if (groupOf(clip)) return this.moveGroup(clip, track, start, target);
      if (!target && isChartClip(clip)) throw new Error('A montage has one structure track only');
      this.montages.update((m) => {
        const moved = { ...clip, start };
        const tracks = m.tracks.map((t) => ({ ...t, clips: t.clips.filter((c) => c.id !== clip.id) }));
        if (target) {
          return { ...m, tracks: tracks.map((t) => (t.id === target.id ? { ...t, clips: [...t.clips, moved] } : t)) };
        }
        const name = copyName(track.name, m.tracks.map((t) => t.name));
        const kind = track.kind ? { kind: track.kind, instrument: track.instrument } : {};
        return { ...m, tracks: [...tracks, { id: crypto.randomUUID(), name, ...kind, clips: [moved] }] };
      });
      return this.clipState(clip.id);
    },
    duplicate_clips: async (p) => {
      const named = ((p['clipIds'] as unknown[] | undefined) ?? []).map(String);
      if (!named.length) throw new Error('clipIds is empty');
      named.forEach((id) => this.anyClip(id));
      const montage = this.montages.montage();
      // a clip of a group is copied with its group (the copy is a new group)
      const ids = [...withGroups(montage, new Set(named))];
      const copied = copyClips(montage, new Set(ids), this.length)!;
      const earliest = Math.min(...montage.tracks.flatMap((t) => t.clips.filter((c) => ids.includes(c.id)).map((c) => c.start)));
      const count = Math.max(1, Math.min(100, Math.round(Number(p['count'] ?? 1))));
      const first = p['start'] !== undefined ? Number(p['start']) : earliest + copied.length;
      const trackId = p['trackId'] !== undefined ? this.track(String(p['trackId'])).id : copied.trackId;
      const target = this.track(trackId);
      if (copied.items.some((i) => i.row === 0 && clipKind(i.clip) !== trackKind(target))) throw new Error(ONE_KIND);
      const created: string[] = [];
      this.montages.update((m) => {
        let next = m;
        const row = m.tracks.findIndex((t) => t.id === trackId);
        for (let i = 0; i < count; i++) {
          const pasted = pasteClips(next, copied, first + i * copied.length, row);
          next = pasted.montage;
          created.push(...pasted.ids);
        }
        return next;
      });
      return { clips: created.map((id) => this.clipState(id)) };
    },
    trim_clip: async (p) => {
      const { clip } = this.anyClip(String(p['clipId']));
      // MIDI clips and sections: to the nearest bar line
      const sourceLength = !isAudioClip(clip) ? 0 : this.timeline.sourceLength(clip);
      if (p['start'] !== undefined) {
        this.montages.update((m) => trimClip(m, clip.id, 'start', Number(p['start']), this.length, sourceLength));
      }
      if (p['end'] !== undefined) {
        this.montages.update((m) => trimClip(m, clip.id, 'end', Number(p['end']), this.length, sourceLength));
      }
      return this.clipState(clip.id);
    },
    split: async (p) => {
      const time = Number(p['time']);
      const ids = p['clipIds'] ? new Set(this.strings(p, 'clipIds')) : undefined;
      const before = new Set(this.allClips().map((c) => c.id));
      this.montages.edit((m) => splitAt(m, time, this.length, ids));
      const created = this.allClips().filter((c) => !before.has(c.id));
      if (!created.length) throw new Error(`No clip crosses ${time} s`);
      return { created: created.map((c) => this.clipState(c.id)) };
    },
    delete_clip: async (p) => {
      const { clip } = this.anyClip(String(p['clipId']));
      this.montages.removeClip(clip.id);
      return { deleted: clip.id, duration: round(this.timeline.duration()) };
    },
    delete_range: async (p) => {
      const [from, to] = this.range(p);
      this.montages.edit((m) => deleteRange(m, from, to, this.length));
      return this.state();
    },
    crop: async (p) => {
      const [from, to] = this.range(p);
      this.montages.edit((m) => cropToRange(m, from, to, this.length));
      return this.state();
    },
    set_track: async (p) => {
      if (p['trackId'] === MASTER_ID) {
        const extra = Object.keys(p).filter((k) => k !== 'trackId' && k !== 'volumeDb' && p[k] !== undefined);
        if (extra.length) throw new Error(`The master channel has only volumeDb here (and its effects with set_effects), not ${extra.join(', ')}`);
        if (p['volumeDb'] !== undefined) this.montages.update((m) => withMasterVolume(m, Number(p['volumeDb'])));
        return this.masterState();
      }
      const track = this.track(String(p['trackId']));
      // mute and solo exclude each other, as in the window: switching one on switches the other off
      if (p['muted'] && p['solo']) throw new Error('A track cannot be muted and soloed together');
      if (!isSoundTrack(track) && Object.keys(p).some((k) => k !== 'trackId' && k !== 'name' && p[k] !== undefined)) {
        throw new Error('The structure and the sequences have no sound of their own: only their name can be set here (the route with set_route)');
      }
      const input = p['input'] !== undefined ? await this.trackInput(p['input'] as Params | null) : track.input;
      const kit = p['kit'] !== undefined ? String(p['kit']) : undefined;
      if (kit !== undefined) {
        if (!track.instrument) throw new Error('Only MIDI tracks have an instrument kit');
        const { type } = track.instrument;
        await this.kitRegistry.whenLoaded();
        if (!this.kitRegistry.has(type, kit)) throw new Error(this.unknownKit(type, kit));
      }
      const sound: InstrumentSound = {};
      if (SOUND_PARAMS.some((k) => p[k] !== undefined)) {
        if (!track.instrument) throw new Error('Only MIDI tracks have attack, release and dynamics');
        const pitched = (await this.instruments.info(kit === undefined ? track.instrument : { ...track.instrument, kit })).pitched;
        if (!pitched && (p['attack'] !== undefined || p['release'] !== undefined)) throw new Error('Attack and release are for the pitched instruments: the drums have only dynamics');
        if (p['attack'] !== undefined) sound.attack = Number(p['attack']) / 100;
        if (p['release'] !== undefined) sound.release = p['release'] === null ? undefined : Number(p['release']);
        if (p['dynamics'] !== undefined) sound.dynamics = Number(p['dynamics']) / 100;
      }
      const changed = Object.keys(sound).length > 0;
      this.montages.updateTrack(track.id, (t) => ({
        ...t,
        name: p['name'] !== undefined ? String(p['name']) : t.name,
        muted: p['muted'] !== undefined ? !!p['muted'] : p['solo'] ? false : t.muted,
        solo: p['solo'] !== undefined ? !!p['solo'] : p['muted'] ? false : t.solo,
        volume: p['volumeDb'] !== undefined ? (Number(p['volumeDb']) === 0 ? undefined : fromDb(Number(p['volumeDb']))) : t.volume,
        pan: p['pan'] !== undefined ? Math.max(-1, Math.min(1, Number(p['pan']) / 100)) || undefined : t.pan,
        input,
        // the same object when the kit stays: the playback goes on without scheduling again
        instrument:
          t.instrument && (changed || (kit !== undefined && kit !== t.instrument.kit)) ? withSound({ ...t.instrument, kit: kit ?? t.instrument.kit }, sound) : t.instrument,
      }), onlyListening(p));
      return this.trackState(this.track(track.id));
    },
    transform_track: async (p) => {
      const track = this.track(String(p['trackId']));
      if (!track.instrument) throw new Error('Only MIDI tracks have an instrument to change');
      if (track.instrument.type === 'drums') throw new Error('The pieces of the drums are not pitches: a drum track cannot become another instrument');
      await this.kitRegistry.whenLoaded();
      const kit = String(p['kit']);
      const type = this.kitRegistry.entry(kit)?.instrument;
      if (!type) throw new Error(`Kit ${kit} is not installed (see list_instruments)`);
      if (type === 'drums') throw new Error('A track with pitches cannot become a drum track');
      if (type === track.instrument.type) throw new Error(`${kit} is a kit of the same instrument: use set_track {trackId, kit}`);
      const done = this.edits.transformTrack(track.id, kit, {
        octaves: p['octaves'] !== undefined ? Number(p['octaves']) : undefined,
        copy: p['copy'] !== undefined ? !!p['copy'] : undefined,
      });
      if (!done) throw new Error('The track cannot be transformed');
      const { pedal, ...report } = done.report;
      return { ...this.trackState(this.track(done.trackId)), transformed: { copy: done.copy, ...report, ...(pedal ? { pedalRemoved: true } : {}) } };
    },
    set_effects: async (p) => {
      const master = p['trackId'] === MASTER_ID;
      const track = master ? undefined : this.track(String(p['trackId']));
      if (track && !isSoundTrack(track)) throw new Error('The structure and the sequences have no sound of their own: no effects');
      // ids kept for the effects of the same type in the same position (their values merge)
      const current = (track ? track.effects : this.montages.montage().master?.effects) ?? [];
      const given = ((p['effects'] as Partial<TrackEffect>[]) ?? []).map((e, i) => {
        const same = current[i]?.type === e.type ? current[i] : undefined;
        return { ...e, id: same?.id, params: { ...(same?.params ?? {}), ...(e.params ?? {}) } };
      });
      this.montages.update((m) => setTrackEffects(m, track?.id ?? MASTER_ID, sanitizeEffects(given) ?? []));
      return track ? this.trackState(this.track(track.id)) : this.masterState();
    },
    list_inputs: async () => {
      await this.devices.refresh();
      return this.devices.inputs().map((d) => ({ id: d.id, name: d.label }));
    },
    list_effects: async () =>
      EFFECTS.map((d) => ({
        type: d.type,
        params: d.params.map((p) =>
          p.kind === 'choice'
            ? { id: p.id, options: p.options, default: p.default }
            : { id: p.id, unit: p.unit, min: p.min, max: p.max, default: p.default },
        ),
        presets: d.presets.map((p) => ({ name: p.name.replace('fx.preset.', ''), params: p.params })),
      })),
    move_track: async (p) => {
      const track = this.track(String(p['trackId']));
      this.montages.update((m) => moveTrack(m, track.id, Math.round(Number(p['index']))));
      return { tracks: this.montages.montage().tracks.map((t) => ({ id: t.id, name: t.name, ...(t.group ? { group: t.group } : {}) })) };
    },
    delete_track: async (p) => {
      const track = this.track(String(p['trackId']));
      this.montages.removeTrack(track.id);
      return { deleted: track.id };
    },

    // --- MIDI tracks and virtual instruments
    list_instruments: async (p) => {
      await this.kitRegistry.whenLoaded();
      const infos = async (type: InstrumentType) => this.kitRegistry.kits(type).map((e) => this.kitInfo(e));
      const kits = Object.fromEntries(await Promise.all(INSTRUMENT_TYPES.map(async (type) => [type, await infos(type)] as const)));
      const legends = Object.fromEntries(INSTRUMENT_TYPES.map((type) => [type, type === 'drums' ? GRID_LEGEND : type === 'piano' ? PIANO_LEGEND : PITCHED_LEGEND]));
      const listed = { ...kits, grid: { ...legends, resolutions: GRID_RESOLUTIONS } };
      if (!p['catalog']) return listed;
      // the catalog is read from the network only when asked
      const catalog = await this.kitCatalog.load();
      if (!catalog) return { ...listed, catalog: { error: this.kitCatalog.error() } };
      const language = this.settings.language();
      return {
        ...listed,
        catalog: catalog
          .map((k) => ({ k, status: this.kitCatalog.status(k) }))
          .filter(({ status }) => status !== 'installed')
          .map(({ k, status }) => ({
            kit: k.id,
            instrument: k.instrument,
            version: k.version,
            name: k.label?.[language] ?? k.id,
            summary: k.summary?.[language],
            license: k.license,
            sizeMB: Math.round(this.kitCatalog.size(k) / 1e5) / 10,
            status: status === 'update' ? 'update available' : status === 'newer' ? 'needs a newer edimus' : 'not installed',
          })),
      };
    },
    install_kit: async (p) => {
      const id = String(p['kit'] ?? '');
      await this.kitRegistry.whenLoaded();
      const result = await this.kitCatalog.installIds([id]);
      if (result.error) throw new Error(`Kit ${id} not installed: ${result.error}`);
      if (result.cancelled) throw new Error(`Download of kit ${id} cancelled`);
      if (result.unknown.length) throw new Error(`Kit ${id} is not in the catalog (or needs a newer edimus); see list_instruments with catalog: true`);
      const entry = this.kitRegistry.entry(id);
      return { installed: result.installed.includes(id), alreadyInstalled: !result.installed.includes(id), kit: entry ? this.kitInfo(entry) : id };
    },
    add_midi_track: async (p) => {
      const type = (p['instrument'] ?? 'drums') as InstrumentType;
      if (!INSTRUMENT_TYPES.includes(type)) throw new Error(`instrument must be one of ${INSTRUMENT_TYPES.join(', ')}`);
      const kit = p['kit'] !== undefined ? String(p['kit']) : DEFAULT_KITS[type];
      await this.kitRegistry.whenLoaded();
      if (!this.kitRegistry.has(type, kit)) throw new Error(this.unknownKit(type, kit));
      const name = p['name'] !== undefined ? String(p['name']) : this.i18n.t(`midi.${type}`);
      const id = this.montages.addMidiTrack(name, { type, kit });
      return this.trackState(this.track(id));
    },
    set_midi_clip: async (p) => {
      const given = (key: string) => (p[key] !== undefined ? Number(p[key]) : undefined);
      const unit = given('beatUnit');
      if (unit !== undefined && unit !== 4 && unit !== 8) throw new Error('beatUnit must be 4 (x/4 meters) or 8 (x/8 meters, the beat is an eighth)');
      if (p['clipId'] !== undefined) {
        const { clip } = this.midiClip(String(p['clipId']));
        // the notes keep their beats: fewer bars drop the notes left outside
        const next = sanitizeMidiClip({
          ...clip,
          start: given('start') ?? clip.start,
          bpm: given('bpm') ?? clip.bpm,
          beatsPerBar: given('beatsPerBar') ?? clip.beatsPerBar,
          beatUnit: (unit ?? clip.beatUnit) as 8 | undefined,
          bars: given('bars') ?? clip.bars,
          swing: given('swing') ?? clip.swing,
          humanize: given('humanize') ?? clip.humanize,
        })!;
        this.replaceMidiClip(next);
        return this.clipState(clip.id);
      }
      if (p['trackId'] === undefined) throw new Error('Give clipId to change a clip, or trackId to create one');
      const track = this.track(String(p['trackId']));
      if (!isMidiTrack(track)) throw new Error(`Track ${track.id} is not a MIDI track: create one with add_midi_track`);
      // a new clip follows the last one of the track, with its tempo and meter
      const last = [...track.clips].filter(isMidiClip).sort((a, b) => a.start + this.length(a) - (b.start + this.length(b))).at(-1);
      const clip = sanitizeMidiClip({
        kind: 'midi',
        id: crypto.randomUUID(),
        start: given('start') ?? (last ? last.start + this.length(last) : 0),
        bpm: given('bpm') ?? last?.bpm ?? 120,
        beatsPerBar: given('beatsPerBar') ?? last?.beatsPerBar ?? 4,
        beatUnit: (unit ?? last?.beatUnit) as 8 | undefined,
        bars: given('bars') ?? 4,
        notes: [],
        swing: given('swing'),
        humanize: given('humanize'),
      })!;
      this.montages.updateTrack(track.id, (t) => ({ ...t, clips: [...t.clips, clip] }));
      return this.clipState(clip.id);
    },
    get_pattern: async (p) => {
      const { clip, kit } = await this.midiClipKit(String(p['clipId']));
      const from = Math.max(1, Math.round(Number(p['fromBar'] ?? 1))) - 1;
      const to = Math.min(clip.bars, Math.round(Number(p['toBar'] ?? clip.bars)));
      if (to <= from) throw new Error(`Bars ${from + 1}-${to} are outside the clip (bars 1-${clip.bars})`);
      if (p['format'] === 'events') {
        return { clipId: clip.id, bpm: clip.bpm, beatsPerBar: clip.beatsPerBar, beatUnit: beatUnit(clip), bars: clip.bars, events: notesIn(clip, from, to).map((n) => toEvent(clip, kit, n)), ...(kit.polyphonic ? { pedal: pedalIn(clip, from, to).map((s) => toPedalEvent(clip, s)) } : {}) };
      }
      return formatPattern(clip, kit, from, to, p['resolution'] !== undefined ? Number(p['resolution']) : undefined);
    },
    set_pattern: async (p) => {
      const { clip, kit } = await this.midiClipKit(String(p['clipId']));
      const mode = (p['mode'] as 'replace' | 'merge' | 'overwrite' | undefined) ?? 'replace';
      if (!['replace', 'merge', 'overwrite'].includes(mode)) throw new Error('mode must be replace, merge or overwrite');
      const firstBar = Math.max(1, Math.round(Number(p['fromBar'] ?? 1))) - 1;
      let pattern: Pattern;
      if (typeof p['pattern'] === 'string') {
        pattern = parsePattern(p['pattern'], kit, clip.beatsPerBar, Number(p['resolution'] ?? 16), firstBar, beatUnit(clip));
      } else if (Array.isArray(p['events']) || Array.isArray(p['pedal'])) {
        pattern = this.eventsPattern(clip, kit, p);
      } else {
        throw new Error('Give pattern (grid text), events or pedal');
      }
      pattern = repeatPattern(pattern, clip.beatsPerBar, Math.max(1, Math.round(Number(p['repeat'] ?? 1))));
      this.replaceMidiClip(applyPattern(clip, pattern, mode));
      // the bars written, read back as a check
      const covers = [...pattern.covers, ...pattern.pedalCovers];
      const written = this.midiClip(clip.id).clip;
      const from = Math.floor(Math.min(...covers.map((c) => c.from)) / written.beatsPerBar + 1e-9);
      const to = Math.min(written.bars, Math.ceil(Math.max(...covers.map((c) => c.to)) / written.beatsPerBar - 1e-9));
      const state = this.clipState(clip.id);
      const grown = written.bars > clip.bars ? ` (grown from ${clip.bars})` : '';
      const summary = `# clip ${clip.id}: ${written.bars} bars${grown}, ${state.start}-${state.end} s, ${written.notes.length} notes`;
      return to > from ? `${summary}\n${formatPattern(written, kit, from, to)}` : summary;
    },
    // only shows: allowed also on a locked montage
    show_note_editor: async (p) => {
      if (p['clipId'] === undefined || p['clipId'] === null) {
        this.timeline.midiEditorClipId.set(null);
        return { open: null };
      }
      const { clip } = this.midiClip(String(p['clipId']));
      this.timeline.selectClip(clip.id);
      this.timeline.midiEditorClipId.set(clip.id);
      this.timeline.showSpan(clip.start, clip.start + this.length(clip));
      return { open: clip.id };
    },
    import_midi: async (p) => {
      const path = String(p['path']);
      const trackId = p['trackId'] !== undefined ? this.track(String(p['trackId'])).id : undefined;
      const result = await this.midiFiles.import(path, Number(p['start'] ?? 0), trackId);
      if (!result.clips.length) throw new Error(`No drums, bass, piano, trumpet, trombone or sax in ${path}: for now only those parts of a MIDI file are imported`);
      return {
        tracks: result.tracks.map((t) => ({ ...this.trackState(this.track(t.trackId)), clipIds: t.clips.map((c) => c.id) })),
        clipIds: result.clips.map((c) => c.id),
        ...(result.skipped ? { skippedParts: result.skipped, note: 'parts of instruments other than drums, bass, piano, trumpet, trombone and sax are not imported yet' } : {}),
        ...(result.folded ? { foldedNotes: result.folded, foldedNote: 'bass, piano, trumpet, trombone or sax notes out of the range of the kit moved by octaves into it' } : {}),
        ...(result.approximated ? { approximated: 'tempo changes off the bar lines were ignored: the notes keep their beats' } : {}),
      };
    },
    // writes a file, the montage stays as it is: allowed also on a locked montage
    export_midi: async (p) => {
      let path = String(p['path']);
      if (!/\.midi?$/i.test(path)) path = `${path}.mid`;
      if (!p['overwrite'] && (await this.files.exists(path))) throw new Error(`${path} exists: pass overwrite true to replace it`);
      const clipIds = p['clipIds'] !== undefined ? this.strings(p, 'clipIds') : undefined;
      const trackIds = p['trackIds'] !== undefined ? this.strings(p, 'trackIds') : undefined;
      const clips = await this.midiFiles.export(path, { clipIds, trackIds });
      return { exported: path, clips };
    },

    // --- structure: sections, chords, remarks
    get_chart: async () => this.chartState(),
    set_chart: async (p) => {
      const given = (p['sections'] as Params[] | undefined) ?? [];
      if (!Array.isArray(given) || (!given.length && !p['replace'])) throw new Error('sections must be a non-empty list');
      await this.waitTempo();
      await this.gestures.ended();
      const montage = this.montages.montage();
      // the sections as they become, one after the other: a new one goes on from those before it
      let clips = p['replace'] ? [] : chartClips(montage);
      const touched: string[] = [];
      given.forEach((s, index) => {
        const clip = this.chartSection(s, clips, index + 1);
        touched.push(clip.id);
        clips = [...clips.filter((c) => c.id !== clip.id), clip].sort((a, b) => a.start - b.start);
      });
      const track = chartTrack(montage);
      // a structure written anew has other sections: the sequences go on with the ones of the same name
      const before = chartClips(montage);
      const renewed = (route: string[]) => {
        const { route: next, unknown } = parseRoute(clips, routeText(before, route));
        return unknown ? route : next;
      };
      this.montages.update((m) =>
        track
          ? {
              ...m,
              tracks: m.tracks.map((t) => (t.id === track.id ? { ...t, clips } : p['replace'] && t.route?.length ? { ...t, route: renewed(t.route) } : t)),
            }
          : addChartClips(m, clips, this.i18n.t('chart.track')),
      );
      return this.chartState(new Set(touched));
    },
    set_route: async (p) => {
      const sections = this.routes.sections();
      if (!sections.length) throw new Error('A sequence goes along the sections of the structure: write them first with set_chart');
      const given = p['trackId'] !== undefined ? this.routeTrack(String(p['trackId'])) : undefined;
      let route: string[] | undefined;
      if (p['route'] !== undefined) {
        const read = parseRoute(sections, String(p['route']));
        if (read.unknown) {
          const names = sections.map((s, i) => `#${i + 1} ${s.name || '(no name)'}`).join(', ');
          throw new Error(`No section is called "${read.unknown}". Sections: ${names}`);
        }
        if (!read.route.length) throw new Error('The route has no sections');
        route = read.route;
      }
      const name = p['name'] !== undefined ? String(p['name']) : undefined;
      if (!given) return this.trackState(this.track(this.routes.add(route, name)));
      this.montages.updateTrack(given.id, (t) => ({ ...t, name: name ?? t.name, route: route ?? t.route }));
      return this.trackState(this.track(given.id));
    },

    unroll_route: async (p) => {
      const track = this.routeTrack(String(p['trackId']));
      if (!this.routes.plan(track.id)) throw new Error('The sequence plays no section: nothing to unroll');
      if (!this.edits.unrollRoute(track.id)) throw new Error('Not unrolled: a locked clip would move (unlock it with lock_clip)');
      return this.state();
    },

    // --- lead sheet
    get_leadsheet: async (p) => this.leadSheetState(this.leadSheetSettings(p), true),
    // allowed on a locked montage too, with the choices it has
    export_leadsheet: async (p) => {
      const settings = this.leadSheetSettings(p);
      const given = ['composer', 'style', 'key', 'routeTrackId'].filter((k) => p[k] !== undefined);
      if (given.length && this.montages.locked()) throw new Error(`The montage is locked against edits by the user: ${given.join(', ')} cannot be saved in it`);
      const exported = await this.leadSheets.exportPdf(settings, String(p['path']), !!p['overwrite']);
      if (given.length || p['sheets'] !== undefined) {
        // a drag may have begun meanwhile
        await this.gestures.ended();
        this.leadSheets.save(settings);
      }
      return { exported, ...this.leadSheetState(settings) };
    },

    // --- volume
    set_envelope: async (p) => {
      const { clip } = this.clip(String(p['clipId']));
      // timeline seconds from the AI, source seconds in the clip
      const points = ((p['points'] as { time: number; gainDb: number; curve?: number }[]) ?? [])
        .map((point) => ({ time: toSource(clip, point.time), gain: fromDb(point.gainDb), curve: point.curve || undefined }))
        .sort((a, b) => a.time - b.time);
      this.setClipEnvelope(clip.id, points);
      return this.clipState(clip.id);
    },
    fade: async (p) => {
      const { clip } = this.clip(String(p['clipId']));
      const inward = p['type'] === 'in';
      const end = clip.start + this.length(clip);
      let from: number;
      let to: number;
      if (p['length'] !== undefined) {
        // at the start (in) or at the end (out) of the clip
        const length = Math.min(end - clip.start, Number(p['length']));
        [from, to] = inward ? [clip.start, clip.start + length] : [end - length, end];
      } else {
        [from, to] = this.range(p);
      }
      const shape = (p['shape'] as keyof typeof FADE_CURVES) ?? 'linear';
      this.setClipEnvelope(clip.id, withFade(clip.envelope, toSource(clip, from), toSource(clip, to), inward, FADE_CURVES[shape]));
      return this.clipState(clip.id);
    },
    crossfade: async (p) => {
      const ids = p['clipIds'] as string[] | undefined;
      if (ids) ids.forEach((id) => this.clip(id));
      const [from, to] = ids && p['from'] === undefined && p['to'] === undefined ? [0, Infinity] : this.range(p);
      const crossfade = findCrossfade(this.montages.montage(), from, to, this.length, ids && new Set(ids));
      if (!crossfade) throw new Error('No clip ends in [from, to] over another clip starting there (among clipIds when given)');
      this.montages.update((m) => applyCrossfade(m, crossfade));
      return {
        from: round(crossfade.from),
        to: round(crossfade.to),
        fadeOut: this.clipState(crossfade.outClip.id),
        fadeIn: this.clipState(crossfade.inClip.id),
      };
    },

    // --- speed, pitch, tempo
    set_clip_timing: async (p) => {
      const { clip } = this.clip(String(p['clipId']));
      let rate = clipRate(clip);
      if (p['rate'] !== undefined) rate = Number(p['rate']);
      else if (p['length'] !== undefined) rate = (this.length(clip) * clipRate(clip)) / Number(p['length']);
      else if (p['bpm'] !== undefined) {
        await this.waitTempo([clip.sourceId]);
        await this.gestures.ended();
        const tempo = this.tempos.sourceTempo(clip.sourceId);
        if (!tempo) throw new Error('The tempo of this clip is unknown: set it with set_tempo first');
        rate = Number(p['bpm']) / meanBpm(tempo);
      }
      rate = Math.min(4, Math.max(0.25, Math.round(rate * 10000) / 10000));
      const pitch = p['pitch'] !== undefined ? Number(p['pitch']) : (clip.pitch ?? 0);
      const varispeed = p['mode'] !== undefined ? p['mode'] === 'varispeed' : !!clip.varispeed;
      const sourceLength = this.timeline.sourceLength(clip);
      this.montages.update((m) => setClipTiming(m, clip.id, rate, pitch, sourceLength, varispeed));
      await this.waitReady();
      return this.clipState(clip.id);
    },
    set_tempo: async (p) => {
      const { clip } = this.clip(String(p['clipId']));
      await this.waitTempo([clip.sourceId]);
      await this.gestures.ended();
      if (p['reset']) {
        this.montages.setSourceTempo(clip.sourceId, null);
      } else {
        const current = this.tempos.sourceTempo(clip.sourceId);
        const bpm = p['bpm'] !== undefined ? Number(p['bpm']) : current?.bpm;
        if (!bpm) throw new Error('No tempo known for this source: give bpm');
        const offset = p['firstBeat'] !== undefined ? Number(p['firstBeat']) : (current?.offset ?? 0);
        this.montages.setSourceTempo(clip.sourceId, { bpm, offset, confidence: 1 });
      }
      this.timeline.beatGrid.set(true);
      return this.sourceState(clip.sourceId);
    },
    align_tempo: async (p) => {
      const options: AlignOptions = {
        referenceId: this.anyClip(String(p['referenceClipId'])).clip.id,
        targetIds: this.strings(p, 'targetClipIds').map((id) => this.anyClip(id).clip.id),
        target: (p['target'] as AlignOptions['target']) ?? 'reference',
        customBpm: p['bpm'] !== undefined ? Number(p['bpm']) : undefined,
        varispeed: p['mode'] === 'varispeed',
        alignBars: p['alignBars'] !== false,
      };
      await this.waitTempo();
      await this.gestures.ended();
      for (const id of [options.referenceId, ...options.targetIds]) {
        const { clip } = this.anyClip(id);
        if (isChartClip(clip)) throw new Error(`Clip ${id} is a section of the structure: put it on the bars of a clip with set_chart {sections: [{clipId, gridFrom}]}`);
        if (isAudioClip(clip) && !this.tempos.sourceTempo(clip.sourceId)) throw new Error(`Tempo of clip ${id} unknown: set it with set_tempo`);
      }
      this.montages.update((m) =>
        alignTempo(m, options, {
          tempoOf: (sourceId) => this.tempos.sourceTempo(sourceId),
          length: this.length,
          sourceLength: (clip) => this.timeline.sourceLength(clip),
        }),
      );
      this.timeline.beatGrid.set(true);
      await this.waitReady();
      return { clips: [options.referenceId, ...options.targetIds].map((id) => this.clipState(id)) };
    },

    // --- analysis
    analyze_levels: async (p) => {
      const { samples, start, sampleRate } = await this.signal(p);
      const windows = Math.min(500, Math.max(1, Number(p['windows'] ?? 40)));
      const size = Math.max(1, Math.floor(samples[0].length / windows));
      const result = [];
      for (let w = 0; w < windows && w * size < samples[0].length; w++) {
        let peak = 0;
        let sum = 0;
        let count = 0;
        for (const channel of samples) {
          for (let i = w * size; i < Math.min(channel.length, (w + 1) * size); i++) {
            const v = Math.abs(channel[i]);
            if (v > peak) peak = v;
            sum += v * v;
            count++;
          }
        }
        result.push({
          from: round(start + (w * size) / sampleRate),
          to: round(start + ((w + 1) * size) / sampleRate),
          peakDb: toDb(peak),
          rmsDb: toDb(Math.sqrt(sum / Math.max(1, count))),
        });
      }
      return { windows: result };
    },
    find_silence: async (p) => {
      const { samples, start, sampleRate } = await this.signal(p);
      const threshold = fromDb(Number(p['thresholdDb'] ?? -45));
      const minDuration = Number(p['minDuration'] ?? 0.5);
      // 10 ms blocks: silent when their peak stays under the threshold
      const block = Math.max(1, Math.round(sampleRate / 100));
      const silences: { from: number; to: number; duration: number }[] = [];
      let silentFrom: number | null = null;
      const total = samples[0].length;
      for (let b = 0; b * block < total; b++) {
        let peak = 0;
        for (const channel of samples) {
          for (let i = b * block; i < Math.min(total, (b + 1) * block); i++) peak = Math.max(peak, Math.abs(channel[i]));
        }
        const at = b * block;
        if (peak < threshold) silentFrom ??= at;
        else if (silentFrom !== null) {
          this.pushSilence(silences, silentFrom, at, start, sampleRate, minDuration);
          silentFrom = null;
        }
      }
      if (silentFrom !== null) this.pushSilence(silences, silentFrom, total, start, sampleRate, minDuration);
      return { thresholdDb: Number(p['thresholdDb'] ?? -45), silences };
    },
    get_beats: async (p) => {
      const { clip } = this.clip(String(p['clipId']));
      await this.waitTempo([clip.sourceId]);
      const tempo = this.tempos.sourceTempo(clip.sourceId);
      if (!tempo) throw new Error('The tempo of this clip is unknown (not detected yet, or not rhythmic): use set_tempo');
      const rate = clipRate(clip);
      const end = clip.start + this.length(clip);
      const from = Math.max(clip.start, Number(p['from'] ?? clip.start));
      const to = Math.min(end, Number(p['to'] ?? end));
      const beats: { time: number; bar?: number; anchor?: 'manual' | 'auto'; meter?: number; uncertain?: true }[] = [];
      for (const point of gridPoints(tempo, 'beat', toSource(clip, from), toSource(clip, to))) {
        const time = toTimeline(clip, point.time);
        if (time >= to || beats.length >= 400) break;
        if (point.index) {
          beats.push({ time: round(time) });
          continue;
        }
        // downbeats carry the bar number shown on the grid (from 1) and whether they are pinned
        const anchor = anchorOf(tempo, point.bar);
        const meter = barMeter(tempo, point.bar);
        beats.push({
          time: round(time),
          bar: point.bar + 1,
          ...(anchor ? { anchor: anchor.auto ? 'auto' : 'manual' } : {}),
          ...(meter !== beatsPerBar(tempo) ? { meter } : {}),
          ...(anchor?.confidence !== undefined && anchor.confidence < UNCERTAIN_BAR ? { uncertain: true as const } : {}),
        });
      }
      // passages with no pulse: no beats there
      const free = (tempo.regions ?? [])
        .map((r) => ({ from: Math.max(from, round(toTimeline(clip, r.from))), to: Math.min(to, round(toTimeline(clip, r.to))) }))
        .filter((r) => r.to > r.from);
      return { bpm: round(meanBpm(tempo) * rate, 2), meter: beatsPerBar(tempo), variable: isVariable(tempo), ...(free.length ? { free } : {}), beats };
    },
    analyze_rhythm: async (p) => {
      const { clip } = this.clip(String(p['clipId']));
      await this.waitTempo([clip.sourceId]);
      if (!this.tempos.sourceTempo(clip.sourceId)) throw new Error('The tempo of this clip is unknown: set it with set_tempo first');
      const result = await this.edits.analyzeBars(clip.sourceId, this.trackOptions(clip, p));
      if (!result) throw new Error('The rhythm of this clip cannot be analysed now (audio not ready, or a tracking in progress)');
      return this.rhythmState(clip, result.report);
    },
    set_bar_map: async (p) => {
      const { clip } = this.clip(String(p['clipId']));
      await this.waitTempo([clip.sourceId]);
      await this.gestures.ended();
      const tempo = this.tempos.sourceTempo(clip.sourceId);
      if (!tempo) throw new Error('The tempo of this clip is unknown: set it with set_tempo first');
      const bar = p['bar'] !== undefined ? Math.round(Number(p['bar'])) - 1 : undefined;
      switch (p['action']) {
        case 'track': {
          const report = await this.edits.trackBars(clip.sourceId, this.trackOptions(clip, p));
          return { ...this.sourceState(clip.sourceId), ...(report ? { rhythm: this.rhythmState(clip, report) } : {}) };
        }
        case 'pin': {
          if (bar === undefined || p['time'] === undefined) throw new Error('pin needs bar and time');
          const minBar = (60 / 400) * beatsPerBar(tempo);
          this.montages.setSourceTempo(clip.sourceId, pinBar(tempo, bar, toSource(clip, Number(p['time'])), minBar));
          break;
        }
        case 'unpin':
          if (bar === undefined) throw new Error('unpin needs bar');
          this.edits.unpinBar(clip.sourceId, bar);
          break;
        case 'steady':
          this.edits.steadyTempo(clip.sourceId);
          break;
        case 'reset':
          this.edits.clearAnchors(clip.sourceId);
          break;
        case 'clearAuto':
          this.edits.clearAnchors(clip.sourceId, true);
          break;
        case 'save': {
          const path = await this.barFiles.save(clip.sourceId);
          if (!path) throw new Error('The bar file was not saved');
          return { ...this.sourceState(clip.sourceId), barFile: path };
        }
        case 'load': {
          const path = await this.barFiles.load(clip.sourceId);
          if (!path) throw new Error('No bar file was loaded');
          return { ...this.sourceState(clip.sourceId), barFile: path };
        }
        default:
          throw new Error('action must be track, pin, unpin, reset, clearAuto, steady, save or load');
      }
      this.timeline.beatGrid.set(true);
      return this.sourceState(clip.sourceId);
    },
    snapshot: async () => this.snapshot(),

    // --- lock of a clip (it only protects: allowed also on a locked montage)
    lock_clip: async (p) => {
      const { clip } = this.anyClip(String(p['clipId']));
      this.montages.update((m) => withClipLocked(m, clip.id, p['locked'] !== false), true);
      return this.clipState(clip.id);
    },

    // --- mute of a clip (like the mute of a track: allowed also on a locked montage)
    mute_clip: async (p) => {
      const { clip } = this.anyClip(String(p['clipId']));
      if (!canMute(clip)) throw new Error('A section of the structure does not play: it cannot be muted');
      this.montages.update((m) => withClipMuted(m, clip.id, p['muted'] !== false), true);
      return this.clipState(clip.id);
    },

    // --- groups of tracks
    set_track_group: async (p) => {
      if (p['muted'] && p['solo']) throw new Error('A group cannot be muted and soloed together');
      const before = this.montages.montage();
      const existing = p['groupId'] !== undefined ? this.trackGroup(String(p['groupId'])) : undefined;
      const name = p['name'] !== undefined ? String(p['name']).trim() : existing?.name;
      if (!name) throw new Error('Give the group a name');
      let next = before;
      let id = existing?.id ?? '';
      if (p['trackIds'] !== undefined || !existing) {
        const ids = p['trackIds'] !== undefined ? this.strings(p, 'trackIds') : [];
        for (const trackId of ids) if (!isSoundTrack(this.track(trackId))) throw new Error('The structure and the sequences cannot be in a group');
        const done = setTrackGroup(before, name, new Set(ids), existing?.id);
        if (!done) throw new Error('A group needs at least one track (trackIds)');
        ({ montage: next, id } = done);
      } else if (name !== existing.name) next = updateTrackGroup(next, id, { name });
      const group = next.trackGroups!.find((g) => g.id === id)!;
      if (p['muted'] !== undefined && !!p['muted'] !== !!group.muted) next = toggleMute(next, id);
      if (p['solo'] !== undefined && !!p['solo'] !== !!group.solo) next = toggleSolo(next, id, false);
      if (p['volumeDb'] !== undefined) next = updateTrackGroup(next, id, { volume: Number(p['volumeDb']) === 0 ? undefined : fromDb(Number(p['volumeDb'])) });
      this.montages.update(() => next, onlyListening(p));
      // how it is shown, not an edit
      if (p['closed'] !== undefined) this.edits.closeTrackGroup(id, !!p['closed']);
      return this.trackGroupState(this.trackGroup(id));
    },
    ungroup_tracks: async (p) => {
      const group = this.trackGroup(String(p['groupId']));
      const ids = groupTracks(this.montages.montage(), group.id).map((t) => t.id);
      this.montages.update((m) => ungroupTracks(m, group.id));
      return { tracks: ids.map((id) => this.trackState(this.track(id))) };
    },

    // --- groups of clips
    group_clips: async (p) => {
      const ids = this.strings(p, 'clipIds');
      ids.forEach((id) => this.anyClip(id));
      const result = groupClips(this.montages.montage(), new Set(ids));
      if (!result) throw new Error('A group needs at least two clips that are not sections of the structure');
      this.montages.update(() => result.montage);
      if (this.montages.montage() !== result.montage) throw new Error('Not grouped');
      return { group: result.group, clips: result.ids.map((id) => this.clipState(id)) };
    },
    ungroup_clips: async (p) => {
      const ids = this.strings(p, 'clipIds');
      ids.forEach((id) => this.anyClip(id));
      const before = this.montages.montage();
      const members = [...withGroups(before, new Set(ids))];
      const next = ungroupClips(before, new Set(ids));
      if (next === before) throw new Error('None of these clips is in a group');
      this.montages.update(() => next);
      return { clips: members.map((id) => this.clipState(id)) };
    },

    // --- takes
    choose_take: async (p) => {
      const { clip, track } = this.clip(String(p['clipId']));
      if (!clip.take) throw new Error('Not a take: the clip is not one of several recordings of a passage');
      this.montages.update((m) => chooseTake(m, clip.id));
      return { takes: takesOf(this.track(track.id), clip).map((c) => this.clipState(c.id)) };
    },

    // --- markers (they only help finding passages: allowed also on a locked montage)
    set_markers: async (p) => {
      const given = (p['markers'] as { name?: unknown; time?: unknown }[] | undefined) ?? [];
      const markers = given.map((m) => {
        const time = Number(m.time);
        if (!Number.isFinite(time) || time < 0) throw new Error('Every marker needs a time >= 0');
        return { id: crypto.randomUUID(), time, name: String(m.name ?? '').trim() || `Marker ${round(time, 1)}` };
      });
      this.montages.update((m) => withMarkers(m, markers), true);
      return { markers: this.markersState() };
    },
  };

  /** Executes a command; throws with a message meant for the AI. */
  async execute(method: string, params: Params): Promise<unknown> {
    const handler = this.handlers[method];
    if (!handler) throw new Error(`Unknown command ${method}`);
    // a drag in progress would overwrite the edit at its next step
    if (LOCKED_COMMANDS.has(method) || WRITING_COMMANDS.has(method)) await this.gestures.ended();
    // locked by the user: only reading, listening and mute / solo
    if (this.montages.locked() && LOCKED_COMMANDS.has(method) && !((method === 'set_track' || method === 'set_track_group') && onlyListening(params ?? {}))) {
      throw new Error('The montage is locked against edits by the user (lock button in the toolbar): ask the user to unlock it');
    }
    // a run of arrow moves in progress becomes its own undo step first
    this.edits.endNudge();
    const refusals = this.montages.clipLockRefusals();
    const result = await handler(params ?? {});
    if (this.montages.clipLockRefusals() !== refusals) {
      throw new Error('The edit would move, cut or remove a clip locked by the user (locked: true in get_state): nothing changed. Ask the user, or unlock it with lock_clip');
    }
    return result;
  }

  // -------------------------------------------------------------------------------------------
  // state

  private state() {
    const montage = this.montages.montage();
    const audible = new Set(audibleTracks(montage).map((t) => t.id));
    const heard = this.mixer.audibleRange();
    return {
      file: this.montages.path(),
      dirty: this.montages.dirty(),
      // the file had an older format, upgraded on opening: saving confirms it (older edimus can no longer open it)
      ...(this.montages.upgradedFrom() !== null ? { upgradedFrom: this.montages.upgradedFrom() } : {}),
      // locked by the user: no edits until unlocked
      locked: this.montages.locked(),
      channels: montage.channels,
      duration: round(this.timeline.duration()),
      // the mix without its leading and trailing silences (null while some audio is not ready)
      audible: heard && { start: round(heard.start), end: round(heard.end), duration: round(heard.end - heard.start) },
      playhead: round(this.playback.position()),
      playing: this.playback.playing(),
      // normal, loop (the selected range), or the track of the sequence followed
      playMode: this.routes.mode() === 'loop' ? 'loop' : (this.routes.active()?.trackId ?? 'normal'),
      ...(this.routes.active() ? this.routePosition() : {}),
      selection: this.selection(),
      canUndo: this.montages.canUndo(),
      canRedo: this.montages.canRedo(),
      sources: montage.sources.map((s) => this.sourceState(s.id)),
      tracks: montage.tracks.map((t) => ({ ...this.trackState(t), audible: audible.has(t.id) })),
      ...(montage.trackGroups ? { trackGroups: montage.trackGroups.map((g) => this.trackGroupState(g)) } : {}),
      master: this.masterState(),
      markers: this.markersState(),
    };
  }

  /** The master channel: the sum of the tracks through its effects, then its volume (trackId "master" in set_track and set_effects). */
  private masterState() {
    const montage = this.montages.montage();
    return {
      id: MASTER_ID,
      volumeDb: toDb(masterVolume(montage)),
      effects: (montage.master?.effects ?? []).map((e) => ({ type: e.type, ...(e.bypass ? { bypass: true } : {}), params: e.params })),
    };
  }

  /** Choices of the bar tracking from the parameters: meter, and BPM as heard in the clip. */
  private trackOptions(clip: Clip, p: Record<string, unknown>): TrackOptions {
    const meter = p['meter'] !== undefined ? Math.round(Number(p['meter'])) : undefined;
    const bpm = p['bpm'] !== undefined ? Number(p['bpm']) / clipRate(clip) : undefined;
    return { ...(meter && meter > 1 ? { meter } : {}), ...(bpm && bpm > 0 ? { bpm } : {}) };
  }

  /** What the bar tracking found, in timeline seconds and BPM heard in the clip, bars from 1. */
  private rhythmState(clip: Clip, report: RhythmReport) {
    const rate = clipRate(clip);
    const end = clip.start + this.length(clip);
    const at = (time: number) => round(toTimeline(clip, time));
    const inside = (from: number, to: number) => at(to) > clip.start && at(from) < end;
    const heard = (bpm: number) => round(bpm * rate, 1);
    return {
      confidence: report.confidence,
      regions: report.regions
        .filter((r) => inside(r.from, r.to))
        .map((r) => ({
          ...r,
          from: Math.max(round(clip.start), at(r.from)),
          to: Math.min(round(end), at(r.to)),
          ...(r.firstBar !== undefined ? { firstBar: r.firstBar + 1, lastBar: r.lastBar! + 1 } : {}),
          ...(r.bpm ? { bpm: { min: heard(r.bpm.min), max: heard(r.bpm.max), mean: heard(r.bpm.mean) } } : {}),
        })),
      bpmAlternatives: report.bpmAlternatives.map(heard),
      uncertainBars: report.uncertainBars.slice(0, 100).map((bar) => bar + 1),
      // every 2 s is enough to read the tempo changes
      tempoCurve: report.tempoCurve
        .filter((point, i) => i % 2 === 0 && inside(point.time, point.time))
        .map((point) => ({ time: at(point.time), bpm: heard(point.bpm), clarity: point.clarity })),
    };
  }

  /** Named points of the timeline set by the user, in time order. */
  private markersState() {
    return sortedMarkers(this.montages.montage()).map((m) => ({ name: m.name, time: round(m.time) }));
  }

  private sourceState(id: string) {
    const source = this.montages.montage().sources.find((s) => s.id === id)!;
    const state = this.library.sources()[id];
    const tempo = this.tempos.sourceTempo(id);
    const info = state && 'info' in state ? state.info : undefined;
    return {
      id,
      path: source.path,
      name: fileName(source.path),
      status: state?.status ?? 'unknown',
      ...(state?.status === 'error' ? { error: state.error } : {}),
      ...(info
        ? { codec: info.codec, sampleRate: info.sampleRate, channels: info.channels, length: round(info.duration) }
        : {}),
      tempo: tempo
        ? {
            bpm: round(meanBpm(tempo), 2),
            firstBeat: round(tempo.offset),
            confidence: tempo.confidence,
            manual: !!source.tempo,
            ...(tempo.anchors?.length
              ? { pinnedBars: tempo.anchors.length, pinnedByHand: tempo.anchors.filter((a) => !a.auto).length, variable: isVariable(tempo) }
              : {}),
          }
        : this.tempos.isDetecting(id)
          ? 'detecting'
          : null,
    };
  }

  /** Along the sequence followed: pass (from 1) and time from the beginning of the route. */
  private routePosition() {
    const plan = this.routes.active();
    const now = this.playback.routeTime();
    if (!plan || now === null) return { playhead: round(this.playback.position()) };
    return { playhead: round(toMontageTime(plan, now)), pass: rowAt(plan, now) + 1, routeTime: round(now) };
  }

  private trackGroup(id: string): TrackGroup {
    const group = this.montages.montage().trackGroups?.find((g) => g.id === id);
    if (!group) throw new Error(`Track group ${id} not found (see trackGroups in get_state)`);
    return group;
  }

  private trackGroupState(group: TrackGroup) {
    return {
      id: group.id,
      name: group.name,
      trackIds: groupTracks(this.montages.montage(), group.id).map((t) => t.id),
      muted: !!group.muted,
      solo: !!group.solo,
      volumeDb: toDb(trackVolume(group)),
      // shown as one row
      closed: this.montages.closedGroups().has(group.id),
    };
  }

  private trackState(track: Track) {
    if (isRouteTrack(track)) {
      const plan = this.routes.plan(track.id);
      return {
        id: track.id,
        name: track.name,
        kind: 'route',
        route: routeText(this.routes.sections(), track.route ?? []),
        passes: plan?.rows ?? 0,
        duration: round(plan?.duration ?? 0),
        steps: (plan?.steps ?? []).map((s) => ({ section: s.section.name, clipId: s.section.id, pass: s.row + 1, start: round(s.at), from: round(s.from), to: round(s.to) })),
      };
    }
    // nothing about sound: it does not play
    if (isChartTrack(track)) return { id: track.id, name: track.name, kind: 'chart', clips: track.clips.map((c) => this.clipState(c.id)) };
    return {
      id: track.id,
      name: track.name,
      ...(track.group ? { group: track.group } : {}),
      muted: !!track.muted,
      solo: !!track.solo,
      volumeDb: toDb(trackVolume(track)),
      pan: Math.round(trackPan(track) * 100),
      effects: (track.effects ?? []).map((e) => ({ type: e.type, ...(e.bypass ? { bypass: true } : {}), params: e.params })),
      ...(isMidiTrack(track)
        ? {
            kind: 'midi',
            instrument: track.instrument && { type: track.instrument.type, kit: track.instrument.kit },
            // in the units of set_track; only what differs from the kit
            ...(track.instrument?.sound ? { sound: this.soundState(track.instrument.sound) } : {}),
            // a kit not installed is kept in the montage, the track plays the default one
            ...(track.instrument && this.kitRegistry.missing(track.instrument) ? { kitMissing: true, playedKit: this.kitRegistry.played(track.instrument) } : {}),
          }
        : {}),
      ...(track.input
        ? { input: { device: track.input.label, ...(track.input.channels ? { channels: track.input.channels.map((c) => c + 1) } : {}) } }
        : {}),
      clips: track.clips.map((c) => this.clipState(c.id)),
    };
  }

  private soundState({ attack, release, dynamics }: InstrumentSound): Params {
    return {
      ...(attack !== undefined ? { attack: Math.round(attack * 100) } : {}),
      ...(release !== undefined ? { release } : {}),
      ...(dynamics !== undefined ? { dynamics: Math.round(dynamics * 100) } : {}),
    };
  }

  /** Audio input of set_track: a device by name (or id) and its channels (1-based); null = the one of the Settings. */
  private async trackInput(given: Params | null): Promise<TrackInput | undefined> {
    if (!given) return undefined;
    await this.devices.refresh();
    const wanted = String(given['device'] ?? '');
    const inputs = this.devices.inputs();
    const device =
      inputs.find((d) => d.id === wanted || d.label === wanted) ??
      inputs.find((d) => d.label.toLowerCase().includes(wanted.toLowerCase()));
    if (!wanted || !device) throw new Error(`Unknown input device "${wanted}"; inputs: ${inputs.map((d) => d.label).join(', ') || 'none'}`);
    const channels = Array.isArray(given['channels']) ? (given['channels'] as unknown[]).map((c) => Math.round(Number(c)) - 1) : undefined;
    if (channels && (!channels.length || channels.length > 2 || channels.some((c) => !(c >= 0))))
      throw new Error('channels: one channel (mono) or two (stereo), numbered from 1');
    return { deviceId: device.id, label: device.label, ...(channels ? { channels } : {}) };
  }

  /** Replaces the envelope of a clip (none when empty), as one undo step. */
  private setClipEnvelope(clipId: string, points: EnvelopePoint[]): void {
    this.montages.update((m) => ({
      ...m,
      tracks: m.tracks.map((t) =>
        t.clips.some((c) => c.id === clipId)
          ? { ...t, clips: t.clips.map((c) => (c.id === clipId ? { ...c, envelope: points.length ? points : undefined } : c)) }
          : t,
      ),
    }));
  }

  private clipState(id: string) {
    const found = this.anyClip(id);
    if (isMidiClip(found.clip)) return this.midiClipState(found.clip, found.track);
    if (isChartClip(found.clip)) return this.sectionState(found.clip, found.track);
    const { clip, track } = this.clip(id);
    const length = this.length(clip);
    const tempo = this.tempos.sourceTempo(clip.sourceId);
    const render = isProcessed(clip) ? this.processed.state(clip) : undefined;
    const source = this.library.sources()[clip.sourceId];
    return {
      id: clip.id,
      trackId: track.id,
      sourceId: clip.sourceId,
      start: round(clip.start),
      end: round(clip.start + length),
      length: round(length),
      offset: round(clip.offset),
      rate: clipRate(clip),
      pitch: clip.pitch ?? 0,
      mode: clip.varispeed ? 'varispeed' : 'stretch',
      // locked by the user: it keeps place, length and timing
      locked: !!clip.locked,
      // muted by the user: not heard
      muted: !!clip.muted,
      // one of the takes of a passage: its number, its group, and whether it is the one that plays
      ...(clip.take ? { take: { n: clip.take.n, group: clip.take.group, active: !!clip.take.active } } : {}),
      // a group of clips handled as one (see group_clips)
      ...(clip.group ? { group: clip.group } : {}),
      bpm: tempo ? round(meanBpm(tempo) * clipRate(clip), 2) : null,
      status: render ? render.status : (source?.status ?? 'unknown'),
      // timeline seconds; points outside [start, end] are hidden by a trim but still shape the gain
      envelope: (clip.envelope ?? []).map((p) => ({ time: round(toTimeline(clip, p.time)), gainDb: toDb(p.gain), ...(p.curve ? { curve: p.curve } : {}) })),
    };
  }

  // -------------------------------------------------------------------------------------------
  // helpers

  /**
   * move_clip on a clip of a group: the whole group moves, keeping its spacing, by the change of start and of track
   * of the clip named; every clip must land on an existing track of its kind, not before 0.
   */
  private moveGroup(clip: TrackClip, track: Track, start: number, target: Track | null) {
    if (!target) throw new Error('A clip of a group cannot go to a new track: move the group onto existing tracks, or ungroup it first (ungroup_clips)');
    const montage = this.montages.montage();
    const members = withGroups(montage, new Set([clip.id]));
    const rows = montage.tracks.indexOf(target) - montage.tracks.indexOf(track);
    const delta = start - clip.start;
    montage.tracks.forEach((t, i) => {
      if (!t.clips.some((c) => members.has(c.id))) return;
      const to = montage.tracks[i + rows];
      if (!to || trackKind(to) !== trackKind(t)) throw new Error(`The group would leave a track of its kind (clips of the group are on "${t.name}"): nothing moved`);
      if (t.clips.some((c) => members.has(c.id) && c.start + delta < -1e-9)) throw new Error('The group would start before 0: nothing moved');
    });
    this.montages.update((m) => moveClips(m, members, delta, rows));
    return { ...this.clipState(clip.id), movedWithGroup: [...members].filter((id) => id !== clip.id) };
  }

  /** A MIDI clip in get_state: place in seconds, tempo, meter and length in bars. */
  private midiClipState(clip: MidiClip, track: Track) {
    const length = this.length(clip);
    return {
      id: clip.id,
      trackId: track.id,
      kind: 'midi',
      start: round(clip.start),
      end: round(clip.start + length),
      length: round(length),
      bpm: clip.bpm,
      beatsPerBar: clip.beatsPerBar,
      beatUnit: beatUnit(clip),
      bars: clip.bars,
      notes: clip.notes.length,
      ...(clip.pedal ? { pedalPresses: clip.pedal.length } : {}),
      ...(clip.swing ? { swing: clip.swing } : {}),
      ...(clip.humanize ? { humanize: clip.humanize } : {}),
      locked: !!clip.locked,
      muted: !!clip.muted,
      ...(clip.group ? { group: clip.group } : {}),
    };
  }

  /** A section of the structure in get_state: place, tempo, meter and its chords as text. */
  private sectionState(clip: ChartClip, track: Track) {
    const length = this.length(clip);
    return {
      id: clip.id,
      trackId: track.id,
      kind: 'chart',
      name: clip.name,
      start: round(clip.start),
      end: round(clip.start + length),
      length: round(length),
      bpm: round(clip.bpm, 2),
      ...(clip.barStarts ? { variableTempo: true } : {}),
      beatsPerBar: clip.beatsPerBar,
      beatUnit: beatUnit(clip),
      bars: clip.bars,
      ...(clip.key ? { key: clip.key } : {}),
      text: formatChart(clip, Infinity),
      locked: !!clip.locked,
    };
  }

  /** The structure with the place of every chord (bars and beats from 1), of all the sections or of some. */
  private chartState(only?: ReadonlySet<string>) {
    const montage = this.montages.montage();
    const track = chartTrack(montage);
    if (!track) return { sections: [], note: 'No structure in this montage: write it with set_chart' };
    return {
      trackId: track.id,
      sections: chartClips(montage)
        .filter((c) => !only || only.has(c.id))
        .map((clip) => {
          const perBar = clip.beatsPerBar;
          const unknown = [...new Set(clip.chords.map((c) => c.symbol).filter((s) => !isKnownChord(s)))];
          const overlaps = chartOverlaps(montage, clip).map((c) => c.id);
          return {
            ...this.sectionState(clip, track),
            ...(clip.barStarts ? { barTimes: Array.from({ length: clip.bars + 1 }, (_, bar) => round(chartBarTime(clip, bar))) } : {}),
            chords: clip.chords.map((c, i) => {
              const bar = Math.floor(c.beat / perBar);
              // up to the next chord, or the end of its bar (the next one has its own, or nothing)
              const until = Math.min(clip.chords[i + 1]?.beat ?? Infinity, (bar + 1) * perBar);
              return { bar: bar + 1, beat: c.beat - bar * perBar + 1, beats: until - c.beat, time: round(chartBeatTime(clip, c.beat)), chord: c.symbol };
            }),
            ...(clip.notes ? { remarks: clip.notes.map((n) => ({ bar: n.bar + 1, time: round(chartBarTime(clip, n.bar)), text: n.text })) } : {}),
            ...(unknown.length ? { unknownSymbols: unknown } : {}),
            ...(overlaps.length ? { overlaps } : {}),
          };
        }),
    };
  }

  /** The choices of the lead sheet with the ones given by the AI ("" takes one away). */
  private leadSheetSettings(p: Params): LeadSheet {
    const settings: LeadSheet = { ...this.leadSheets.settings() };
    const set = (field: Exclude<keyof LeadSheet, 'sheets'>, read: (text: string) => string) => {
      if (p[field] === undefined) return;
      const text = String(p[field] ?? '').trim();
      if (text) settings[field] = read(text);
      else delete settings[field];
    };
    set('composer', (text) => text);
    set('style', (text) => text);
    set('key', (text) => {
      const key = normalizeKey(text);
      if (!key) throw new Error(`"${text}" is not a key: write it like Bb, F# or Gm`);
      return key;
    });
    set('routeTrackId', (id) => this.routeTrack(id).id);
    const given = p['sheets'];
    if (given !== undefined) {
      if (!Array.isArray(given) || !given.length) throw new Error('sheets must be a list with at least one lead sheet');
      settings.sheets = given.map((s) => this.leadSheetItem(s as Params));
    } else if (!settings.sheets.length) settings.sheets = [this.leadSheets.first()];
    return settings;
  }

  /** A lead sheet asked by the AI: a track ("" or none: chords only), in the part of its instrument unless given. */
  private leadSheetItem(s: Params): LeadSheetItem {
    const trackId = String(s['trackId'] ?? '').trim();
    const tracks = this.leadSheets.tracks();
    if (trackId && !tracks.some((t) => t.id === trackId)) {
      throw new Error(`Track ${trackId} cannot have a lead sheet: it takes a MIDI track. Tracks: ${tracks.map((t) => `${t.id} (${t.name})`).join(', ') || 'none'}`);
    }
    const part = s['part'] === undefined ? this.leadSheets.partOf(trackId) : this.leadSheets.partsOf(trackId).find((known) => known === s['part']);
    if (!part) throw new Error(`No part "${s['part']}" for this track: ${this.leadSheets.partsOf(trackId).join(', ')}`);
    return { ...(trackId ? { trackId } : {}), part };
  }

  /** The lead sheets chosen, each with its form and what is to be checked, and with its text when wanted. */
  private leadSheetState(settings: LeadSheet, withText = false) {
    const names = new Map(this.routes.sections().map((s) => [s.id, s.name]));
    const scores = settings.sheets.map((item) => {
      const score = this.leadSheets.score(settings, item);
      if (!score) throw new Error('No structure in this montage: write it with set_chart');
      return { item, score };
    });
    const { title, guessedKey } = scores[0].score;
    return {
      title,
      settings,
      // the key of the sections without one of their own, when settings has none
      guessedKey,
      sheets: scores.map(({ item, score }) => ({
        ...item,
        name: this.leadSheets.name(item),
        ...(score.form ? { form: score.form } : {}),
        ...(withText ? { abc: this.leadSheets.abc(score, item.part) } : {}),
        issues: score.issues.map(({ time, sectionId, ...issue }) => ({ ...issue, time: round(time), ...(sectionId ? { sectionId, section: names.get(sectionId) } : {}) })),
      })),
    };
  }

  /** A section of set_chart: an existing one (clipId) changed, or a new one after `clips` (or at `start`). */
  private chartSection(s: Params, clips: readonly ChartClip[], index: number): ChartClip {
    const given = (key: string) => {
      if (s[key] === undefined) return undefined;
      const value = Number(s[key]);
      if (!Number.isFinite(value)) throw new Error(`Section ${index}: ${key} must be a number`);
      return value;
    };
    const [start, bpm, beatsPerBar, unit, bars] = [given('start'), given('bpm'), given('beatsPerBar'), given('beatUnit'), given('bars')];
    if (start !== undefined && start < 0) throw new Error(`Section ${index}: start must not be negative`);
    if (bpm !== undefined && (bpm < MIN_MIDI_BPM || bpm > MAX_MIDI_BPM)) throw new Error(`Section ${index}: bpm must be ${MIN_MIDI_BPM}-${MAX_MIDI_BPM}`);
    if (beatsPerBar !== undefined && (!Number.isInteger(beatsPerBar) || beatsPerBar < 1 || beatsPerBar > 16)) throw new Error(`Section ${index}: beatsPerBar must be 1-16`);
    if (unit !== undefined && unit !== 4 && unit !== 8) throw new Error(`Section ${index}: beatUnit must be 4 or 8`);
    let clip: ChartClip | undefined;
    if (s['clipId'] !== undefined) {
      clip = clips.find((c) => c.id === s['clipId']);
      if (!clip) throw new Error(`Section ${index}: clip ${s['clipId']} is not a section of the structure. Sections: ${clips.map((c) => c.id).join(', ') || 'none'}`);
    }
    const gridOf = (near?: number) => {
      const id = this.anyClip(String(s['gridFrom'])).clip.id;
      const grid = this.charts.gridOf(id, near);
      if (!grid) throw new Error(`Section ${index}: tempo of clip ${id} unknown: set it with set_tempo`);
      return grid;
    };
    if (clip) {
      if (s['gridFrom'] !== undefined) clip = withChartGrid(clip, gridOf(start ?? clip.start));
      else if (start !== undefined) clip = { ...clip, start };
    } else {
      const last = clips.at(-1);
      const grid = s['gridFrom'] !== undefined ? gridOf(start ?? (last && last.start + this.length(last))) : this.charts.nextGrid(start, clips);
      // a tempo of its own: exactly where asked
      clip = newChartClip(start !== undefined && bpm !== undefined ? { ...grid, start } : grid, 4);
    }
    clip = retimeChart(clip, { bpm, beatsPerBar, beatUnit: unit, bars });
    if (s['name'] !== undefined) clip = { ...clip, name: String(s['name']) };
    if (s['key'] !== undefined) {
      const text = String(s['key']);
      const key = normalizeKey(text);
      if (!key && text.trim()) throw new Error(`Section ${index}: key "${text}" not recognized: write it like Bb, F# or Gm ("" for the key of the piece)`);
      const { key: _, ...rest } = clip;
      clip = key ? { ...rest, key } : rest;
    }
    if (s['text'] === undefined) return clip;
    const text = parseChart(String(s['text']), clip.beatsPerBar);
    if (text.issues.length) throw new Error(`Section ${index} not written: ${text.issues.map((i) => this.chartIssue(i, clip.beatsPerBar)).join('; ')}`);
    return withChartText(clip, text);
  }

  private chartIssue(issue: ChartIssue, perBar: number): string {
    const what = {
      beats: `"${issue.text}" does not share ${perBar} beats evenly: write a chord or a / for every beat (${perBar} in all)`,
      nothingBefore: `"${issue.text}" has no chord before it to repeat or hold`,
      percent: '% must be alone in its bar',
      quote: 'closing quote missing',
      symbol: `symbol too long: ${issue.text}`,
      bars: 'too many bars',
    };
    return `bar ${issue.bar}: ${what[issue.kind]}`;
  }

  private allClips(): TrackClip[] {
    return this.montages.montage().tracks.flatMap((t) => t.clips);
  }

  /** A clip of any kind (audio or MIDI). */
  private anyClip(id: string): { clip: TrackClip; track: Track } {
    for (const track of this.montages.montage().tracks) {
      const clip = track.clips.find((c) => c.id === id);
      if (clip) return { clip, track };
    }
    const ids = this.allClips().map((c) => c.id);
    throw new Error(`Clip ${id} not found. Clips: ${ids.join(', ') || 'none'} (see get_state)`);
  }

  /** An audio clip (the commands on the audio of a clip refuse the MIDI ones). */
  private clip(id: string): { clip: Clip; track: Track } {
    const { clip, track } = this.anyClip(id);
    if (!isAudioClip(clip)) throw new Error(`Clip ${id} is a ${isMidiClip(clip) ? 'MIDI clip' : 'section of the structure'}: this command works on audio clips only`);
    return { clip, track };
  }

  /** A MIDI clip (the commands on notes refuse the audio ones). */
  private midiClip(id: string): { clip: MidiClip; track: Track } {
    const { clip, track } = this.anyClip(id);
    if (!isMidiClip(clip)) throw new Error(`Clip ${id} is ${isAudioClip(clip) ? 'an audio clip' : 'a section of the structure'}: this command works on MIDI clips only`);
    return { clip, track };
  }

  /** A MIDI clip with the description of the kit of its track. */
  private async midiClipKit(id: string): Promise<{ clip: MidiClip; kit: DrumKit }> {
    const { clip, track } = this.midiClip(id);
    return { clip, kit: await this.instruments.info(track.instrument ?? defaultInstrument('drums')) };
  }

  private unknownKit(type: InstrumentType, kit: string): string {
    return `Unknown ${type} kit ${kit}; kits: ${this.kitRegistry.kits(type).map((e) => e.id).join(', ')} (see list_instruments)`;
  }

  /** Description of a kit for list_instruments: its pieces, or for a pitched instrument its range. */
  private kitInfo(entry: AvailableKit): Record<string, unknown> {
    const kit = entry.kit;
    const info = { kit: kit.id, name: kit.name, description: kit.description, license: kit.license, version: kit.version, origin: entry.origin === 'builtin' ? 'shipped' : 'user' };
    if (kit.pitched) {
      const range = kit.range ?? { lo: 0, hi: 127 };
      return { ...info, range: { lowest: noteName(range.lo), highest: noteName(range.hi), lo: range.lo, hi: range.hi }, monophonic: !kit.polyphonic };
    }
    return {
      ...info,
      pieces: Object.entries(kit.notes).map(([note, piece]) => {
        const aliases = Object.entries(kit.aliases ?? {}).filter(([, to]) => to === Number(note)).map(([from]) => Number(from));
        return {
          name: piece.name,
          note: Number(note),
          ...(aliases.length ? { alsoNotes: aliases } : {}),
          ...(piece.group ? { group: piece.group } : {}),
          ...(piece.chokes ? { chokes: piece.chokes } : {}),
        };
      }),
    };
  }

  /** Replaces a MIDI clip (same id) as one undo step. */
  private replaceMidiClip(next: MidiClip): void {
    this.montages.update((m) => withMidiClip(m, next));
  }

  /**
   * Events of set_pattern (bar and beat from 1, piece by name or note) as a pattern covering their pieces
   * over fromBar..toBar (default: the bars of the events).
   */
  private eventsPattern(clip: MidiClip, kit: DrumKit, p: Params): Pattern {
    const perBar = clip.beatsPerBar;
    const events = p['events'] as Params[] | undefined;
    const presses = p['pedal'] as Params[] | undefined;
    if (presses && !kit.polyphonic) throw new Error(`${kit.name} has no pedal: only the piano has one`);
    const place = (e: Params) => {
      const bar = Number(e['bar']);
      const beat = Number(e['beat'] ?? 1);
      if (!(bar >= 1) || !(beat >= 1 && beat < perBar + 1)) {
        throw new Error(`Event at bar ${e['bar']} beat ${e['beat']}: bars from 1, beats from 1 to less than ${perBar + 1}`);
      }
      return (bar - 1) * perBar + beat - 1;
    };
    const notes = (events ?? []).map((e) => {
      const beat = place(e);
      const piece = e['note'] ?? e['name'];
      const note = typeof piece === 'number' ? Math.round(Math.min(127, Math.max(0, piece))) : rowNote(kit, String(piece));
      const vel = Math.round(Math.min(127, Math.max(1, Number(e['vel'] ?? 96) || 96)));
      const len = Number(e['len']);
      // a note of a pitched instrument without len lasts a beat
      return { beat, note, vel, ...(len > 0 ? { len } : kit.pitched ? { len: 1 } : {}), ...(kit.pitched && e['tie'] === true ? { tie: true } : {}) };
    });
    const pedal = (presses ?? []).map((e) => ({ beat: place(e), len: Math.max(0, Number(e['len'] ?? perBar)) }));
    if (!((events && notes.length) || pedal.length) && (p['fromBar'] === undefined || p['toBar'] === undefined)) {
      throw new Error('With no events (or presses of the pedal) give fromBar and toBar (with mode overwrite: the bars to clear)');
    }
    // the bars given, else the ones of the notes; for the pedal the ones it is down in
    const covered = (spans: { beat: number; len: number }[]) => {
      if (!spans.length && (p['fromBar'] === undefined || p['toBar'] === undefined)) return [];
      const from = p['fromBar'] !== undefined ? Math.max(1, Math.round(Number(p['fromBar']))) - 1 : Math.min(...spans.map((s) => Math.floor(s.beat / perBar + 1e-9)));
      const to = p['toBar'] !== undefined ? Math.round(Number(p['toBar'])) : Math.max(...spans.map((s) => Math.ceil((s.beat + s.len) / perBar - 1e-9)));
      if (to <= from) throw new Error('toBar must not be before fromBar');
      return [{ from: from * perBar, to: to * perBar }];
    };
    // a pitched instrument: every note of those bars, as a row of the grid
    const pieces = new Set(kit.pitched ? kitNotes(kit) : notes.map((n) => n.note));
    // the hi-hat covers its open sound, as the hh row of the grid
    if (!kit.pitched && pieces.has(42)) pieces.add(46);
    return {
      notes,
      covers: events ? covered(notes.map((n) => ({ beat: n.beat, len: 1e-6 }))).map((c) => ({ notes: [...pieces], ...c })) : [],
      pedal,
      pedalCovers: presses ? covered(pedal) : [],
    };
  }

  private track(id: string): Track {
    const track = this.montages.montage().tracks.find((t) => t.id === id);
    if (track) return track;
    const ids = this.montages.montage().tracks.map((t) => `${t.id} (${t.name})`);
    throw new Error(`Track ${id} not found. Tracks: ${ids.join(', ') || 'none'} (see get_state)`);
  }

  private routeTrack(id: string): Track {
    const track = this.track(id);
    if (!isRouteTrack(track)) throw new Error(`Track ${id} is not a sequence. Sequences: ${this.routes.tracks().map((t) => `${t.id} (${t.name})`).join(', ') || 'none (make one with set_route)'}`);
    return track;
  }

  private strings(p: Params, key: string): string[] {
    const value = p[key];
    if (!Array.isArray(value) || !value.length) throw new Error(`${key} must be a non-empty list`);
    return value.map(String);
  }

  private selection(): { clipIds: readonly string[]; range: { start: number; end: number } | null } {
    return { clipIds: this.timeline.selectedClipIds(), range: this.timeline.range() };
  }

  private range(p: Params): [number, number] {
    const from = Number(p['from']);
    const to = Number(p['to']);
    if (!(to > from)) throw new Error('to must be greater than from');
    return [from, to];
  }

  private ensureDiscardable(p: Params): void {
    if (this.montages.dirty() && !p['discard']) {
      throw new Error('The montage has unsaved changes: save it first, or pass discard true (ask the user)');
    }
  }

  /** Waits until every clip has its audio (decoded and, when processed, rendered). */
  private async waitReady(): Promise<void> {
    const until = Date.now() + READY_TIMEOUT;
    while (!this.mixer.isComplete()) {
      const failed = Object.values(this.library.sources()).find((s) => s.status === 'error');
      if (failed && failed.status === 'error') throw new Error(`A source could not be decoded: ${failed.error}`);
      const kit = Object.values(this.instruments.kits()).find((k) => k.status === 'error');
      if (kit && kit.status === 'error') throw new Error(`An instrument kit could not be loaded: ${kit.error}`);
      if (Date.now() > until) throw new Error('Audio still being decoded or processed: retry in a moment');
      await sleep(200);
    }
  }

  /** Waits until the tempo detection of the given sources (default: all) is over. */
  private async waitTempo(sourceIds?: string[]): Promise<void> {
    const until = Date.now() + READY_TIMEOUT;
    const ids = () => sourceIds ?? this.montages.montage().sources.map((s) => s.id);
    while (ids().some((id) => this.tempos.isDetecting(id) || !(id in this.tempos.detected()))) {
      if (Date.now() > until) return;
      await sleep(200);
    }
  }

  /** After adding files to a track, places them one after the other from `start`. */
  private placeInSequence(trackId: string, start: number, count: number): void {
    const track = this.track(trackId);
    const added = track.clips.slice(-count);
    let at = start;
    const positions = new Map(added.map((c) => {
      const position = at;
      at += this.length(c);
      return [c.id, position];
    }));
    this.montages.updateTrack(trackId, (t) => ({ ...t, clips: t.clips.map((c) => (positions.has(c.id) ? { ...c, start: positions.get(c.id)! } : c)) }));
  }

  /**
   * Samples to analyse: a clip as heard (its audio with the track envelope applied) or the mix of
   * the audible tracks over [from, to) rendered offline.
   */
  private async signal(p: Params): Promise<{ samples: Float32Array[]; start: number; sampleRate: number }> {
    await this.waitReady();
    if (p['clipId'] !== undefined) {
      const { clip, track } = this.clip(String(p['clipId']));
      const buffer = isProcessed(clip) ? this.processed.ready(clip)?.buffer : this.library.ready(clip.sourceId)?.buffer;
      if (!buffer) throw new Error('Audio of the clip not ready');
      const rate = clipRate(clip);
      const offset = isProcessed(clip) ? clip.offset / rate : clip.offset;
      const end = clip.start + this.length(clip);
      const from = Math.max(clip.start, Number(p['from'] ?? clip.start));
      const to = Math.min(end, Number(p['to'] ?? end));
      if (!(to > from)) throw new Error('Empty range for this clip');
      const first = Math.floor((offset + from - clip.start) * buffer.sampleRate);
      const count = Math.floor((to - from) * buffer.sampleRate);
      const samples = Array.from({ length: buffer.numberOfChannels }, (_, c) => {
        const data = buffer.getChannelData(c).slice(first, first + count);
        // the clip envelope and the volume of the track (with its group), sampled every 10 ms
        const step = Math.round(buffer.sampleRate / 100);
        const volume = mixVolume(this.montages.montage(), track);
        for (let i = 0; i < data.length; i += step) {
          const gain = volume * clipGainAt(clip, from + i / buffer.sampleRate);
          for (let j = i; j < Math.min(data.length, i + step); j++) data[j] *= gain;
        }
        return data;
      });
      return { samples, start: from, sampleRate: buffer.sampleRate };
    }
    const from = Number(p['from'] ?? 0);
    const to = Math.min(this.timeline.duration(), Number(p['to'] ?? this.timeline.duration()));
    if (!(to > from)) throw new Error('Empty range: give from/to inside the montage, or a clipId');
    if (to - from > 1200) throw new Error('Range too long for an analysis of the mix (max 20 minutes)');
    const sampleRate = this.mixer.sampleRate();
    const ctx = new OfflineAudioContext({ numberOfChannels: 2, length: Math.ceil((to - from) * sampleRate), sampleRate });
    this.mixer.scheduleMastered(ctx, from);
    const rendered = await ctx.startRendering();
    return { samples: [rendered.getChannelData(0), rendered.getChannelData(1)], start: from, sampleRate };
  }

  private pushSilence(list: { from: number; to: number; duration: number }[], a: number, b: number, start: number, rate: number, min: number): void {
    const from = start + a / rate;
    const to = start + b / rate;
    if (to - from >= min) list.push({ from: round(from), to: round(to), duration: round(to - from) });
  }

  /** PNG of the timeline as shown: ruler, track names and lanes. */
  private async snapshot(): Promise<{ image: string; text: string }> {
    const ruler = document.querySelector<HTMLCanvasElement>('app-ruler canvas');
    const rows = [...document.querySelectorAll<HTMLElement>('.track')];
    if (!ruler) throw new Error('Timeline not visible');
    const header = 240;
    const ratio = window.devicePixelRatio || 1;
    const width = header + ruler.width / ratio;
    const rulerHeight = ruler.height / ratio;
    const heights = rows.map((r) => r.offsetHeight);
    // the note editor, when open, below the tracks
    const editor = document.querySelector<HTMLCanvasElement>('app-drum-editor canvas');
    const editorWidth = editor ? editor.width / ratio : 0;
    const editorHeight = editor ? editor.height / ratio : 0;
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(Math.max(width, editorWidth));
    canvas.height = Math.round(rulerHeight + heights.reduce((a, b) => a + b, 0) + editorHeight);
    const ctx = canvas.getContext('2d')!;
    const style = getComputedStyle(document.body);
    ctx.fillStyle = style.backgroundColor || '#fff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.fillStyle = style.color || '#000';
    ctx.font = `12px ${style.fontFamily}`;
    ctx.drawImage(ruler, header, 0, ruler.width / ratio, rulerHeight);
    let y = rulerHeight;
    rows.forEach((row, i) => {
      const lane = row.querySelector<HTMLCanvasElement>('app-track-lane canvas, app-route-lane canvas');
      const name = row.querySelector('.name span')?.textContent ?? '';
      ctx.fillStyle = style.color || '#000';
      ctx.fillText(name, 8, y + 18);
      if (lane) ctx.drawImage(lane, header, y, lane.width / ratio, lane.height / ratio);
      ctx.strokeStyle = 'rgba(128,128,128,0.5)';
      ctx.beginPath();
      ctx.moveTo(0, y + heights[i] - 0.5);
      ctx.lineTo(width, y + heights[i] - 0.5);
      ctx.stroke();
      y += heights[i];
    });
    if (editor) ctx.drawImage(editor, 0, y, editorWidth, editorHeight);
    const playhead = this.timeline.timeToX(this.playback.position());
    if (playhead >= 0 && playhead <= width - header) {
      ctx.fillStyle = 'red';
      ctx.fillRect(header + playhead, 0, 1, y);
    }
    const visible = `${round(this.timeline.scroll())}–${round(this.timeline.xToTime(this.timeline.viewWidth()))} s`;
    return { image: canvas.toDataURL('image/png').split(',')[1], text: `Visible time: ${visible}; playhead ${round(this.playback.position())} s` };
  }
}

export type { Montage };
