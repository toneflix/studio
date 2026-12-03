import { createHash } from 'node:crypto';
import { copyFileSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { FromBridge, ReaperState, ToBridge } from '@toneflix/studio-sync';
import type { BridgeModule, BridgePeer } from './bridge.ts';

/** REAPER's resource folder on this computer, where its scripts and settings live. */
export const reaperResourcePath = (platform = process.platform, env = process.env, home = homedir()) => {
  if (platform === 'darwin') return join(home, 'Library', 'Application Support', 'REAPER');
  if (platform === 'win32') return join(env.APPDATA ?? join(home, 'AppData', 'Roaming'), 'REAPER');

  return join(env.XDG_CONFIG_HOME ?? join(home, '.config'), 'REAPER');
};

/** The sync script that runs inside REAPER, as shipped with this package. */
export const REAPER_SCRIPT = join(dirname(fileURLToPath(import.meta.url)), '..', 'reaper', 'toneflix-sync.lua');

/** Copies the sync script into REAPER's Scripts folder and returns where it went. */
export const installReaperScript = (resources = reaperResourcePath(), script = REAPER_SCRIPT) => {
  const folder = join(resources, 'Scripts', 'Toneflix Studio');
  const target = join(folder, 'toneflix-sync.lua');

  mkdirSync(folder, { recursive: true });
  copyFileSync(script, target);

  return target;
};

export interface ReaperModuleOptions {
  /** The folder shared with the sync script; `toneflix-sync` in REAPER's resource folder by default */
  dir?: string;
  /** Milliseconds between looks at the script's messages, 25 by default */
  interval?: number;
  log?: (line: string) => void;
}

/** Seconds since the script last said it is alive, after which it counts as gone */
const ALIVE_FOR = 3;

/** A file name for audio from the studio: readable, and unique to its source. */
const mediaName = (source: string, extension: string) => {
  const readable = source.replace(/^.*[/:]/, '').replace(/\.[^.]*$/, '').replace(/[^\w-]+/g, '-').slice(0, 40) || 'audio';
  const hash = createHash('sha1').update(source).digest('hex').slice(0, 10);

  return `${readable}-${hash}.${extension.replace(/\W/g, '') || 'wav'}`;
};

/**
 * Passes live sync messages between studio pages and the sync script running in REAPER,
 * through files in a folder they share, and moves audio between them: the studio's
 * audio is saved where REAPER can open it, and REAPER's files are read back for pages.
 */
export class ReaperModule implements BridgeModule {
  readonly service = 'reaper' as const;
  readonly availability = { available: true };
  readonly dir: string;
  private readonly peers = new Set<BridgePeer>();
  private readonly timer: ReturnType<typeof setInterval>;
  private readonly log: (line: string) => void;
  private connected = false;
  private project: string | undefined;
  private state: ReaperState | null = null;
  /** Audio files REAPER's project uses: the only files pages may read */
  private files = new Set<string>();
  private sequence = 0;
  private lastAliveCheck = 0;

  constructor(options: ReaperModuleOptions = {}) {
    this.dir = options.dir ?? join(reaperResourcePath(), 'toneflix-sync');
    this.log = options.log ?? (() => undefined);
    for (const folder of ['in', 'out', 'media']) mkdirSync(join(this.dir, folder), { recursive: true });
    this.timer = setInterval(() => this.poll(), options.interval ?? 25);
  }

  /** Whether the script runs in REAPER, its project, and how many pages sync with it. */
  get status() {
    return { connected: this.connected, project: this.project, pages: this.peers.size };
  }

  receive(peer: BridgePeer, message: ToBridge) {
    switch (message.type) {
      case 'reaper:enable':
        if (!message.enabled) return this.leave(peer), true;

        if (!this.peers.size) this.toScript({ type: 'reaper:hello' });
        this.peers.add(peer);
        peer.send(this.statusMessage());
        if (this.connected && this.state) peer.send({ type: 'reaper:state', state: this.state });

        return true;
      case 'reaper:state':
      case 'reaper:transport':
        if (this.peers.has(peer)) {
          this.toScript(message);
          // Other pages follow too
          for (const other of this.peers) if (other !== peer) other.send(message);
        }

        return true;
      case 'reaper:file':
        if (this.peers.has(peer)) this.sendFile(peer, message.file);

        return true;
    }

    return false;
  }

  receiveBinary(peer: BridgePeer, header: Record<string, unknown>, data: Uint8Array) {
    if (!this.peers.has(peer) || header.kind !== 'audio' || typeof header.source !== 'string') return;

    const file = join(this.dir, 'media', mediaName(header.source, String(header.extension ?? 'wav')));

    writeFileSync(file, data);
    peer.send({ type: 'reaper:saved', source: header.source, file });
  }

  leave(peer: BridgePeer) {
    this.peers.delete(peer);
  }

  close() {
    clearInterval(this.timer);
    this.peers.clear();
  }

  /** Look for the script's messages, and whether it still runs. */
  poll() {
    const now = Date.now();
    const messages = this.fromScript();

    // A script that just started says so first, so pages start over before its project arrives
    if (!messages.some((message) => message.type === 'reaper:hello') && now - this.lastAliveCheck > 500) {
      this.lastAliveCheck = now;
      this.checkAlive(now);
    }

    for (const message of messages) {
      if (message.type === 'reaper:hello') {
        this.log('REAPER sync script started');
        this.checkAlive(now, true);
        continue;
      }

      if (message.type === 'reaper:state') {
        this.state = message.state;
        this.files = new Set(message.state.items.map((item) => item.file).filter((file): file is string => !!file));
      }

      if (message.type === 'reaper:state' || message.type === 'reaper:transport') for (const peer of this.peers) peer.send(message);
    }
  }

  private statusMessage(started = false): FromBridge {
    return { type: 'reaper:status', connected: this.connected, project: this.project, ...(started && { started }) };
  }

  private checkAlive(now: number, started = false) {
    let alive = false;

    try {
      const path = join(this.dir, 'alive.json');

      alive = started || (now - statSync(path).mtimeMs) / 1000 < ALIVE_FOR;
      if (alive) this.project = (JSON.parse(readFileSync(path, 'utf8')) as { project?: string }).project || undefined;
    } catch {
      // No alive file: the script isn't running
    }

    if (alive === this.connected && !started) return;

    if (alive !== this.connected) this.log(alive ? `REAPER connected${this.project ? `: ${this.project}` : ''}` : 'REAPER disconnected');

    this.connected = alive;
    if (!alive) this.state = null;
    for (const peer of this.peers) peer.send(this.statusMessage(started));
  }

  /** Messages the script left, oldest first; each is read once. */
  private fromScript(): (FromBridge | { type: 'reaper:hello' })[] {
    const folder = join(this.dir, 'out');
    let names: string[];

    try {
      names = readdirSync(folder)
        .filter((name) => name.endsWith('.json'))
        .sort();
    } catch {
      return [];
    }

    return names.flatMap((name) => {
      const path = join(folder, name);

      try {
        const message = JSON.parse(readFileSync(path, 'utf8'));

        rmSync(path, { force: true });

        return [message];
      } catch {
        rmSync(path, { force: true });

        return [];
      }
    });
  }

  /** Leave a message for the script, written whole before it can be seen. */
  private toScript(message: ToBridge | { type: 'reaper:hello' }) {
    const name = `${String(Date.now()).padStart(13, '0')}-${String(++this.sequence).padStart(6, '0')}.json`;
    const path = join(this.dir, 'in', name);

    writeFileSync(`${path}.tmp`, JSON.stringify(message));
    renameSync(`${path}.tmp`, path);
  }

  private sendFile(peer: BridgePeer, file: string) {
    if (!this.files.has(file)) return peer.send({ type: 'error', message: `REAPER's project does not use ${file}` });

    try {
      peer.sendBinary({ service: 'reaper', kind: 'file', file }, readFileSync(file));
    } catch {
      peer.send({ type: 'error', message: `Could not read ${file}` });
    }
  }
}
