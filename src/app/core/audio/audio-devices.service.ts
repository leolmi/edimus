import { Injectable, signal } from '@angular/core';

/** An audio device of the system (output of the playback or input of the recording). */
export interface AudioDevice {
  /** Device id for the sinkId of an AudioContext or getUserMedia (stable for the origin of the app). */
  id: string;
  label: string;
}

/** Pseudo-devices of Chromium, offered as "system default" instead. */
const ALIASES = ['default', 'communications'];

/** Audio output and input devices available for the playback and the recording. */
@Injectable({ providedIn: 'root' })
export class AudioDevicesService {
  readonly outputs = signal<AudioDevice[]>([]);
  readonly inputs = signal<AudioDevice[]>([]);

  /** True once the device names have been unlocked (see refresh). */
  private unlocked = false;
  /**
   * Ids of the output devices there now; null while unknown (not read yet, or ids hidden by the web view without the
   * microphone permission). An audio context sent to a missing device can stay mute even once moved elsewhere.
   */
  private present: Set<string> | null = null;

  constructor() {
    void this.readPresent();
    navigator.mediaDevices?.addEventListener('devicechange', () => {
      void this.readPresent();
      if (this.unlocked) void this.refresh();
    });
  }

  /**
   * The output to open an audio context on: the chosen device when it is among those there, else '' (system default).
   * Also '' while the ids are hidden: a context given a device the web view cannot check stays suspended, with no error.
   */
  usableOutput(id: string | undefined): string {
    return id && this.present?.has(id) ? id : '';
  }

  /** True when it is known which output devices are there (see usableOutput). */
  knowsOutputs(): boolean {
    return this.present !== null;
  }

  /** Reads again which output devices are there (see usableOutput). */
  async readPresent(): Promise<void> {
    const outputs = (await this.list().catch(() => [])).filter((d) => d.kind === 'audiooutput');
    this.present = outputs.some((d) => d.deviceId) ? new Set(outputs.map((d) => d.deviceId)) : null;
  }

  /**
   * Reads the devices (when the Settings open). The web view gives their names only to a page allowed to use a
   * microphone: the first time a microphone stream is opened and closed at once, nothing is recorded.
   */
  async refresh(): Promise<void> {
    let devices = await this.list();
    if (!this.unlocked && devices.some((d) => !d.label)) {
      try {
        const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
        stream.getTracks().forEach((track) => track.stop());
        devices = await this.list();
      } catch {
        // no microphone permission: the devices keep a generic name
      }
    }
    this.unlocked = true;
    this.present = devices.some((d) => d.kind === 'audiooutput' && d.deviceId)
      ? new Set(devices.filter((d) => d.kind === 'audiooutput').map((d) => d.deviceId))
      : null;
    const of = (kind: MediaDeviceKind) =>
      devices
        .filter((d) => d.kind === kind && !ALIASES.includes(d.deviceId))
        .map((d, i) => ({ id: d.deviceId, label: d.label || `#${i + 1}` }));
    this.outputs.set(of('audiooutput'));
    this.inputs.set(of('audioinput'));
  }

  private async list(): Promise<MediaDeviceInfo[]> {
    return (await navigator.mediaDevices?.enumerateDevices()) ?? [];
  }
}
