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
   * Saves the parts chosen as PDF files, one each: the user chooses the first, the others go beside it. The browser
   * has no folders to write in: there more parts are one zip file. Undefined when cancelled.
   */
  async savePdf(settings: LeadSheet): Promise<StatusMessage | undefined> {
    const score = this.score(settings);
    const { parts } = settings;
    if (!score || !parts.length) return undefined;
    const zip = parts.length > 1 && this.platform.kind === 'web';
    const extension = zip ? 'zip' : 'pdf';
    // plain letters in the names of the files
    const suffix = (part: LeadSheetPart) => ` (${this.partName(part).replace('♭', 'b')})`;
    const title = score.title.replace(/[\\/:*?"<>|]/g, '-');
    const base = this.montages.path() ?? this.montages.montage().sources[0]?.path;
    const name = `${title}${zip ? '' : suffix(parts[0])}.${extension}`;
    let path = await this.files.showSaveDialog(this.i18n.t('leadsheet.saveTitle'), [{ name: extension.toUpperCase(), extensions: [extension] }], base ? `${dirName(base)}/${name}` : name);
    if (!path) return undefined;
    if (!path.toLowerCase().endsWith(`.${extension}`)) path = `${path}.${extension}`;
    const pdf = (part: LeadSheetPart) => scorePdf(this.abc(score, part), score.title, this.partName(part));
    try {
      if (zip) {
        const entries: Record<string, Uint8Array> = {};
        for (const part of parts) entries[`${title}${suffix(part)}.pdf`] = new Uint8Array(await pdf(part));
        const data = zipSync(entries, { level: 0 });
        await this.files.writeBinary(path, data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength) as ArrayBuffer);
        return { key: 'leadsheet.saved', params: { n: parts.length, path } };
      }
      const chosen = baseName(path);
      const stem = chosen.endsWith(suffix(parts[0])) ? chosen.slice(0, -suffix(parts[0]).length) : chosen;
      const paths = parts.map((part, i) => (i ? `${dirName(path!)}/${stem}${suffix(part)}.pdf` : path!));
      // the dialog asked only about the first
      const taken: string[] = [];
      for (const other of paths.slice(1)) if (await this.files.exists(other)) taken.push(baseName(other));
      if (taken.length) {
        const choice = await this.asks.ask(this.i18n.t('leadsheet.saveTitle'), this.i18n.t('leadsheet.overwrite', { names: taken.join(', ') }), {
          yes: this.i18n.t('leadsheet.overwriteYes'),
          no: this.i18n.t('common.cancel'),
          danger: true,
        });
        if (choice !== 'yes') return undefined;
      }
      for (const [i, part] of parts.entries()) await this.files.writeBinary(paths[i], await pdf(part));
      return parts.length > 1 ? { key: 'leadsheet.saved', params: { n: parts.length, path: dirName(path) } } : { key: 'leadsheet.savedOne', params: { path } };
    } catch (err) {
      return { key: 'leadsheet.saveError', params: { message: String((err as { message?: string })?.message ?? err) } };
    }
  }
}
