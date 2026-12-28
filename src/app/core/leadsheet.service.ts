import { Injectable, inject } from '@angular/core';
import { zipSync } from 'fflate';
import { AskService } from './ask.service';
import { DocumentService, StatusMessage } from './document.service';
import { I18nService } from './i18n/i18n.service';
import type { TranslationKey } from './i18n/it';
import { scoreToAbc } from './leadsheet/abc';
import { Score, buildScore } from './leadsheet/leadsheet';
import { needsTwoStaves } from './leadsheet/piano';
import { scorePdf } from './leadsheet/score-pdf';
import { scoreFor } from './leadsheet/transpose';
import { InstrumentType, LEAD_SHEET_PARTS, LeadSheet, LeadSheetItem, LeadSheetPart, Track, baseName, dirName, isMidiClip, isMidiTrack, isRouteTrack } from './montage/montage.model';
import { MontageService } from './montage/montage.service';
import { FileSystemPort } from './platform/file-system.port';
import { PlatformInfo } from './platform/platform-info';

/** The instruments a theme is usually on; the others play the accompaniment too. */
const HORNS = ['trumpet', 'sax', 'trombone'];

/** Part each instrument reads: the piano has its own, or concert pitch for a theme. */
const PART_OF: Partial<Record<InstrumentType, LeadSheetPart>> = { bass: 'bass', trombone: 'bass', drums: 'drums', trumpet: 'Bb', sax: 'Bb' };

/** A text without what the name of a file cannot hold. */
const plain = (text: string) => text.replace(/[\\/:*?"<>|]/g, '-');

/** The lead sheets of the montage (see docs/leadsheet.md): their choices, one for each track wanted, and their PDFs. */
@Injectable({ providedIn: 'root' })
export class LeadSheetService {
  private readonly montages = inject(MontageService);
  private readonly documents = inject(DocumentService);
  private readonly files = inject(FileSystemPort);
  private readonly platform = inject(PlatformInfo);
  private readonly asks = inject(AskService);
  private readonly i18n = inject(I18nService);

  /** Tracks that may have a lead sheet, one for each player. */
  tracks(): Track[] {
    return this.montages.montage().tracks.filter(isMidiTrack);
  }

  /** Part read by the instrument of a track. */
  partOf(trackId: string | undefined): LeadSheetPart {
    return this.partFor(this.track(trackId));
  }

  /** Part read by the instrument of a track, also of one not in the montage. */
  partFor(track: Track | undefined): LeadSheetPart {
    const type = track?.instrument?.type;
    if (type !== 'piano') return (type && PART_OF[type]) ?? 'C';
    // the clips far one from the other: their notes are not together
    const notes = track!.clips.filter(isMidiClip).flatMap((clip, i) => clip.notes.map((n) => ({ beat: n.beat + i * 1e6, note: n.note })));
    return needsTwoStaves(notes) ? 'piano' : 'C';
  }

  private readonly track = (id: string | undefined) => this.tracks().find((t) => t.id === id);

  /** The one shown first: of the theme when a horn may be playing it, else of the chords. */
  first(): LeadSheetItem {
    const theme = this.tracks().find((t) => HORNS.includes(t.instrument?.type ?? ''));
    return theme ? { trackId: theme.id, part: this.partOf(theme.id) } : { part: 'C' };
  }

  /** The choices saved in the montage, without the tracks no longer there; else what is most likely wanted. */
  settings(): LeadSheet {
    const montage = this.montages.montage();
    const routes = montage.tracks.filter(isRouteTrack);
    const saved = montage.leadSheet;
    if (!saved) return { sheets: [], ...(routes[0] ? { routeTrackId: routes[0].id } : {}) };
    const { routeTrackId, sheets, ...rest } = saved;
    return {
      ...rest,
      sheets: sheets.filter((s) => (!s.trackId || this.track(s.trackId)) && this.partsOf(s.trackId).includes(s.part)),
      ...(routes.some((t) => t.id === routeTrackId) ? { routeTrackId } : {}),
    };
  }

  /** Keeps the choices in the montage (one undo step); nothing when they are the same, or while it is locked. */
  save(settings: LeadSheet): void {
    const text = (s?: LeadSheet) => s && JSON.stringify([s.composer, s.style, s.key, s.routeTrackId, s.sheets.map((i) => [i.trackId, i.part])]);
    if (text(settings) !== text(this.montages.montage().leadSheet)) this.montages.update((m) => ({ ...m, leadSheet: settings }));
  }

  /** A lead sheet (without one, of the chords only) in concert pitch; null without a structure. */
  score(settings: LeadSheet, item?: LeadSheetItem): Score | null {
    const part = item?.part;
    return buildScore(this.montages.montage(), this.documents.title(), settings, item?.trackId, part === 'piano' || part === 'drums' ? part : 'melody');
  }

  abc(score: Score, part: LeadSheetPart): string {
    const pieceName = (name: string) => {
      const key = `drum.${name}`;
      const label = this.i18n.t(key as TranslationKey);
      return label === key ? name : label;
    };
    return scoreToAbc(scoreFor(score, part), this.i18n.t('leadsheet.formLabel'), pieceName);
  }

  /** Parts a track can be written in: the drums have only theirs, with the hits or without, and two staves are for a piano. */
  partsOf(trackId: string | undefined): readonly LeadSheetPart[] {
    const type = this.track(trackId)?.instrument?.type;
    return LEAD_SHEET_PARTS.filter((p) => (p === 'drums' || p === 'slashes') === (type === 'drums') && (p !== 'piano' || type === 'piano'));
  }

  /** Name of a lead sheet: `Tromba (Si♭)`; an instrument with a clef of its own needs only the name of the track. */
  name({ trackId, part }: LeadSheetItem): string {
    const name = this.track(trackId)?.name ?? this.i18n.t('leadsheet.chordsOnly');
    const obvious = part === 'piano' || (part === this.partOf(trackId) && (part === 'bass' || part === 'drums'));
    return obvious ? name : `${name} (${this.i18n.t(`leadsheet.part.${part}`)})`;
  }

  /**
   * Saves the lead sheets chosen as PDF files, one each: the user chooses the first, the others go beside it. Undefined
   * when cancelled.
   */
  async savePdf(settings: LeadSheet): Promise<StatusMessage | undefined> {
    const { sheets } = settings;
    if (!sheets.length || !this.score(settings)) return undefined;
    const extension = this.extension(sheets);
    const base = this.montages.path() ?? this.montages.montage().sources[0]?.path;
    const name = this.fileName(sheets);
    let path = await this.files.showSaveDialog(this.i18n.t('leadsheet.saveTitle'), [{ name: extension.toUpperCase(), extensions: [extension] }], base ? `${dirName(base)}/${name}` : name);
    if (!path) return undefined;
    if (!path.toLowerCase().endsWith(`.${extension}`)) path = `${path}.${extension}`;
    try {
      const paths = this.pathsOf(sheets, path);
      // the dialog asked only about the first
      const taken = await this.taken(paths.slice(1));
      if (taken.length) {
        const choice = await this.asks.ask(this.i18n.t('leadsheet.saveTitle'), this.i18n.t('leadsheet.overwrite', { names: taken.map(baseName).join(', ') }), {
          yes: this.i18n.t('leadsheet.overwriteYes'),
          no: this.i18n.t('common.cancel'),
          danger: true,
        });
        if (choice !== 'yes') return undefined;
      }
      await this.write(settings, paths);
      if (sheets.length === 1) return { key: 'leadsheet.savedOne', params: { path } };
      return { key: 'leadsheet.saved', params: { n: sheets.length, path: paths.length > 1 ? dirName(path) : path } };
    } catch (err) {
      return { key: 'leadsheet.saveError', params: { message: String((err as { message?: string })?.message ?? err) } };
    }
  }

  /**
   * Saves the lead sheets for the AI, without questions: `target` is the file of the first, or a folder for files named
   * after the piece. Existing files are an error unless `overwrite`. Returns the files written.
   */
  async exportPdf(settings: LeadSheet, target: string, overwrite: boolean): Promise<string[]> {
    if (!this.score(settings)) throw new Error('No structure in this montage: write it with set_chart');
    const { sheets } = settings;
    const path = target.replace(/\\/g, '/').replace(/\/+$/, '');
    const isFile = /\.(pdf|zip)$/i.test(path);
    const paths = this.pathsOf(sheets, isFile ? path.replace(/\.\w+$/, `.${this.extension(sheets)}`) : `${path}/${this.fileName(sheets)}`);
    // the browser downloads: it has no folders
    if (this.platform.kind !== 'web' && !(await this.files.exists(dirName(paths[0])))) throw new Error(`No folder ${dirName(paths[0])}`);
    const taken = await this.taken(paths);
    if (taken.length && !overwrite) throw new Error(`${taken.join(', ')} exists: pass overwrite true to replace it`);
    await this.write(settings, paths);
    return paths;
  }

  /** The browser has no folders to write in: there more lead sheets are one zip file. */
  private extension(sheets: readonly LeadSheetItem[]): 'pdf' | 'zip' {
    return sheets.length > 1 && this.platform.kind === 'web' ? 'zip' : 'pdf';
  }

  /** What tells the files apart, in plain letters: ` - Tromba (Sib)`, numbered when two tracks have the same name. */
  private suffixes(sheets: readonly LeadSheetItem[]): string[] {
    const names = sheets.map((s) => plain(this.name(s).replace('♭', 'b')));
    return names.map((name, i) => {
      const before = names.slice(0, i).filter((n) => n.toLowerCase() === name.toLowerCase()).length;
      return ` - ${name}${before ? ` ${before + 1}` : ''}`;
    });
  }

  private stem(): string {
    return plain(this.documents.title());
  }

  /** Name of the first file, when nobody gives another. */
  private fileName(sheets: readonly LeadSheetItem[]): string {
    const extension = this.extension(sheets);
    return `${this.stem()}${extension === 'zip' ? '' : this.suffixes(sheets)[0]}.${extension}`;
  }

  /** The files of the lead sheets, from the one of the first. */
  private pathsOf(sheets: readonly LeadSheetItem[], path: string): string[] {
    if (this.extension(sheets) === 'zip') return [path];
    const suffixes = this.suffixes(sheets);
    const chosen = baseName(path);
    const stem = chosen.endsWith(suffixes[0]) ? chosen.slice(0, -suffixes[0].length) : chosen;
    return suffixes.map((suffix, i) => (i ? `${dirName(path)}/${stem}${suffix}.pdf` : path));
  }

  private async taken(paths: readonly string[]): Promise<string[]> {
    const taken: string[] = [];
    for (const path of paths) if (await this.files.exists(path)) taken.push(path);
    return taken;
  }

  private async write(settings: LeadSheet, paths: readonly string[]): Promise<void> {
    const { sheets } = settings;
    // all from the montage as it is now
    const texts = sheets.map((item) => ({ abc: this.abc(this.score(settings, item)!, item.part), name: this.name(item) }));
    const title = this.documents.title();
    const pdf = ({ abc, name }: (typeof texts)[number]) => scorePdf(abc, title, name);
    if (this.extension(sheets) === 'pdf') {
      for (const [i, text] of texts.entries()) await this.files.writeBinary(paths[i], await pdf(text));
      return;
    }
    const entries: Record<string, Uint8Array> = {};
    for (const [i, suffix] of this.suffixes(sheets).entries()) entries[`${this.stem()}${suffix}.pdf`] = new Uint8Array(await pdf(texts[i]));
    const data = zipSync(entries, { level: 0 });
    await this.files.writeBinary(paths[0], data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength) as ArrayBuffer);
  }
}
