import { Injectable, inject } from '@angular/core';
import { MatDialog } from '@angular/material/dialog';
import { firstValueFrom } from 'rxjs';
import { MontageService } from '../../core/montage/montage.service';
import { routeText } from '../../core/montage/route';
import { RouteService } from '../../core/route.service';
import { RouteDialogComponent, RouteDialogData } from './route-dialog.component';

/** Opens the dialog where the route of a sequence is written. */
@Injectable({ providedIn: 'root' })
export class RouteDialogService {
  private readonly dialogs = inject(MatDialog);
  private readonly routes = inject(RouteService);
  private readonly montages = inject(MontageService);

  async edit(trackId: string): Promise<void> {
    const track = this.routes.tracks().find((t) => t.id === trackId);
    if (!track || this.montages.locked()) return;
    const data: RouteDialogData = { trackId, name: track.name, text: routeText(this.routes.sections(), track.route ?? []) };
    const ref = this.dialogs.open<RouteDialogComponent, RouteDialogData, string[]>(RouteDialogComponent, { data, autoFocus: 'dialog' });
    const route = await firstValueFrom(ref.afterClosed());
    if (route) this.routes.setRoute(trackId, route);
  }
}
