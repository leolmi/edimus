import { Injectable } from '@angular/core';

/** Longest wait for the end of a gesture (less than the timeout of the calls of the MCP server). */
const MAX_WAIT = 60_000;

/**
 * Whether the user is holding a pointer button down in the window. A drag (clip, envelope, note, knob...) computes every
 * step from the montage it started on: an edit applied meanwhile by someone else would be lost at the next step, so it
 * waits for the end of the gesture (`ended`).
 */
@Injectable({ providedIn: 'root' })
export class GestureService {
  private readonly pointers = new Set<number>();
  private waiting: (() => void)[] = [];

  constructor() {
    // capture phase: heard also when a component stops the event
    window.addEventListener('pointerdown', (e) => this.pointers.add(e.pointerId), true);
    const release = (e: PointerEvent) => this.release(e.pointerId);
    window.addEventListener('pointerup', release, true);
    window.addEventListener('pointercancel', release, true);
    // a release that never got here (e.g. a dialog of the system opened by the press)
    window.addEventListener('pointermove', (e) => !e.buttons && this.pointers.has(e.pointerId) && release(e), true);
  }

  /** Resolves when no gesture is in progress, its last step applied; throws when it goes on too long. */
  async ended(): Promise<void> {
    const until = Date.now() + MAX_WAIT;
    while (this.pointers.size) {
      let timer: ReturnType<typeof setTimeout> | undefined;
      await new Promise<void>((resolve) => {
        this.waiting.push(resolve);
        timer = setTimeout(resolve, Math.max(0, until - Date.now()));
      });
      clearTimeout(timer);
      if (this.pointers.size && Date.now() >= until) throw new Error('The user is dragging something in the window: nothing changed, retry in a moment');
    }
  }

  private release(pointerId: number): void {
    if (!this.pointers.delete(pointerId) || this.pointers.size) return;
    const waiting = this.waiting;
    this.waiting = [];
    // after the handlers of this same event, which commit the gesture
    setTimeout(() => waiting.forEach((resolve) => resolve()));
  }
}
