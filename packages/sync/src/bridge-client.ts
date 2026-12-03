import { Emitter } from '@toneflix/studio-core';
import { BRIDGE_URL, type BridgeService, type FromBridge, type ToBridge } from './bridge-protocol.ts';

export type BridgeStatus = 'off' | 'connecting' | 'open';

export interface BridgeClientOptions {
  /** The bridge's address, `ws://127.0.0.1:47160` by default */
  url?: string;
  /** Names the app to the bridge */
  client?: string;
  /** Makes the socket; the browser's `WebSocket` by default */
  socket?: (url: string) => WebSocket;
}

export interface BridgeClientEvents extends Record<string, unknown> {
  status: { status: BridgeStatus };
  message: FromBridge;
  /** Binary data, such as an audio file */
  binary: { header: Record<string, unknown>; data: Uint8Array };
}

/** Milliseconds between tries while the bridge can't be reached, doubling up to the last */
const RETRY = [500, 1000, 2000, 4000];

/**
 * A connection to the Toneflix Studio bridge, the small app on the musician's computer
 * that links the browser to Ableton Link and REAPER. It keeps trying until closed.
 */
export class BridgeClient extends Emitter<BridgeClientEvents> {
  readonly url: string;
  private readonly client: string;
  private readonly makeSocket: (url: string) => WebSocket;
  private socket: WebSocket | null = null;
  private state: BridgeStatus = 'off';
  private tries = 0;
  private timer: ReturnType<typeof setTimeout> | undefined;
  private offered: FromBridge & { type: 'hello' } | null = null;

  constructor(options: BridgeClientOptions = {}) {
    super();
    this.url = options.url ?? BRIDGE_URL;
    this.client = options.client ?? 'Toneflix Studio';
    this.makeSocket = options.socket ?? ((url) => new WebSocket(url));
  }

  get status() {
    return this.state;
  }

  /** Whether the bridge offers a service, once connected. */
  offers(service: BridgeService) {
    return !!this.offered?.services[service]?.available;
  }

  /** Why the bridge can't offer a service, when it says. */
  unavailable(service: BridgeService) {
    return this.offered?.services[service]?.reason;
  }

  /** Connect, and keep reconnecting while the bridge is away. */
  open() {
    if (this.state !== 'off') return;

    this.connect();
  }

  close() {
    clearTimeout(this.timer);
    this.socket?.close();
    this.socket = null;
    this.offered = null;
    this.setStatus('off');
  }

  send(message: ToBridge) {
    if (this.socket?.readyState === 1) this.socket.send(JSON.stringify(message));
  }

  /** Send binary data with a small JSON header, as `[header length: u32][header][data]`. */
  sendBinary(header: Record<string, unknown>, data: Uint8Array) {
    if (this.socket?.readyState === 1) this.socket.send(packBinary(header, data));
  }

  private connect() {
    this.setStatus('connecting');

    const socket = this.makeSocket(this.url);

    socket.binaryType = 'arraybuffer';
    this.socket = socket;
    socket.onopen = () => {
      this.tries = 0;
      this.send({ type: 'hello', client: this.client });
    };
    socket.onmessage = (event) => {
      if (typeof event.data !== 'string') {
        const unpacked = unpackBinary(new Uint8Array(event.data as ArrayBuffer));

        if (unpacked) this.emit('binary', unpacked);
        return;
      }

      let message: FromBridge;

      try {
        message = JSON.parse(event.data);
      } catch {
        return;
      }

      if (message.type === 'hello') {
        this.offered = message;
        this.setStatus('open');
      }

      this.emit('message', message);
    };
    socket.onclose = () => {
      if (this.socket !== socket) return;

      this.socket = null;
      this.offered = null;
      this.setStatus('connecting');
      this.timer = setTimeout(() => this.connect(), RETRY[Math.min(this.tries++, RETRY.length - 1)]);
    };
  }

  private setStatus(status: BridgeStatus) {
    if (status === this.state) return;

    this.state = status;
    this.emit('status', { status });
  }
}

/** Binary data with a JSON header in front: `[header length: u32 LE][header JSON][data]`. */
export const packBinary = (header: Record<string, unknown>, data: Uint8Array) => {
  const head = new TextEncoder().encode(JSON.stringify(header));
  const packed = new Uint8Array(4 + head.length + data.length);

  new DataView(packed.buffer).setUint32(0, head.length, true);
  packed.set(head, 4);
  packed.set(data, 4 + head.length);

  return packed;
};

/** The header and data of packed binary, or null when it is not packed that way. */
export const unpackBinary = (packed: Uint8Array) => {
  if (packed.length < 4) return null;

  const length = new DataView(packed.buffer, packed.byteOffset, packed.byteLength).getUint32(0, true);
  if (4 + length > packed.length) return null;

  try {
    const header = JSON.parse(new TextDecoder().decode(packed.subarray(4, 4 + length))) as Record<string, unknown>;

    return { header, data: packed.subarray(4 + length) };
  } catch {
    return null;
  }
};
