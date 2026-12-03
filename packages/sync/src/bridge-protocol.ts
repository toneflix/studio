/** The port the Toneflix Studio bridge listens on unless told otherwise. */
export const BRIDGE_PORT = 47160;

/** The bridge's address on this computer. */
export const BRIDGE_URL = `ws://127.0.0.1:${BRIDGE_PORT}`;

/** What the bridge can link the studio to. */
export type BridgeService = 'link' | 'reaper';

/** Ableton Link's session as the bridge sees it, sent about 50 times a second while Link is on. */
export interface LinkState {
  /** Quarter notes on the session's beat timeline, now */
  beat: number;
  /** Where `beat` falls within the quantum, from 0 */
  phase: number;
  bpm: number;
  /** Beats in a bar, as phrases line up on */
  quantum: number;
  playing: boolean;
  /** Other Link apps in the session */
  peers: number;
}

/** Messages from the studio to the bridge, sent as JSON text. */
export type ToBridge =
  | { type: 'hello'; client: string; version?: string }
  | { type: 'link:enable'; enabled: boolean; bpm?: number; quantum?: number }
  | { type: 'link:set'; bpm?: number; playing?: boolean; quantum?: number };

/** Messages from the bridge to the studio, sent as JSON text. */
export type FromBridge =
  | { type: 'hello'; bridge: string; version: string; services: Record<BridgeService, { available: boolean; reason?: string }> }
  | ({ type: 'link:state' } & LinkState)
  | { type: 'link:off'; reason?: string }
  | { type: 'error'; message: string };
