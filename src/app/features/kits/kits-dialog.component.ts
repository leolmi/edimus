import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatButtonToggleModule } from '@angular/material/button-toggle';
import { MAT_DIALOG_DATA, MatDialog, MatDialogModule } from '@angular/material/dialog';
import { MatIconModule } from '@angular/material/icon';
import { MatProgressBarModule } from '@angular/material/progress-bar';
import { MatSelectModule } from '@angular/material/select';
import { MatTooltipModule } from '@angular/material/tooltip';
import { AskService } from '../../core/ask.service';
import { I18nService } from '../../core/i18n/i18n.service';
import type { TranslationKey } from '../../core/i18n/it';
import { TranslatePipe } from '../../core/i18n/translate.pipe';
import { DEFAULT_KITS } from '../../core/instruments/kit';
import { CatalogKit, DownloadResult, KitCatalogService } from '../../core/instruments/kit-catalog.service';
import { AvailableKit, KitRegistryService } from '../../core/instruments/kit-registry.service';
import type { InstrumentType } from '../../core/montage/montage.model';
import { MontageService } from '../../core/montage/montage.service';
import type { KitEntry } from '../../core/platform/kit-store.port';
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
  dialogs.open(KitsDialogComponent, { id: KITS_DIALOG, data, autoFocus: 'dialog' });
}

/**
 * Instruments window: one category (kind of instrument) at a time, with a search on name, id and description and a
 * filter (all, installed, to download); in it the kits installed (with Remove for the user ones), in the catalog of
 * the repository (Download, Update; read when the window opens, never by itself) and those that cannot be used, with
 * the reason; Add from folder, Open the kits folder and Refresh.
 */
@Component({
  selector: 'app-kits-dialog',
  imports: [MatButtonModule, MatButtonToggleModule, MatDialogModule, MatIconModule, MatProgressBarModule, MatSelectModule, MatTooltipModule, FieldComponent, TranslatePipe],
  template: `
    <h2 mat-dialog-title>{{ 'kits.title' | t }}</h2>
    <mat-dialog-content class="content">
      <p class="hint">{{ 'kits.intro' | t }}</p>
      <mat-button-toggle-group class="types" hideSingleSelectionIndicator [value]="type()" (change)="type.set($event.value)" [attr.aria-label]="'kits.category' | t">
        @for (group of groups(); track group.type) {
          <mat-button-toggle [value]="group.type">{{ group.title | t }} ({{ group.count }})</mat-button-toggle>
        }
        @if (invalid().length) {
          <mat-button-toggle value="invalid">{{ 'kits.invalid' | t }} ({{ invalid().length }})</mat-button-toggle>
        }
      </mat-button-toggle-group>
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
          @let group = shown();
          @for (kit of group.installed; track kit.id) {
            <div class="row">
              <mat-icon class="state">check_circle</mat-icon>
              <div class="text">
                <span class="name" [matTooltip]="registry.summary(kit.kit)" matTooltipPosition="above">{{ registry.label(kit.kit) }}</span>
                <span class="meta">{{ meta(kit) }}</span>
              </div>
              @if (kit.origin === 'user') {
                <button mat-button [disabled]="busy()" (click)="remove(kit)">{{ 'kits.remove' | t }}</button>
              }
            </div>
          }
          @for (kit of group.catalog; track kit.id) {
            @let status = catalog.status(kit);
            <div class="row">
              <mat-icon class="state other">{{ status === 'newer' ? 'block' : 'cloud_download' }}</mat-icon>
              <div class="text">
                <span class="name" [matTooltip]="kit.summary?.[language()] ?? ''" matTooltipPosition="above">{{ kit.label?.[language()] || kit.id }}</span>
                <span class="meta">
                  @if (status === 'newer') {
                    {{ 'kits.newer' | t }}
                  } @else {
                    {{ 'kits.catalogMeta' | t: { version: kit.version, mb: mb(catalog.size(kit)), license: kit.license ?? '—' } }}
                  }
                </span>
              </div>
              @if (status !== 'newer') {
                <button mat-stroked-button [disabled]="busy()" (click)="install([kit])">
                  {{ (status === 'update' ? 'kits.update' : 'kits.download') | t }}
                </button>
              }
            </div>
          }
          @if (!group.installed.length && !group.catalog.length) {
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
      width: min(620px, 88vw);
    }
    .content {
      display: flex;
      flex-direction: column;
      gap: 8px;
    }
    .types {
      flex: none;
      flex-wrap: wrap;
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
      height: min(340px, 45vh);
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
    .row {
      display: flex;
      align-items: center;
      gap: 10px;
      min-height: 44px;
    }
    .state {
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
      font: var(--mat-sys-body-medium);
    }
    .meta {
      font: var(--mat-sys-body-small);
      color: var(--mat-sys-on-surface-variant);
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
  protected readonly shown = computed(() => {
    const group = this.groups().find((g) => g.type === this.type()) ?? this.groups()[0];
    const words = this.words();
    const show = this.show();
    return {
      installed: show === 'catalog' ? [] : group.installed.filter((k) => this.matches(words, k.id, this.registry.label(k.kit), this.registry.summary(k.kit))),
      catalog: show === 'installed' ? [] : group.catalog.filter((k) => this.matches(words, k.id, k.label?.it, k.label?.en, k.summary?.it, k.summary?.en)),
    };
  });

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

  /** Shows the category of this kind of instrument, with no search. */
  showType(type: InstrumentType): void {
    this.type.set(type);
    this.query.set('');
    this.show.set('all');
  }

  constructor() {
    const data = inject<KitsDialogData | null>(MAT_DIALOG_DATA, { optional: true });
    if (data?.instrument) this.type.set(data.instrument);
    if (data?.download?.length) this.download(data.download);
    else void this.catalog.load();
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
