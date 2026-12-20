import { AskService } from './ask.service';
import { KitRegistryService } from './instruments/kit-registry.service';
import { Injectable, Injector, computed, effect, inject, signal, untracked } from '@angular/core';
import { MatDialog } from '@angular/material/dialog';
import { firstValueFrom } from 'rxjs';
import { ExportDialogComponent, FORMATS } from '../features/export/export-dialog.component';
import { openKitsDialog } from '../features/kits/kits-dialog.component';
import { RecentFilesChoice, RecentFilesDialogComponent } from '../features/recent/recent-files-dialog.component';
import { RenameDialogComponent, RenameDialogData } from '../features/rename/rename-dialog.component';
import { SourceFilesDialogComponent } from '../features/sources/source-files-dialog.component';
import { ExportOptions, ExportService } from './audio/export.service';
import { MixService } from './audio/mix.service';
import { DropTarget, DropTargetService } from './drop-target.service';
import { TimelineService } from './timeline/timeline.service';
import { I18nService } from './i18n/i18n.service';
import type { TranslationKey } from './i18n/it';
import { LinkImportService } from './link-import.service';
import { MidiFilesService } from './midi-files.service';
import { MIDI_EXTENSIONS, isMidiFile } from './montage/midi-file';
import {
  AUDIO_EXTENSIONS,
  BUNDLE_EXTENSION,
  MONTAGE_EXTENSION,
  MONTAGE_VERSION,
  baseName,
  dirName,
  fileExtension,
  isAudioFile,
  isMontageFile,
} from './montage/montage.model';
import { NewerMontageError } from './montage/montage-file';
import { RouteService } from './route.service';
import { MontageService } from './montage/montage.service';
import { RecentFilesService } from './recent-files.service';
import { SourceFilesService } from './montage/source-files.service';
import { AudioEnginePort } from './platform/audio-engine.port';
import { DevToolsPort } from './platform/dev-tools.port';
import { FileSystemPort } from './platform/file-system.port';
import { PlatformInfo } from './platform/platform-info';
import { ShellPort } from './platform/shell.port';
import { SettingsService } from './settings.service';

export interface StatusMessage {
  key: TranslationKey;
  params?: Record<string, string | number>;
}

const SOURCE_FILES_DIALOG = 'source-files';

const errorMessage = (err: unknown) => String((err as { message?: string })?.message ?? err);

/** Document commands of the instance: reset, open, save, close (with the unsaved changes check). */
@Injectable({ providedIn: 'root' })
export class DocumentService {
  private readonly montages = inject(MontageService);
  private readonly platform = inject(PlatformInfo);
  private readonly i18n = inject(I18nService);
  private readonly routes = inject(RouteService);
  private readonly dialogs = inject(MatDialog);
  private readonly exporter = inject(ExportService);
  private readonly mixer = inject(MixService);
  private readonly drops = inject(DropTargetService);
  private readonly engine = inject(AudioEnginePort);
  private readonly timeline = inject(TimelineService);
  private readonly devTools = inject(DevToolsPort);
  private readonly settings = inject(SettingsService);
  private readonly files = inject(FileSystemPort);
  private readonly sourceFiles = inject(SourceFilesService);
  private readonly shell = inject(ShellPort);
  private readonly asks = inject(AskService);
  private readonly kitRegistry = inject(KitRegistryService);
  private readonly recent = inject(RecentFilesService);
  // LinkImportService adds its files through this one: taken when needed
  private readonly injector = inject(Injector);
  /** Options of the last export, proposed again by the next one. */
  private exportOptions?: ExportOptions;

  private readonly message = signal<StatusMessage>({ key: 'app.ready' });
  readonly status = computed(() => this.i18n.t(this.message().key, this.message().params));
  readonly title = computed(() => this.montages.displayName() ?? this.i18n.t('montage.new'));
  /** Shows a message in the status bar (outcome of a command run elsewhere). */
  notify(message: StatusMessage): void {
    this.message.set(message);
  }

  /** Where dropped files are going, from the drop until they are on the montage (their tracks then show the decoding). */
  readonly pendingDrop = signal<DropTarget | null>(null);

  constructor() {
    // an edit refused by a locked clip says why nothing happened
    effect(() => {
      if (this.montages.clipLockRefusals()) untracked(() => this.notify({ key: 'clipLock.refused' }));
    });
    effect(() => void this.shell.setTitle(`${this.title()}${this.montages.dirty() ? ' •' : ''} — edimus`));
    this.shell.onCloseRequest(() => void this.close());
    this.drops.drops.subscribe(async ({ files, handles, target }) => {
      this.pendingDrop.set(target);
      try {
        const { paths, imported } = await this.files.resolveDropped(files, handles);
        await this.open(paths, target);
        if (imported) this.message.set({ key: 'drop.imported', params: { n: imported } });
      } finally {
        this.pendingDrop.set(null);
      }
    });
    const startup = this.shell.startupFiles();
    if (startup.length) void this.open(startup);
  }

  /** Resets to a new, empty montage (asking about unsaved changes), releasing the decoded audio. */
  async reset(): Promise<void> {
    if (this.montages.pristine() || !(await this.confirmDiscard())) return;
    this.montages.reset();
    this.message.set({ key: 'montage.reset' });
  }

  /** Open command: the recent montages to reopen, and the button to choose other files. */
  async openDialog(): Promise<void> {
    await this.recent.load();
    if (this.dialogs.openDialogs.some((d) => d.componentInstance instanceof RecentFilesDialogComponent)) return;
    const ref = this.dialogs.open<RecentFilesDialogComponent, void, RecentFilesChoice>(RecentFilesDialogComponent, { autoFocus: 'dialog' });
    const choice = await firstValueFrom(ref.afterClosed());
    if (choice === 'browse') return this.browse();
    if (choice === 'link') return this.injector.get(LinkImportService).importDialog();
    if (choice) return this.openRecent(choice.path);
  }

  /** System dialog to choose audio files or a montage. */
  async browse(): Promise<void> {
    const paths = await this.files.showOpenDialog(this.i18n.t('dialog.open.title'), [
      { name: this.i18n.t('filter.supported'), extensions: [...AUDIO_EXTENSIONS, MONTAGE_EXTENSION, BUNDLE_EXTENSION, ...MIDI_EXTENSIONS] },
      { name: this.i18n.t('filter.audio'), extensions: AUDIO_EXTENSIONS },
      { name: this.i18n.t('filter.montage'), extensions: [MONTAGE_EXTENSION, BUNDLE_EXTENSION] },
      { name: this.i18n.t('filter.midi'), extensions: MIDI_EXTENSIONS },
      { name: this.i18n.t('filter.all'), extensions: ['*'] },
    ]);
    await this.open(paths);
  }

  /** System dialog to choose MIDI files: their drums go on new drum tracks from the start of the timeline. */
  async importMidiDialog(): Promise<void> {
    const paths = await this.files.showOpenDialog(this.i18n.t('midiFile.importTitle'), [
      { name: this.i18n.t('filter.midi'), extensions: MIDI_EXTENSIONS },
    ]);
    await this.open(paths);
  }

  /** Saves the MIDI clips among `clipIds` (every MIDI track when none) to a .mid file chosen by the user. */
  async exportMidiDialog(clipIds: readonly string[] = []): Promise<void> {
    const message = await this.injector.get(MidiFilesService).exportDialog(clipIds);
    if (message) this.message.set(message);
  }

  /**
   * Opens files (from the dialog, a drop or the command line): a montage file replaces the
   * current montage (asking about unsaved changes), audio files are added to it: as new tracks,
   * or in sequence on the track they were dropped on, from the time under the pointer. MIDI files
   * add their drums (see `MidiFilesService.import`).
   */
  async open(paths: string[], target: DropTarget = { kind: 'new' }): Promise<void> {
    if (!paths.length) return;
    const montagePath = paths.find(isMontageFile);
    if (montagePath) {
      if (!this.montages.pristine() && !(await this.confirmDiscard())) return;
      try {
        await this.montages.openMontage(montagePath);
        this.message.set({ key: 'open.montage', params: { path: montagePath } });
        void this.recent.touch(montagePath);
        await this.confirmUpgrade();
        await this.offerMissingKits();
        // files moved, deleted or (in the browser) to allow again: asked at once
        const files = await this.sourceFiles.check();
        if (files.some((f) => f.access !== 'ready')) this.showSourceFiles();
        return;
      } catch (err) {
        if (err instanceof NewerMontageError) return this.message.set({ key: 'open.newer', params: { version: err.version } });
        return this.message.set({ key: 'open.error', params: { message: errorMessage(err) } });
      }
    }
    // MIDI files: their drums, bass, piano, trumpet, trombone and sax as MIDI clips, on the MIDI track they were dropped on or on new ones
    const midi = paths.filter(isMidiFile);
    if (midi.length) {
      if (this.montages.locked()) return this.message.set({ key: 'lock.blocked' });
      const onTrack = target.kind === 'track';
      const start = onTrack ? Math.max(0, this.timeline.xToTime(target.x)) : 0;
      this.message.set(await this.injector.get(MidiFilesService).importFiles(midi, start, onTrack ? target.trackId : undefined));
      paths = paths.filter((p) => !isMidiFile(p));
      if (!paths.length) return;
    }
    // files of missing sources relink them instead of being added
    const relinked = await this.sourceFiles.relink(paths);
    if (relinked.length) {
      paths = paths.filter((p) => !relinked.includes(p));
      if (!paths.some(isAudioFile)) return this.message.set({ key: 'relink.done', params: { n: relinked.length } });
    }
    // a locked montage takes no new files
    if (this.montages.locked()) return this.message.set({ key: 'lock.blocked' });
    if (target.kind === 'track') {
      const start = Math.max(0, this.timeline.xToTime(target.x));
      const lengths = await Promise.all(paths.map((p) => this.engine.probe(p).then((i) => i.duration, () => 0)));
      const count = this.montages.addAudioToTrack(target.trackId, paths, start, lengths);
      if (count) return this.message.set({ key: 'add.toTrack', params: { n: count } });
    }
    const count = this.montages.addAudio(paths);
    this.message.set(count ? { key: 'add.done', params: { n: count } } : { key: 'open.unsupported' });
  }

  /**
   * Saves over the montage file, renaming it first when a new name was chosen (unless the montage
   * has a title of its own: then only the title changes). The first save asks the name (unless
   * already chosen) and then where to save.
   */
  async save(): Promise<boolean> {
    const path = this.montages.path();
    if (!path) {
      if (!this.montages.pendingName()) {
        const name = await this.askName(true);
        if (!name) return false;
        // the name proposed and left as it was is not a title: it follows the name given to the file
        if (name === this.proposedName()) return this.saveAs(name);
        this.montages.rename(name);
      }
      return this.saveAs();
    }
    const pending = this.montages.pendingName();
    if (!pending || this.montages.title()) return this.write(path);
    const renamed = `${dirName(path)}/${pending}.${fileExtension(path)}`;
    const taken = await this.files.exists(renamed);
    if (taken && renamed.toLowerCase() !== path.toLowerCase()) {
      this.message.set({ key: 'rename.exists', params: { path: renamed } });
      return false;
    }
    try {
      await this.files.move(path, renamed);
    } catch (err) {
      this.message.set({ key: 'save.error', params: { message: errorMessage(err) } });
      return false;
    }
    void this.recent.rename(path, renamed);
    return this.write(renamed);
  }

  /**
   * A montage saved by an older edimus has been upgraded on reading: says what changed and offers to save it now
   * (afterwards the older versions cannot open it). Left unsaved, it stays marked as changed.
   */
  private async confirmUpgrade(): Promise<void> {
    const from = this.montages.upgradedFrom();
    if (from === null) return;
    const changes = this.i18n.t(from === 1 ? 'upgrade.changes.v1' : 'upgrade.changes.none');
    const message = this.i18n.t('upgrade.message', { from, to: MONTAGE_VERSION, changes });
    const choice = await this.asks.ask(this.i18n.t('upgrade.title'), message, { yes: this.i18n.t('ask.save'), no: this.i18n.t('upgrade.later') });
    if (choice === 'yes') await this.save();
    else this.message.set({ key: 'upgrade.pending' });
  }

  /** Kits not installed used by tracks with clips (played by the default kit of their kind). */
  private missingKits(): string[] {
    return [...new Set(this.montages.montage().tracks.flatMap((t) => (t.instrument && t.clips.length && this.kitRegistry.missing(t.instrument) ? [t.instrument.kit] : [])))];
  }

  /**
   * A montage opened with kits not installed (made on another PC, or with a kit no longer shipped): offers to
   * download them from the catalog. The montage does not change: it keeps their ids and plays them once installed.
   */
  private async offerMissingKits(): Promise<void> {
    await this.kitRegistry.whenLoaded();
    const missing = this.missingKits();
    if (!missing.length) return;
    const choice = await this.asks.ask(this.i18n.t('kits.missingTitle'), this.i18n.t('kits.missingOpen', { kits: missing.join(', ') }), {
      yes: this.i18n.t('kits.download'),
      no: this.i18n.t('upgrade.later'),
    });
    const first = this.montages.montage().tracks.find((t) => t.instrument?.kit === missing[0])?.instrument?.type;
    if (choice === 'yes') openKitsDialog(this.dialogs, { download: missing, instrument: first });
  }

  /** Reopens a file of the recent list; one that is gone leaves the list, unless pinned. */
  private async openRecent(path: string): Promise<void> {
    let access = await this.files.access(path);
    if (access === 'permission') access = (await this.files.requestAccess([path])).length ? 'ready' : 'permission';
    if (access === 'ready') return this.open([path]);
    if (access === 'missing' && !this.recent.files().find((f) => f.path === path)?.pinned) void this.recent.remove(path);
    this.message.set({ key: access === 'missing' ? 'recent.missing' : 'recent.denied', params: { path } });
  }

  /** Dialog of the audio files of the montage that cannot be read (see SourceFilesService). */
  showSourceFiles(): void {
    if (this.dialogs.getDialogById(SOURCE_FILES_DIALOG)) return;
    this.dialogs.open(SourceFilesDialogComponent, { id: SOURCE_FILES_DIALOG, autoFocus: 'dialog' });
  }

  /** Rename dialog (click on the title): the new name is applied to the file by the next save. */
  async rename(): Promise<void> {
    const name = await this.askName(false);
    if (name) this.montages.rename(name);
  }

  private async askName(firstSave: boolean): Promise<string | undefined> {
    const kind = firstSave ? 'firstSave' : this.montages.title() ? 'title' : 'file';
    const ref = this.dialogs.open<RenameDialogComponent, RenameDialogData, string>(RenameDialogComponent, {
      data: { name: this.proposedName(), kind },
    });
    return firstValueFrom(ref.afterClosed());
  }

  /** Name of the montage, or the one to propose when it has none: its first file, or the default title. */
  private proposedName(): string {
    const firstSource = this.montages.montage().sources[0]?.path;
    return this.montages.displayName() ?? (firstSource ? baseName(firstSource) : this.i18n.t('montage.new'));
  }

  /**
   * Asks where to save, proposing a name next to the montage file or its first source (in no folder
   * without them): the one just chosen, else that of the file, also when the title is another.
   */
  async saveAs(name = this.montages.pendingName() ?? this.montages.fileName() ?? this.proposedName()): Promise<boolean> {
    const near = this.montages.path() ?? this.montages.montage().sources[0]?.path;
    const file = `${name}.${MONTAGE_EXTENSION}`;
    const defaultPath = near ? `${dirName(near)}/${file}` : file;
    const path = await this.files.showSaveDialog(
      this.i18n.t('dialog.save.title'),
      [
        { name: this.i18n.t('filter.montage'), extensions: [MONTAGE_EXTENSION] },
        { name: this.i18n.t('filter.bundle'), extensions: [BUNDLE_EXTENSION] },
      ],
      defaultPath,
    );
    return path ? this.write(path) : false;
  }

  /**
   * Where a copy of the montage as it is now goes before a change that cannot be taken back once the montage is closed
   * (e.g. unrolling a sequence): beside its file, named after it with `label` (numbered when taken). Undefined when it
   * must be asked (no file yet, or a platform that cannot write beside it).
   */
  async copyPath(label: string): Promise<string | undefined> {
    const path = this.montages.path();
    if (!path || !this.platform.filesBesideSources) return undefined;
    const name = `${dirName(path)}/${baseName(path)}`;
    const extension = fileExtension(path);
    for (let n = 1; ; n++) {
      const copy = `${name} (${label}${n > 1 ? ` ${n}` : ''}).${extension}`;
      if (!(await this.files.exists(copy))) return copy;
    }
  }

  /** Saves the copy (see `copyPath`), asking where when `path` is undefined; the path written, undefined when cancelled or failed. */
  async saveCopy(path: string | undefined, label: string): Promise<string | undefined> {
    if (!path) {
      const near = this.montages.path() ?? this.montages.montage().sources[0]?.path;
      const file = `${this.montages.fileName() ?? this.proposedName()} (${label}).${MONTAGE_EXTENSION}`;
      path = await this.files.showSaveDialog(
        this.i18n.t('dialog.save.title'),
        [{ name: this.i18n.t('filter.montage'), extensions: [MONTAGE_EXTENSION] }],
        near ? `${dirName(near)}/${file}` : file,
      );
      if (!path) return undefined;
      if (!isMontageFile(path)) path = `${path}.${MONTAGE_EXTENSION}`;
    }
    try {
      await this.montages.writeCopy(path);
      return path;
    } catch (err) {
      this.message.set({ key: 'save.error', params: { message: errorMessage(err) } });
      return undefined;
    }
  }

  /** Mixdown: asks format and quality, then where to save the file. */
  async exportDialog(): Promise<void> {
    if (this.montages.isEmpty() || this.exporter.progress()) return;
    if (!this.mixer.isComplete()) return this.message.set({ key: 'export.notReady' });
    // a kit not installed is played by the default one: the file would not sound as meant
    const missing = this.missingKits();
    if (missing.length) {
      const choice = await this.asks.ask(this.i18n.t('export.title'), this.i18n.t('export.kitMissing', { kits: missing.join(', ') }), { yes: this.i18n.t('export.anyway'), no: this.i18n.t('common.cancel') });
      if (choice !== 'yes') return;
    }
    const formats = this.engine.exportFormats;
    const initial: ExportOptions = this.exportOptions ?? {
      format: formats.includes('mp3') ? 'mp3' : formats[0],
      channels: this.montages.montage().channels,
      sampleRate: this.mixer.sampleRate(),
      bitDepth: 16,
      bitrate: 192,
      quality: 6,
      normalize: false,
    };
    // what is being listened to, unless told otherwise
    const data: ExportOptions = { ...initial, route: this.routes.active()?.trackId };
    const ref = this.dialogs.open(ExportDialogComponent, { data, autoFocus: 'dialog' });
    const options = await firstValueFrom(ref.afterClosed());
    if (!options) return;
    this.exportOptions = options;

    const format = FORMATS.find((f) => f.id === options.format)!;
    const base = this.montages.path() ?? this.montages.montage().sources[0]?.path;
    const defaultPath = base ? `${dirName(base)}/${this.montages.fileName() ?? baseName(base)}.${format.extension}` : undefined;
    let path = await this.files.showSaveDialog(
      this.i18n.t('export.title'),
      [{ name: format.label, extensions: [format.extension] }],
      defaultPath,
    );
    if (!path) return;
    if (!path.toLowerCase().endsWith(`.${format.extension}`)) path = `${path}.${format.extension}`;
    try {
      await this.exporter.export(path, options);
      this.message.set({ key: 'export.done', params: { path } });
    } catch (err) {
      this.message.set({ key: 'export.error', params: { message: errorMessage(err) } });
    }
  }

  /** Closes the window, asking what to do with unsaved changes. */
  async close(): Promise<void> {
    if (await this.confirmDiscard()) await this.shell.exit();
  }

  /** Restarts the app (asking about unsaved changes) with the developer tools as set. */
  async restartForDevTools(): Promise<void> {
    if (await this.confirmDiscard()) await this.devTools.relaunch(this.settings.devTools());
  }

  /** With unsaved changes asks whether to save them; false when the user cancels (or saving fails). */
  async confirmDiscard(): Promise<boolean> {
    if (!this.montages.dirty()) return true;
    const choice = await this.asks.ask(this.title(), this.i18n.t('montage.unsaved'), { cancellable: true, yes: this.i18n.t('ask.save'), no: this.i18n.t('ask.dontSave') });
    if (choice === 'cancel') return false;
    return choice === 'no' || this.save();
  }

  private async write(path: string): Promise<boolean> {
    try {
      const saved = await this.montages.saveAs(path);
      this.message.set({ key: 'save.done', params: { path: saved } });
      void this.recent.touch(saved);
      return true;
    } catch (err) {
      this.message.set({ key: 'save.error', params: { message: errorMessage(err) } });
      return false;
    }
  }
}
