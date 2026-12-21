import { Injectable, inject } from '@angular/core';
import { zipSync } from 'fflate';
import { AskService } from './ask.service';
import { DocumentService, StatusMessage } from './document.service';
import { I18nService } from './i18n/i18n.service';
import { scoreToAbc } from './leadsheet/abc';
import { Score, buildScore } from './leadsheet/leadsheet';
import { scorePdf } from './leadsheet/score-pdf';
import { scoreFor } from './leadsheet/transpose';
import { LeadSheet, LeadSheetPart, Track, baseName, dirName, isMidiTrack, isRouteTrack } from './montage/montage.model';
import { MontageService } from './montage/montage.service';
import { FileSystemPort } from './platform/file-system.port';
import { PlatformInfo } from './platform/platform-info';

/** The instruments a theme is usually on; the others play the accompaniment too. */
const HORNS = ['trumpet', 'sax', 'trombone'];

/** The lead sheet of the montage (see docs/leadsheet.md): its choices, its parts and their PDFs. */
@Injectable({ providedIn: 'root' })
export class LeadSheetService {
  private readonly montages = inject(MontageService);
  private readonly documents = inject(DocumentService);
  private readonly files = inject(FileSystemPort);
  private readonly platform = inject(PlatformInfo);
  private readonly asks = inject(AskService);
  private readonly i18n = inject(I18nService);

  /** Tracks that may hold the melody. */
  melodyTracks(): Track[] {
    return this.montages.montage().tracks.filter((t) => isMidiTrack(t) && t.instrument?.type !== 'drums');
  }

  /** The choices saved in the montage, without the tracks no longer there; else what is most likely wanted. */
  settings(): LeadSheet {
    const montage = this.montages.montage();
    const routes = montage.tracks.filter(isRouteTrack);
    const saved = montage.leadSheet;
    if (!saved) {
      const melody = this.melodyTracks().find((t) => HORNS.includes(t.instrument?.type ?? ''));
      return { parts: ['C'], ...(melody ? { melodyTrackId: melody.id } : {}), ...(routes[0] ? { routeTrackId: routes[0].id } : {}) };
    }
    const { melodyTrackId, routeTrackId, ...rest } = saved;
    return {
      ...rest,
      ...(this.melodyTracks().some((t) => t.id === melodyTrackId) ? { melodyTrackId } : {}),
      ...(routes.some((t) => t.id === routeTrackId) ? { routeTrackId } : {}),
    };
  }

  /** Keeps the choices in the montage (one undo step); nothing when they are the same, or while it is locked. */
  save(settings: LeadSheet): void {
    const text = (s?: LeadSheet) => s && JSON.stringify([s.composer, s.style, s.key, s.melodyTrackId, s.routeTrackId, s.parts]);
    if (text(settings) !== text(this.montages.montage().leadSheet)) this.montages.update((m) => ({ ...m, leadSheet: settings }));
  }

  /** The lead sheet in concert pitch; null without a structure. */
  score(settings: LeadSheet): Score | null {
    return buildScore(this.montages.montage(), this.documents.title(), settings);
  }

  abc(score: Score, part: LeadSheetPart): string {
    return scoreToAbc(scoreFor(score, part), this.i18n.t('leadsheet.formLabel'));
  }

  partName(part: LeadSheetPart): string {
    return this.i18n.t(`leadsheet.part.${part}`);
  }

  /**
   * Saves the parts chosen as PDF files, one each: the user chooses the first, the others go beside it. Undefined
   * when cancelled.
   */
  async savePdf(settings: LeadSheet): Promise<StatusMessage | undefined> {
    const score = this.score(settings);
    const { parts } = settings;
    if (!score || !parts.length) return undefined;
    const extension = this.extension(parts);
    const base = this.montages.path() ?? this.montages.montage().sources[0]?.path;
    const name = this.fileName(score, parts);
    let path = await this.files.showSaveDialog(this.i18n.t('leadsheet.saveTitle'), [{ name: extension.toUpperCase(), extensions: [extension] }], base ? `${dirName(base)}/${name}` : name);
    if (!path) return undefined;
    if (!path.toLowerCase().endsWith(`.${extension}`)) path = `${path}.${extension}`;
    try {
      const paths = this.pathsOf(parts, path);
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
      await this.write(score, parts, paths);
      if (parts.length === 1) return { key: 'leadsheet.savedOne', params: { path } };
      return { key: 'leadsheet.saved', params: { n: parts.length, path: paths.length > 1 ? dirName(path) : path } };
    } catch (err) {
      return { key: 'leadsheet.saveError', params: { message: String((err as { message?: string })?.message ?? err) } };
    }
  }

  /**
   * Saves the parts for the AI, without questions: `target` is the file of the first part, or a folder for files named
   * after the piece. Existing files are an error unless `overwrite`. Returns the files written.
   */
  async exportPdf(settings: LeadSheet, target: string, overwrite: boolean): Promise<string[]> {
    const score = this.score(settings);
    if (!score) throw new Error('No structure in this montage: write it with set_chart');
    const { parts } = settings;
    const path = target.replace(/\\/g, '/').replace(/\/+$/, '');
    const isFile = /\.(pdf|zip)$/i.test(path);
    const paths = this.pathsOf(parts, isFile ? path.replace(/\.\w+$/, `.${this.extension(parts)}`) : `${path}/${this.fileName(score, parts)}`);
    // the browser downloads: it has no folders
    if (this.platform.kind !== 'web' && !(await this.files.exists(dirName(paths[0])))) throw new Error(`No folder ${dirName(paths[0])}`);
    const taken = await this.taken(paths);
    if (taken.length && !overwrite) throw new Error(`${taken.join(', ')} exists: pass overwrite true to replace it`);
    await this.write(score, parts, paths);
    return paths;
  }

  /** The browser has no folders to write in: there more parts are one zip file. */
  private extension(parts: readonly LeadSheetPart[]): 'pdf' | 'zip' {
    return parts.length > 1 && this.platform.kind === 'web' ? 'zip' : 'pdf';
  }

  /** Part in the name of a file, in plain letters. */
  private suffix(part: LeadSheetPart): string {
    return ` (${this.partName(part).replace('♭', 'b')})`;
  }

  private stem(score: Score): string {
    return score.title.replace(/[\\/:*?"<>|]/g, '-');
  }

  /** Name of the first file, when nobody gives another. */
  private fileName(score: Score, parts: readonly LeadSheetPart[]): string {
    const extension = this.extension(parts);
    return `${this.stem(score)}${extension === 'zip' ? '' : this.suffix(parts[0])}.${extension}`;
  }

  /** The files of the parts, from the one of the first. */
  private pathsOf(parts: readonly LeadSheetPart[], path: string): string[] {
    if (this.extension(parts) === 'zip') return [path];
    const chosen = baseName(path);
    const first = this.suffix(parts[0]);
    const stem = chosen.endsWith(first) ? chosen.slice(0, -first.length) : chosen;
    return parts.map((part, i) => (i ? `${dirName(path)}/${stem}${this.suffix(part)}.pdf` : path));
  }

  private async taken(paths: readonly string[]): Promise<string[]> {
    const taken: string[] = [];
    for (const path of paths) if (await this.files.exists(path)) taken.push(path);
    return taken;
  }

  private async write(score: Score, parts: readonly LeadSheetPart[], paths: readonly string[]): Promise<void> {
    const pdf = (part: LeadSheetPart) => scorePdf(this.abc(score, part), score.title, this.partName(part));
    if (this.extension(parts) === 'pdf') {
      for (const [i, part] of parts.entries()) await this.files.writeBinary(paths[i], await pdf(part));
      return;
    }
    const entries: Record<string, Uint8Array> = {};
    for (const part of parts) entries[`${this.stem(score)}${this.suffix(part)}.pdf`] = new Uint8Array(await pdf(part));
    const data = zipSync(entries, { level: 0 });
    await this.files.writeBinary(paths[0], data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength) as ArrayBuffer);
  }
}
