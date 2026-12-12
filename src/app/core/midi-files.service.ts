import { Injectable, inject } from '@angular/core';
import type { StatusMessage } from './document.service';
import { I18nService } from './i18n/i18n.service';
import { DEFAULT_DRUM_KIT } from './instruments/kit';
import { DRUM_CHANNEL, MIDI_EXTENSIONS, MidiFileTrack, midiFileClips, readMidiFile, writeMidiFile } from './montage/midi-file';
import { MidiClip, baseName, dirName, isMidiClip, isMidiTrack } from './montage/montage.model';
import { MontageService } from './montage/montage.service';
import { FileSystemPort } from './platform/file-system.port';

/** Outcome of the import of a MIDI file. */
export interface MidiImport {
  /** Track the clips went on. */
  trackId?: string;
  clips: MidiClip[];
  /** Parts of other instruments left out (only the drums for now). */
  skipped: number;
  /** Tempo changes off the bar lines ignored (see `midiFileClips`). */
  approximated: boolean;
}

const errorMessage = (err: unknown) => String((err as { message?: string })?.message ?? err);

/** Import and export of Standard MIDI Files (.mid): the notes of the MIDI tracks in and out of the montage. */
@Injectable({ providedIn: 'root' })
export class MidiFilesService {
  private readonly montages = inject(MontageService);
  private readonly files = inject(FileSystemPort);
  private readonly i18n = inject(I18nService);

  /**
   * Imports the drums of a MIDI file (channel 10) as MIDI clips from `start` (timeline seconds): on `trackId`
   * when it is a drum track, else on a new drum track. One undo step.
   */
  async import(path: string, start: number, trackId?: string): Promise<MidiImport> {
    const file = readMidiFile(await this.files.readBinary(path));
    const drums = file.parts.filter((p) => p.channel === DRUM_CHANNEL);
    const skipped = file.parts.length - drums.length;
    const { clips, approximated } = midiFileClips(file, drums.flatMap((p) => p.notes), true);
    const placed = clips.map((c) => ({ ...c, start: c.start + start }));
    if (!placed.length) return { clips: [], skipped, approximated };
    const target = this.montages.montage().tracks.find((t) => t.id === trackId && isMidiTrack(t) && t.instrument?.type === 'drums');
    if (target) {
      this.montages.update((m) => ({ ...m, tracks: m.tracks.map((t) => (t.id === target.id ? { ...t, clips: [...t.clips, ...placed] } : t)) }));
      return { trackId: target.id, clips: placed, skipped, approximated };
    }
    const names = [...new Set(drums.map((p) => p.name).filter((n) => n))];
    const name = names.length === 1 ? names[0]! : this.i18n.t('midi.drums');
    const id = this.montages.addMidiTrack(name, { type: 'drums', kit: DEFAULT_DRUM_KIT }, placed);
    return { trackId: id, clips: placed, skipped, approximated };
  }

  /** Imports MIDI files one after the other (see `import`), with the message for the status bar. */
  async importFiles(paths: string[], start: number, trackId?: string): Promise<StatusMessage> {
    let clips = 0;
    let skipped = 0;
    let approximated = false;
    for (const path of paths) {
      try {
        const result = await this.import(path, start, trackId);
        clips += result.clips.length;
        skipped += result.skipped;
        approximated ||= result.approximated;
      } catch (err) {
        return { key: 'midiFile.importError', params: { path, message: errorMessage(err) } };
      }
    }
    const notes = [skipped ? this.i18n.t('midiFile.skipped', { n: skipped }) : '', approximated ? this.i18n.t('midiFile.approximated') : '']
      .filter((n) => n)
      .join(' ');
    return clips ? { key: 'midiFile.imported', params: { n: clips, notes } } : { key: 'midiFile.noDrums', params: { notes } };
  }

  /**
   * Writes MIDI clips to a .mid file (see `writeMidiFile`): `clipIds` (the ones of MIDI tracks), else every clip
   * of `trackIds`, else of every MIDI track; a track of the file for each track of the montage. Returns the clips written.
   */
  async export(path: string, ids: { clipIds?: readonly string[]; trackIds?: readonly string[] } = {}): Promise<number> {
    const clipIds = ids.clipIds ? new Set(ids.clipIds) : undefined;
    const tracks: MidiFileTrack[] = this.montages
      .montage()
      .tracks.filter((t) => isMidiTrack(t) && (!ids.trackIds || ids.trackIds.includes(t.id)))
      .map((t) => ({
        name: t.name,
        drums: t.instrument?.type === 'drums',
        clips: t.clips.filter(isMidiClip).filter((c) => !clipIds || clipIds.has(c.id)),
      }))
      .filter((t) => t.clips.length);
    if (!tracks.length) throw new Error('no MIDI clips to export');
    await this.files.writeBinary(path, writeMidiFile(tracks));
    return tracks.reduce((n, t) => n + t.clips.length, 0);
  }

  /** Asks where to save the MIDI clips among `clipIds` (all the MIDI tracks when none) and writes them. */
  async exportDialog(clipIds: readonly string[]): Promise<StatusMessage | undefined> {
    const montage = this.montages.montage();
    const midiTracks = montage.tracks.filter(isMidiTrack);
    const chosen = midiTracks.flatMap((t) => t.clips.filter((c) => clipIds.includes(c.id)).map(() => t));
    const ids = chosen.length ? { clipIds } : {};
    // the name of the track when the clips are all of one
    const single = new Set(chosen.map((t) => t.id)).size === 1 ? chosen[0] : midiTracks.length === 1 && !chosen.length ? midiTracks[0] : undefined;
    const base = this.montages.path() ?? montage.sources[0]?.path;
    const stem = [this.montages.fileName() ?? (base ? baseName(base) : undefined), single?.name].filter((s) => s).join(' - ') || 'edimus';
    const defaultPath = base ? `${dirName(base)}/${stem}.mid` : `${stem}.mid`;
    let path = await this.files.showSaveDialog(this.i18n.t('midiFile.exportTitle'), [{ name: this.i18n.t('filter.midi'), extensions: MIDI_EXTENSIONS }], defaultPath);
    if (!path) return undefined;
    if (!MIDI_EXTENSIONS.some((e) => path!.toLowerCase().endsWith(`.${e}`))) path = `${path}.mid`;
    try {
      const n = await this.export(path, ids);
      return { key: 'midiFile.exported', params: { n, path } };
    } catch (err) {
      return { key: 'midiFile.exportError', params: { message: errorMessage(err) } };
    }
  }
}
