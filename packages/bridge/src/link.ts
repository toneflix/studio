import { createRequire } from 'node:module';
import type { ToBridge } from '@toneflix/studio-sync';
import type { BridgeModule, BridgePeer } from './bridge.ts';

/** The parts of the `abletonlink` package's Link object the bridge uses. */
export interface LinkSession {
  bpm: number;
  quantum: number;
  isPlaying: boolean;
  enable(): void;
  disable(): void;
  enablePlayStateSync(): void;
  startUpdate(interval: number, callback: (beat: number, phase: number, bpm: number, playing: boolean, peers: number) => void): void;
  stopUpdate(): void;
}

export type LinkFactory = (bpm: number, quantum: number) => LinkSession;

/** Milliseconds between the session updates sent to pages */
const UPDATE_EVERY = 20;

/**
 * Loads Ableton Link from the optional `abletonlink` package. It is not bundled, since
 * Link itself is GPL-2.0 licensed; install it next to the bridge to use Link.
 */
export const loadLink = (): { create: LinkFactory } | { error: string } => {
  try {
    const AbletonLink = createRequire(import.meta.url)('abletonlink') as new (bpm: number, quantum: number, enable: boolean) => LinkSession;

    return { create: (bpm, quantum) => new AbletonLink(bpm, quantum, false) };
  } catch (error) {
    return { error: `Install the abletonlink package to use Ableton Link (${error instanceof Error ? error.message.split('\n')[0] : 'not found'})` };
  }
};

/**
 * Joins an Ableton Link session while any page asks for it, and sends every page
 * that does the session's beat, tempo, play state and peers.
 */
export class LinkModule implements BridgeModule {
  readonly service = 'link' as const;
  readonly availability: { available: boolean; reason?: string };
  private readonly create?: LinkFactory;
  private readonly peers = new Set<BridgePeer>();
  private link: LinkSession | null = null;
  private readonly log: (line: string) => void;
  private lastPeers = -1;
  private last: { bpm: number; playing: boolean } | null = null;

  constructor(factory: { create: LinkFactory } | { error: string } = loadLink(), log: (line: string) => void = () => undefined) {
    this.log = log;

    if ('create' in factory) {
      this.create = factory.create;
      this.availability = { available: true };
    } else this.availability = { available: false, reason: factory.error };
  }

  /** Whether a session is joined, with its tempo, play state and other apps. */
  get status() {
    return { joined: !!this.link, peers: Math.max(0, this.lastPeers), bpm: this.last?.bpm ?? null, playing: this.last?.playing ?? false };
  }

  receive(peer: BridgePeer, message: ToBridge) {
    if (message.type === 'link:enable') {
      if (!message.enabled) return this.leave(peer), true;
      if (!this.create) return peer.send({ type: 'link:off', reason: this.availability.reason }), true;

      this.peers.add(peer);
      this.join(message.bpm, message.quantum);

      return true;
    }

    if (message.type === 'link:set') {
      const { link } = this;
      if (!link || !this.peers.has(peer)) return true;

      if (message.quantum && message.quantum > 0) link.quantum = message.quantum;
      if (message.bpm && message.bpm >= 20 && message.bpm <= 999) link.bpm = message.bpm;
      if (message.playing !== undefined) link.isPlaying = message.playing;

      return true;
    }

    return false;
  }

  leave(peer: BridgePeer) {
    if (!this.peers.delete(peer) || this.peers.size) return;

    this.link?.stopUpdate();
    this.link?.disable();
    this.link = null;
    this.lastPeers = -1;
    this.last = null;
    this.log('Left the Link session');
  }

  close() {
    for (const peer of [...this.peers]) this.leave(peer);
  }

  private join(bpm = 120, quantum = 4) {
    if (this.link) return;

    const link = this.create!(bpm, quantum);

    link.enablePlayStateSync();
    link.enable();
    link.startUpdate(UPDATE_EVERY, (beat, phase, tempo, playing, peers) => {
      if (peers !== this.lastPeers) {
        this.lastPeers = peers;
        this.log(`Link session: ${peers} other app${peers === 1 ? '' : 's'}`);
      }

      this.last = { bpm: tempo, playing };
      for (const peer of this.peers) peer.send({ type: 'link:state', beat, phase, bpm: tempo, quantum: link.quantum, playing, peers });
    });
    this.link = link;
    this.log('Joined the Link session');
  }
}
