import { Injectable, inject } from '@angular/core';
import type { StatusMessage } from './document.service';
import { I18nService } from './i18n/i18n.service';
import { InstrumentService } from './instruments/instrument.service';
import { defaultInstrument, foldIntoRange } from './instruments/kit';
import { GM_PROGRAMS, MIDI_EXTENSIONS, MidiFilePart, MidiFileTrack, midiFileClips, partInstrument, readMidiFile, writeMidiFile } from './montage/midi-file';
import { InstrumentType, MidiClip, Track, baseName, dirName, isMidiClip, isMidiTrack } from './montage/montage.model';
import { MontageService } from './montage/montage.service';
import { FileSystemPort } from './platform/file-system.port';

/** Outcome of the import of a MIDI file. */
export interface MidiImport {
  /** Tracks the clips went on, with their clips. */
  tracks: { trackId: string; type: InstrumentType; clips: MidiClip[] }[];
  clips: MidiClip[];
  /** Parts of instruments the app lacks, left out. */
  skipped: number;
  /** Notes out of the range of the instrument moved by octaves into it. */
  folded: number;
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
  private readonly instruments = inject(InstrumentService);

  /**
   * Imports the parts of a MIDI file the app can play as MIDI clips from `start` (timeline seconds): the drums
   * (channel 10, all on one drum track) and each bass, piano, trumpet, trombone and sax part (by its GM program, see `partInstrument`) on a
   * track of its own. A part goes on `trackId` when that track plays its instrument (the first such part), else on
   * a new track. Notes out of the range of the kit move by octaves into it. One undo step.
   */
  async import(path: string, start: number, trackId?: string): Promise<MidiImport> {
    const file = readMidiFile(await this.files.readBinary(path));
    const drums = file.parts.filter((p) => partInstrument(p) === 'drums');
    const pitched = file.parts.flatMap((p) => {
      const type = partInstrument(p);
      return type && type !== 'drums' ? [{ type, parts: [p] }] : [];
    });
    const skipped = file.parts.length - drums.length - pitched.length;
    const groups: { type: InstrumentType; parts: MidiFilePart[] }[] = [
      ...(drums.length ? [{ type: 'drums' as const, parts: drums }] : []),
      ...pitched,
    ];
    let approximated = false;
    let folded = 0;
    const montage = this.montages.montage();
    const target = montage.tracks.find((t) => t.id === trackId && isMidiTrack(t));
    let targetUsed = false;
    const tracks: MidiImport['tracks'] = [];
    const added: Track[] = [];
    for (const group of groups) {
      const result = midiFileClips(file, group.parts.flatMap((p) => p.notes), group.type === 'drums', group.type === 'piano' ? group.parts.flatMap((p) => p.pedal ?? []) : []);
      approximated ||= result.approximated;
      let clips = result.clips.map((c) => ({ ...c, start: c.start + start }));
      if (!clips.length) continue;
      const onTarget = !!target && !targetUsed && (target.instrument?.type ?? 'drums') === group.type;
      const instrument = (onTarget && target.instrument) || defaultInstrument(group.type);
      if (group.type !== 'drums') {
        const range = (await this.instruments.info(instrument)).range;
        if (range) {
          clips = clips.map((c) => ({
            ...c,
            notes: c.notes.map((n) => {
              const note = foldIntoRange(n.note, range);
              if (note !== n.note) folded++;
              return note === n.note ? n : { ...n, note };
            }),
          }));
        }
      }
      if (onTarget) {
        targetUsed = true;
        tracks.push({ trackId: target.id, type: group.type, clips });
        continue;
      }
      const names = [...new Set(group.parts.map((p) => p.name).filter((n) => n))];
      const name = names.length === 1 ? names[0]! : this.i18n.t(`midi.${group.type}`);
      const id = crypto.randomUUID();
      added.push({ id, name, kind: 'midi', instrument, clips });
      tracks.push({ trackId: id, type: group.type, clips });
    }
    if (tracks.length) {
      const toTarget = tracks.find((t) => t.trackId === target?.id)?.clips ?? [];
      this.montages.update((m) => ({
        ...m,
        tracks: [...m.tracks.map((t) => (toTarget.length && t.id === target!.id ? { ...t, clips: [...t.clips, ...toTarget] } : t)), ...added],
      }));
    }
    return { tracks, clips: tracks.flatMap((t) => t.clips), skipped, folded, approximated };
  }

  /** Imports MIDI files one after the other (see `import`), with the message for the status bar. */
  async importFiles(paths: string[], start: number, trackId?: string): Promise<StatusMessage> {
    let clips = 0;
    let skipped = 0;
    let folded = 0;
    let approximated = false;
    for (const path of paths) {
      try {
        const result = await this.import(path, start, trackId);
        clips += result.clips.length;
        skipped += result.skipped;
        folded += result.folded;
        approximated ||= result.approximated;
      } catch (err) {
        return { key: 'midiFile.importError', params: { path, message: errorMessage(err) } };
      }
    }
    const notes = [
      skipped ? this.i18n.t('midiFile.skipped', { n: skipped }) : '',
      folded ? this.i18n.t('midiFile.folded', { n: folded }) : '',
      approximated ? this.i18n.t('midiFile.approximated') : '',
    ]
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
        drums: (t.instrument?.type ?? 'drums') === 'drums',
        program: t.instrument && GM_PROGRAMS[t.instrument.type],
        pedal: t.instrument?.type === 'piano',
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
