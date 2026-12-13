import { Injectable, inject, isDevMode } from '@angular/core';
import { MatDialog } from '@angular/material/dialog';
import { firstValueFrom } from 'rxjs';
import { AiOfferDialogComponent } from '../../features/help/ai-offer-dialog.component';
import { AiHostPort } from '../platform/ai-host.port';
import { PlatformInfo } from '../platform/platform-info';
import { SettingsPort } from '../platform/settings.port';

/** Own key, not a field of the settings: another window saving its settings would reset it. */
const STORAGE_KEY = 'aiOffered';

/**
 * Offers once, at the first start, to register the MCP server in the AI clients found on the PC.
 * Nothing is registered without the user: it changes the configuration of other programs.
 */
@Injectable({ providedIn: 'root' })
export class AiOfferService {
  private readonly platform = inject(PlatformInfo);
  private readonly host = inject(AiHostPort);
  private readonly store = inject(SettingsPort);
  private readonly dialogs = inject(MatDialog);

  /** Resolves when the offer is closed, or at once when there is nothing to offer. */
  async startup(): Promise<void> {
    // from the sources the clients usually start the server of the installed app: leave them alone
    if (!this.platform.canSetupAi || isDevMode()) return;
    try {
      if (await this.store.read(STORAGE_KEY)) return;
      const server = await this.host.serverCommand();
      if (!server) return;
      // before asking: closing the app or opening a second window does not ask again
      await this.store.write(STORAGE_KEY, 'true');
      const found = (await this.host.detect(server)).filter((client) => client.detected);
      // one already configured: the user knows about it
      if (!found.length || found.some((client) => client.configured)) return;
      await firstValueFrom(this.dialogs.open(AiOfferDialogComponent, { autoFocus: 'dialog', maxWidth: '95vw' }).afterClosed());
    } catch (err) {
      // the setup stays available in the help
      console.warn('AI setup offer failed', err);
    }
  }
}
