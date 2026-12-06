import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { BRIDGE_PORT } from '@toneflix/studio-sync';

export interface BridgeSettings {
  /** Port the studio pages connect to */
  port: number;
  /** Page origins allowed to connect, besides localhost, the Toneflix Studio docs and Toneflix Music */
  origins: string[];
  /** Whether REAPER sync is on */
  reaper: boolean;
  /** REAPER's resource folder, for portable installs */
  reaperDir?: string;
  /** Whether the first run already set the app to start at login */
  setUp?: boolean;
}

const DEFAULTS: BridgeSettings = { port: BRIDGE_PORT, origins: [], reaper: true };

/** The app's settings, kept as JSON that people can also edit by hand. */
export class SettingsFile {
  readonly path: string;
  private current: BridgeSettings;

  constructor(path: string) {
    this.path = path;
    this.current = this.read();
    if (!existsSync(path)) this.save();
  }

  get value(): Readonly<BridgeSettings> {
    return this.current;
  }

  update(changes: Partial<BridgeSettings>) {
    this.current = { ...this.current, ...changes };
    this.save();
  }

  /** Reads the file again; returns true when anything changed. */
  reload() {
    const next = this.read();
    const changed = JSON.stringify(next) !== JSON.stringify(this.current);

    this.current = next;

    return changed;
  }

  private read(): BridgeSettings {
    try {
      const saved = JSON.parse(readFileSync(this.path, 'utf8')) as Partial<BridgeSettings>;

      return {
        ...DEFAULTS,
        ...saved,
        port: Number.isInteger(saved.port) && saved.port! > 0 && saved.port! < 65536 ? saved.port! : DEFAULTS.port,
        origins: Array.isArray(saved.origins) ? saved.origins.filter((origin) => typeof origin === 'string') : [],
      };
    } catch {
      return { ...DEFAULTS };
    }
  }

  private save() {
    writeFileSync(this.path, JSON.stringify(this.current, null, 2) + '\n');
  }
}
