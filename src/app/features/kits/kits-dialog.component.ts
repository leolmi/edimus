import { ChangeDetectionStrategy, Component, DestroyRef, computed, inject, signal } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MAT_DIALOG_DATA, MatDialog, MatDialogModule } from '@angular/material/dialog';
import { MatIconModule } from '@angular/material/icon';
import { MatListModule } from '@angular/material/list';
import { MatProgressBarModule } from '@angular/material/progress-bar';
import { MatProgressSpinnerModule } from '@angular/material/progress-spinner';
import { MatSelectModule } from '@angular/material/select';
import { MatTooltipModule } from '@angular/material/tooltip';
import { AskService } from '../../core/ask.service';
import { I18nService } from '../../core/i18n/i18n.service';
import type { TranslationKey } from '../../core/i18n/it';
import { TranslatePipe } from '../../core/i18n/translate.pipe';
import { DEFAULT_KITS } from '../../core/instruments/kit';
import { CatalogKit, CatalogStatus, DownloadResult, KitCatalogService } from '../../core/instruments/kit-catalog.service';
import { KitPreviewService } from '../../core/instruments/kit-preview.service';
import { AvailableKit, KitRegistryService } from '../../core/instruments/kit-registry.service';
import type { InstrumentType } from '../../core/montage/montage.model';
import { MontageService } from '../../core/montage/montage.service';
import type { KitEntry } from '../../core/platform/kit-store.port';
import { ShellPort } from '../../core/platform/shell.port';
import { SettingsService } from '../../core/settings.service';
import { FieldComponent } from '../../shared/controls/field.component';

/** Kits to download as soon as the window opens (Download of a missing kit, question when a montage opens), category shown first. */
export interface KitsDialogData {
  download?: string[];
  instrument?: InstrumentType;
}

/** Category of the window: a kind of instrument, or the kits that cannot be used. */
type Category = InstrumentType | 'invalid';

const TYPES = Object.keys(DEFAULT_KITS) as InstrumentType[];

const mb = (bytes: number) => (bytes / 1e6).toFixed(1);

const KITS_DIALOG = 'kits';

/** Opens the Instruments window (once). */
export function openKitsDialog(dialogs: MatDialog, data: KitsDialogData = {}): void {
  const open = dialogs.getDialogById(KITS_DIALOG);
  if (open) {
    const window = open.componentInstance as KitsDialogComponent;
    if (data.instrument) window.showType(data.instrument);
    if (data.download?.length) void window.download(data.download);
    return;
  }
  dialogs.open(KitsDialogComponent, { id: KITS_DIALOG, data, autoFocus: 'dialog', maxWidth: '95vw' });
}

/** A kit as listed: installed, or of the catalog (to download, to update, too new for the app). */
interface KitRow {
  key: string;
  name: string;
  summary: string;
  meta: string;
  icon: string;
  installed?: AvailableKit;
  catalog?: CatalogKit;
  status?: CatalogStatus;
  /** It can be heard. */
  preview: boolean;
  source?: string;
  url?: string;
  license?: string;
}

/**
 * Instruments window: the kinds of instrument at the side, the kits of the chosen one in the middle, with a search on
 * name, id and description and a filter (all, installed, to download). Each kit has a preview to hear, its information
 * (author, license) and, by its state, Download, Update or Remove; the catalog of the repository is read when the
 * window opens, never by itself. The kits that cannot be used have a category of their own, with the reason. Below:
 * Add from folder, Open the kits folder and Refresh.
 */
@Component({
  selector: 'app-kits-dialog',
  imports: [MatButtonModule, MatDialogModule, MatIconModule, MatListModule, MatProgressBarModule, MatProgressSpinnerModule, MatSelectModule, MatTooltipModule, FieldComponent, TranslatePipe],
  template: `
    <h2 mat-dialog-title>{{ 'kits.title' | t }}</h2>
    <mat-dialog-content class="content">
      <mat-nav-list class="types" [attr.aria-label]="'kits.category' | t">
        @for (group of groups(); track group.type) {
          <button mat-list-item [activated]="type() === group.type" [attr.aria-current]="type() === group.type" (click)="choose(group.type)">
            <span matListItemTitle>{{ group.title | t }}</span>
            <span matListItemMeta>{{ group.count }}</span>
          </button>
        }
        @if (invalid().length) {
          <button mat-list-item [activated]="type() === 'invalid'" [attr.aria-current]="type() === 'invalid'" (click)="choose('invalid')">
            <span matListItemTitle>{{ 'kits.invalid' | t }}</span>
            <span matListItemMeta>{{ invalid().length }}</span>
          </button>
        }
      </mat-nav-list>
      <div class="main">
        <div class="filters">
          <app-field class="search">
            <mat-icon class="search-icon">search</mat-icon>
            <input #search [value]="query()" (input)="query.set(search.value)" [placeholder]="'kits.search' | t" [attr.aria-label]="'kits.search' | t" />
          </app-field>
          <app-field class="show">
            <mat-select [value]="show()" (selectionChange)="show.set($event.value)" [attr.aria-label]="'kits.show' | t">
              <mat-option value="all">{{ 'kits.show.all' | t }}</mat-option>
              <mat-option value="installed">{{ 'kits.show.installed' | t }}</mat-option>
              <mat-option value="catalog">{{ 'kits.show.catalog' | t }}</mat-option>
            </mat-select>
          </app-field>
        </div>
        <div class="list">
          @if (type() === 'invalid') {
            @for (entry of shownInvalid(); track entry.instrument + '/' + entry.id) {
              <div class="row">
                <mat-icon class="state error">error</mat-icon>
                <div class="text">
                  <span class="name">{{ entry.instrument }}/{{ entry.id }}</span>
                  <span class="meta">{{ problem(entry) }}</span>
                </div>
                @if (entry.origin === 'user') {
                  <button mat-button [disabled]="busy()" (click)="remove(entry)">{{ 'kits.remove' | t }}</button>
                }
              </div>
            } @empty {
              <p class="hint">{{ 'kits.none' | t }}</p>
            }
          } @else {
            @for (row of rows(); track row.key) {
              @let heard = previews.current()?.key === row.key ? previews.current() : null;
              @let open = info()?.key === row.key;
              <div class="kit">
                <div class="row">
                  <mat-icon class="state" [class.other]="!row.installed">{{ row.icon }}</mat-icon>
                  <div class="text">
                    <span class="name">{{ row.name }}</span>
                    <span class="summary">{{ row.summary }}</span>
                    <span class="meta">{{ row.meta }}</span>
                  </div>
                  @if (row.preview) {
                    @let tip = (heard ? 'kits.previewStop' : 'kits.preview') | t;
                    <button mat-icon-button (click)="listen(row)" [matTooltip]="tip" [attr.aria-label]="tip + ': ' + row.name">
                      @if (heard?.loading) {
                        <mat-progress-spinner mode="indeterminate" diameter="22" />
                      } @else {
                        <mat-icon>{{ heard ? 'stop' : 'play_arrow' }}</mat-icon>
                      }
                    </button>
                  }
                  <button mat-icon-button (click)="toggleInfo(row)" [matTooltip]="'kits.info' | t" [attr.aria-label]="('kits.info' | t) + ': ' + row.name" [attr.aria-expanded]="open">
                    <mat-icon>info</mat-icon>
                  </button>
                  <div class="action">
                    @if (row.catalog; as kit) {
                      @if (row.status !== 'newer') {
                        <button mat-stroked-button [disabled]="busy()" (click)="install([kit])">
                          {{ (row.status === 'update' ? 'kits.update' : 'kits.download') | t }}
                        </button>
                      }
                    } @else if (row.installed?.origin === 'user') {
                      <button mat-button [disabled]="busy()" (click)="remove(row.installed!)">{{ 'kits.remove' | t }}</button>
                    }
                  </div>
                </div>
                @if (open) {
                  <div class="info">
                    <dl>
                      <dt>{{ 'kits.source' | t }}</dt>
                      <dd>{{ row.source || '—' }}</dd>
                      @if (row.url; as url) {
                        <dt>{{ 'kits.page' | t }}</dt>
                        <dd><a [href]="url" (click)="openPage($event, url)">{{ url }}</a></dd>
                      }
                      <dt>{{ 'kits.license' | t }}</dt>
                      <dd>{{ row.license || '—' }}</dd>
                    </dl>
                    @if (info()?.license === null) {
                      <mat-progress-bar mode="indeterminate" />
                    } @else if (info()?.license; as text) {
                      <pre tabindex="0" [attr.aria-label]="'kits.license' | t">{{ text }}</pre>
                    }
                  </div>
                }
              </div>
            } @empty {
              <p class="hint">{{ 'kits.none' | t }}</p>
            }
          }
        </div>

        @if (catalog.progress(); as progress) {
          <div class="progress">
            <span>{{ 'kits.progress' | t: { name: catalogLabel(progress.id), done: mb(progress.done), total: mb(progress.total) } }}</span>
            <mat-progress-bar mode="determinate" [value]="progress.total ? (progress.done / progress.total) * 100 : 0" />
            <button mat-button (click)="catalog.cancel()">{{ 'common.cancel' | t }}</button>
          </div>
        } @else if (catalog.loading()) {
          <p class="hint">{{ 'kits.catalogLoading' | t }}</p>
          <mat-progress-bar mode="indeterminate" />
        } @else if (catalog.error(); as error) {
          <p class="hint error">{{ 'kits.catalogError' | t: { message: error } }}</p>
        }
        @if (message(); as message) {
          <p class="hint" [class.error]="message.error">{{ message.text }}</p>
        }
      </div>
    </mat-dialog-content>
    <mat-dialog-actions>
      <button mat-stroked-button [disabled]="busy()" (click)="addFolder()">
        <mat-icon>create_new_folder</mat-icon>
        {{ 'kits.addFolder' | t }}
      </button>
      @if (registry.canReveal) {
        <button mat-stroked-button (click)="registry.reveal()">
          <mat-icon>folder_open</mat-icon>
          {{ 'kits.reveal' | t }}
        </button>
      }
      <button mat-button [disabled]="busy()" (click)="refresh()">
        <mat-icon>refresh</mat-icon>
        {{ 'kits.refresh' | t }}
      </button>
      <span class="spacer"></span>
      <button mat-button mat-dialog-close>{{ 'common.close' | t }}</button>
    </mat-dialog-actions>
  `,
  styles: `
    .content {
      display: flex;
      gap: 20px;
      width: min(1000px, 94vw);
      box-sizing: border-box;
    }
    .types {
      flex: 0 0 220px;
      padding: 0;
      button {
        border: none;
        background: none;
        text-align: start;
        &[aria-current='true'] {
          background: var(--mat-sys-secondary-container);
        }
      }
    }
    .main {
      flex: 1 1 auto;
      min-width: 0;
      display: flex;
      flex-direction: column;
      gap: 8px;
    }
    .filters {
      display: flex;
      gap: 8px;
      .search {
        flex: 1 1 auto;
      }
      .show {
        flex: 0 0 160px;
      }
    }
    .search-icon {
      flex: none;
      color: var(--mat-sys-on-surface-variant);
    }
    /* fixed height: the window does not change size with the category or the search */
    .list {
      height: min(500px, 55vh);
      overflow-y: auto;
    }
    .hint {
      margin: 4px 0;
      color: var(--mat-sys-on-surface-variant);
      font: var(--mat-sys-body-small);
      &.error {
        color: var(--mat-sys-error);
      }
    }
    .kit + .kit {
      border-top: 1px solid var(--mat-sys-outline-variant);
    }
    .row {
      display: flex;
      align-items: center;
      gap: 4px;
      min-height: 68px;
      padding: 6px 8px 6px 4px;
      box-sizing: border-box;
    }
    .state {
      flex: none;
      margin-right: 10px;
      color: var(--mat-sys-primary);
      &.other {
        color: var(--mat-sys-on-surface-variant);
      }
      &.error {
        color: var(--mat-sys-error);
      }
    }
    .text {
      flex: 1 1 auto;
      min-width: 0;
      display: flex;
      flex-direction: column;
    }
    .name {
      font: var(--mat-sys-title-small);
    }
    .summary {
      font: var(--mat-sys-body-medium);
    }
    .meta {
      font: var(--mat-sys-body-small);
      color: var(--mat-sys-on-surface-variant);
    }
    /* same width in every row: preview and information stay in a column */
    .action {
      flex: 0 0 104px;
      display: flex;
      justify-content: flex-end;
    }
    .info {
      padding: 0 8px 12px 38px;
      dl {
        display: grid;
        grid-template-columns: max-content 1fr;
        gap: 4px 16px;
        margin: 0 0 8px;
        font: var(--mat-sys-body-medium);
      }
      dt {
        color: var(--mat-sys-on-surface-variant);
      }
      dd {
        margin: 0;
        overflow-wrap: anywhere;
      }
      a {
        color: var(--mat-sys-primary);
      }
      pre {
        max-height: 180px;
        margin: 0;
        padding: 10px 12px;
        overflow-y: auto;
        white-space: pre-wrap;
        border-radius: 4px;
        background: var(--mat-sys-surface-container-highest);
        font: 12px/1.5 Consolas, 'Cascadia Mono', monospace;
      }
    }
    .progress {
      display: flex;
      align-items: center;
      gap: 12px;
      font: var(--mat-sys-body-small);
      mat-progress-bar {
        flex: 1 1 auto;
      }
    }
    .spacer {
      flex: 1 1 auto;
    }
    /* narrow window: the instruments above the kits */
    @media (max-width: 720px) {
      .content {
        flex-direction: column;
        gap: 8px;
      }
      .types {
        flex: none;
        max-height: 150px;
        overflow-y: auto;
      }
      .list {
        height: 40vh;
      }
    }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class KitsDialogComponent {
  protected readonly registry = inject(KitRegistryService);
  protected readonly catalog = inject(KitCatalogService);
  private readonly montages = inject(MontageService);
  private readonly asks = inject(AskService);
  private readonly i18n = inject(I18nService);
  private readonly settings = inject(SettingsService);
  private readonly shell = inject(ShellPort);
  protected readonly previews = inject(KitPreviewService);

  protected readonly language = this.settings.language;
  protected readonly mb = mb;
  protected readonly message = signal<{ text: string; error: boolean } | null>(null);
  private readonly working = signal(false);
  protected readonly busy = computed(() => this.working() || !!this.catalog.progress());

  /** Category shown, words searched and which kits to show. */
  protected readonly type = signal<Category>(TYPES[0]);
  protected readonly query = signal('');
  protected readonly show = signal<'all' | 'installed' | 'catalog'>('all');

  /** By kind of instrument: the installed kits and those of the catalog to download or update. */
  protected readonly groups = computed(() => {
    const catalog = this.catalog.kits() ?? [];
    this.registry.available();
    return TYPES.map((type) => {
      const installed = this.registry.kits(type);
      const offered = catalog.filter((k) => k.instrument === type && this.catalog.status(k) !== 'installed');
      return { type, title: (type === 'piano' ? 'midi.keys' : `midi.${type}`) as TranslationKey, installed, catalog: offered, count: installed.length + offered.length };
    });
  });

  protected readonly invalid = computed(() => this.registry.entries().filter((e) => !e.kit));

  /** The kits of the category that match the search and the filter. */
  protected readonly rows = computed((): KitRow[] => {
    const group = this.groups().find((g) => g.type === this.type());
    if (!group) return [];
    const words = this.words();
    const show = this.show();
    const installed = group.installed.map(
      (entry): KitRow => ({
        key: `installed/${entry.id}`,
        name: this.registry.label(entry.kit),
        summary: this.registry.summary(entry.kit),
        meta: this.meta(entry),
        icon: 'check_circle',
        installed: entry,
        preview: true,
        source: entry.kit.source,
        url: entry.kit.url,
        license: entry.kit.license,
      }),
    );
    const offered = group.catalog.map((kit): KitRow => {
      const status = this.catalog.status(kit);
      return {
        key: `catalog/${kit.id}`,
        name: kit.label?.[this.language()] || kit.id,
        summary: kit.summary?.[this.language()] ?? '',
        meta: status === 'newer' ? this.i18n.t('kits.newer') : this.i18n.t('kits.catalogMeta', { version: kit.version, mb: mb(this.catalog.size(kit)), license: kit.license ?? '—' }),
        icon: status === 'newer' ? 'block' : 'cloud_download',
        catalog: kit,
        status,
        preview: !!kit.preview,
        source: kit.source,
        url: kit.url,
        license: kit.license,
      };
    });
    const texts = (row: KitRow) => {
      const kit = row.installed?.kit ?? row.catalog;
      return [kit?.id, row.name, row.summary, kit?.label?.it, kit?.label?.en, kit?.summary?.it, kit?.summary?.en];
    };
    return [...(show === 'catalog' ? [] : installed), ...(show === 'installed' ? [] : offered)].filter((row) => this.matches(words, ...texts(row)));
  });

  /** The kit whose information is open, and the text of its license (null: being read; empty: none, or not available). */
  protected readonly info = signal<{ key: string; license: string | null } | null>(null);

  protected readonly shownInvalid = computed(() => {
    const words = this.words();
    return this.show() === 'catalog' ? [] : this.invalid().filter((e) => this.matches(words, e.instrument, e.id));
  });

  private readonly words = computed(() => this.query().toLocaleLowerCase().split(/\s+/).filter(Boolean));

  /** Every word searched is in one of the texts. */
  private matches(words: string[], ...texts: (string | undefined)[]): boolean {
    const all = texts.filter(Boolean).join(' ').toLocaleLowerCase();
    return words.every((w) => all.includes(w));
  }

  protected choose(type: Category): void {
    if (type === this.type()) return;
    this.type.set(type);
    this.info.set(null);
    this.previews.stop();
  }

  /** Shows the category of this kind of instrument, with no search. */
  showType(type: InstrumentType): void {
    this.choose(type);
    this.query.set('');
    this.show.set('all');
  }

  constructor() {
    inject(DestroyRef).onDestroy(() => this.previews.stop());
    const data = inject<KitsDialogData | null>(MAT_DIALOG_DATA, { optional: true });
    if (data?.instrument) this.type.set(data.instrument);
    if (data?.download?.length) this.download(data.download);
    else void this.catalog.load();
  }

  protected async listen(row: KitRow): Promise<void> {
    this.message.set(null);
    try {
      await this.previews.toggle(row.key, row.installed ? { installed: row.installed } : { catalog: row.catalog! });
    } catch (err) {
      this.message.set({ text: this.i18n.t('kits.previewError', { message: String((err as { message?: string })?.message ?? err) }), error: true });
    }
  }

  /** Opens or closes the information about a kit, reading the text of its license. */
  protected async toggleInfo(row: KitRow): Promise<void> {
    if (this.info()?.key === row.key) return this.info.set(null);
    this.info.set({ key: row.key, license: null });
    let license: string | undefined;
    try {
      license = row.installed ? new TextDecoder().decode(await this.registry.read(row.installed, 'LICENSE')) : await this.catalog.license(row.catalog!);
    } catch {
      // the name of the license stays
    }
    if (this.info()?.key === row.key) this.info.set({ key: row.key, license: license?.trim() ?? '' });
  }

  /** The page of a kit opens in the system browser. */
  protected openPage(event: Event, url: string): void {
    event.preventDefault();
    void this.shell.openUrl(url);
  }

  /** Downloads the kits with these ids that the catalog has, saying which it lacks. */
  async download(ids: string[]): Promise<void> {
    if (this.busy()) return;
    this.message.set(null);
    const result = await this.catalog.installIds(ids);
    const parts = [this.outcome(result)];
    if (result.unknown.length) parts.push(this.i18n.t('kits.notInCatalog', { kits: result.unknown.join(', ') }));
    const text = parts.filter(Boolean).join(' ');
    this.message.set(text ? { text, error: !!result.error || !!result.unknown.length } : null);
  }

  protected async install(kits: CatalogKit[]): Promise<void> {
    this.message.set(null);
    const result = await this.catalog.install(kits);
    const text = this.outcome(result);
    this.message.set(text ? { text, error: !!result.error } : null);
  }

  private outcome(result: DownloadResult): string {
    if (result.error) return this.i18n.t('kits.downloadError', { message: result.error });
    if (result.cancelled) return this.i18n.t('kits.downloadCancelled');
    if (result.installed.length) return this.i18n.t('kits.downloaded', { kits: result.installed.map((id) => this.catalogLabel(id)).join(', ') });
    return '';
  }

  protected catalogLabel(id: string): string {
    const kit = this.catalog.find(id);
    return kit?.label?.[this.language()] || id;
  }

  /** Origin, version, size and license of an installed kit. */
  protected meta(entry: AvailableKit): string {
    const origin: TranslationKey =
      entry.origin === 'builtin' ? 'kits.origin.builtin' : this.catalog.find(entry.id)?.version === entry.kit.version ? 'kits.origin.downloaded' : 'kits.origin.added';
    return [this.i18n.t(origin), this.i18n.t('kits.version', { version: entry.kit.version }), entry.size ? `${mb(entry.size)} MB` : '', entry.kit.license ?? '']
      .filter(Boolean)
      .join(' · ');
  }

  protected problem(entry: KitEntry): string {
    return this.i18n.t(`kitProblem.${entry.problem ?? 'json'}` as TranslationKey);
  }

  /** Removes a user kit, asking first when tracks of the montage would lose it. */
  protected async remove(entry: KitEntry): Promise<void> {
    const builtin = this.registry.entries().some((e) => e.origin === 'builtin' && e.id === entry.id && e.kit);
    const used = entry.kit && !builtin && this.montages.montage().tracks.some((t) => t.instrument?.kit === entry.id);
    const name = entry.kit ? this.registry.label(entry.kit) : entry.id;
    if (used) {
      const choice = await this.asks.ask(this.i18n.t('kits.title'), this.i18n.t('kits.removeUsed', { name }), { yes: this.i18n.t('kits.remove'), no: this.i18n.t('common.cancel'), danger: true });
      if (choice !== 'yes') return;
    }
    await this.run(async () => {
      await this.registry.remove(entry);
      this.message.set({ text: this.i18n.t('kits.removed', { name }), error: false });
    });
  }

  protected async addFolder(): Promise<void> {
    await this.run(async () => {
      const result = await this.registry.addFromFolder(this.i18n.t('kits.addFolderTitle'));
      if (!result) return;
      if ('problem' in result) this.message.set({ text: this.i18n.t('kits.addInvalid', { reason: this.i18n.t(`kitProblem.${result.problem}` as TranslationKey) }), error: true });
      else this.message.set({ text: this.i18n.t('kits.added', { name: this.registry.label(result.added.kit) }), error: false });
    });
  }

  protected async refresh(): Promise<void> {
    await this.run(async () => {
      await Promise.all([this.registry.refresh(), this.catalog.load()]);
    });
  }

  private async run(action: () => Promise<void>): Promise<void> {
    this.working.set(true);
    this.message.set(null);
    try {
      await action();
    } catch (err) {
      this.message.set({ text: String((err as { message?: string })?.message ?? err), error: true });
    } finally {
      this.working.set(false);
    }
  }
}
