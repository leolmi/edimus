import { Injectable } from '@angular/core';
import { app, events, os, window as appWindow } from '@neutralinojs/lib';
import { ShellPort } from '../../app/core/platform/shell.port';
import { revealFile } from './reveal';

/** Command line option carrying a file to open at startup. */
const OPEN_ARG = '--edimus-open=';

@Injectable()
export class NeutralinoShell extends ShellPort {
  /** Files passed on the command line (`--edimus-open=` options or plain paths, e.g. "Open with"). */
  startupFiles(): string[] {
    return window.NL_ARGS.slice(1).flatMap((arg) => {
      if (arg.startsWith(OPEN_ARG)) return [arg.slice(OPEN_ARG.length)];
      return arg.startsWith('-') ? [] : [arg];
    });
  }

  async setTitle(title: string): Promise<void> {
    await appWindow.setTitle(title);
  }

  onCloseRequest(handler: () => void): void {
    void events.on('windowClose', handler);
  }

  async exit(): Promise<void> {
    await app.exit();
  }

  async openUrl(url: string): Promise<void> {
    await os.open(url);
  }

  revealFile(path: string): Promise<void> {
    return revealFile(path);
  }
}
