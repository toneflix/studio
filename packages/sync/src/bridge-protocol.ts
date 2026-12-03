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

/** A track as REAPER and the studio share it. Volume is linear gain; pan runs from -1 (left) to 1. */
export interface ReaperTrack {
  id: string;
  name: string;
  color?: string;
  mute: boolean;
  solo: boolean;
  volume: number;
  pan: number;
  automation?: { volume?: { time: number; value: number }[]; pan?: { time: number; value: number }[] };
}

/** An audio item: a clip, placed on a track, playing a file on this computer. */
export interface ReaperItem {
  id: string;
  track: string;
  /** The audio file's path on this computer */
  file?: string;
  start: number;
  length: number;
  offset: number;
  gain: number;
  fadeIn: number;
  fadeOut: number;
  name?: string;
}

/** The part of a project that live sync keeps in step. */
export interface ReaperState {
  bpm: number;
  meter?: [number, number];
  tracks: ReaperTrack[];
  items: ReaperItem[];
}

/** Play state and position, sent when either changes. */
export interface ReaperTransport {
  playing: boolean;
  time: number;
}

/** Messages from the studio to the bridge, sent as JSON text. */
export type ToBridge =
  | { type: 'hello'; client: string; version?: string }
  | { type: 'link:enable'; enabled: boolean; bpm?: number; quantum?: number }
  | { type: 'link:set'; bpm?: number; playing?: boolean; quantum?: number }
  | { type: 'reaper:enable'; enabled: boolean }
  | { type: 'reaper:state'; state: ReaperState }
  | ({ type: 'reaper:transport' } & ReaperTransport)
  /** Ask for an audio file REAPER uses, which comes back as binary data */
  | { type: 'reaper:file'; file: string };

/** Messages from the bridge to the studio, sent as JSON text. */
export type FromBridge =
  | { type: 'hello'; bridge: string; version: string; services: Record<BridgeService, { available: boolean; reason?: string }> }
  | ({ type: 'link:state' } & LinkState)
  | { type: 'link:off'; reason?: string }
  /** Whether the sync script is running in REAPER, its project's name, and whether it just started */
  | { type: 'reaper:status'; connected: boolean; project?: string; started?: boolean }
  | { type: 'reaper:state'; state: ReaperState }
  | ({ type: 'reaper:transport' } & ReaperTransport)
  /** Audio sent as binary data was saved for REAPER at this path */
  | { type: 'reaper:saved'; source: string; file: string }
  | { type: 'error'; message: string };
