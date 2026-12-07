import type { IncomingMessage } from 'node:http';
import { BRIDGE_PORT, type BridgeService, type FromBridge, type ToBridge } from '@toneflix/studio-sync';
import { WebSocketServer, type RawData, type WebSocket } from 'ws';

/** One studio page connected to the bridge. */
export interface BridgePeer {
  readonly id: number;
  send(message: FromBridge): void;
  sendBinary(header: Record<string, unknown>, data: Uint8Array): void;
}

/** Something the bridge links studio pages to, such as Ableton Link or REAPER. */
export interface BridgeModule {
  readonly service: BridgeService;
  /** Whether it can work on this computer, and why not */
  readonly availability: { available: boolean; reason?: string };
  /** A message from a page; returns true when it was this module's */
  receive(peer: BridgePeer, message: ToBridge): boolean | void;
  /** Binary data from a page */
  receiveBinary?(peer: BridgePeer, header: Record<string, unknown>, data: Uint8Array): void;
  /** A page went away */
  leave(peer: BridgePeer): void;
  close(): void | Promise<void>;
}

export interface BridgeOptions {
  port?: number;
  /** Interface to listen on; only this computer (127.0.0.1) by default */
  host?: string;
  /** Page origins allowed to connect, besides localhost and the Toneflix Studio docs */
  origins?: readonly string[];
  /**
   * Asked once when a page from any other origin tries to connect, for example to show
   * the person a prompt; true lets it in. The answer holds until the bridge stops.
   */
  ask?: (origin: string) => boolean | Promise<boolean>;
  /** Let any web page connect; only for testing */
  anyOrigin?: boolean;
  modules: BridgeModule[];
  version?: string;
  /** Told about connections and problems */
  log?: (line: string) => void;
}

/** Origins that may always connect: pages served from this computer and the docs playground. */
const ALWAYS = [/^https?:\/\/(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/, /^https:\/\/toneflix\.github\.io$/];

/** Whether a page origin may use the bridge. */
export const originAllowed = (origin: string | undefined, extra: readonly string[] = []) => {
  if (!origin) return false;

  const normal = origin.replace(/\/+$/, '').toLowerCase();

  return ALWAYS.some((pattern) => pattern.test(normal)) || extra.some((allowed) => allowed.replace(/\/+$/, '').toLowerCase() === normal);
};

/** Whether a page origin is a web address a person could be asked about. */
const askable = (origin: string | undefined): origin is string => !!origin && /^https?:\/\/[^/\s]+$/i.test(origin);

/** Reads a packed binary message: `[header length: u32 LE][header JSON][data]`. */
const unpack = (data: Buffer) => {
  if (data.length < 4) return null;

  const length = data.readUInt32LE(0);
  if (4 + length > data.length) return null;

  try {
    return { header: JSON.parse(data.subarray(4, 4 + length).toString('utf8')) as Record<string, unknown>, data: new Uint8Array(data.subarray(4 + length)) };
  } catch {
    return null;
  }
};

const pack = (header: Record<string, unknown>, data: Uint8Array) => {
  const head = Buffer.from(JSON.stringify(header), 'utf8');
  const length = Buffer.alloc(4);

  length.writeUInt32LE(head.length, 0);

  return Buffer.concat([length, head, data]);
};

/**
 * A WebSocket server on this computer that studio pages connect to. Each module links
 * them to something a browser can't reach on its own, such as Ableton Link or REAPER.
 * Only pages from allowed origins may connect.
 */
export class Bridge {
  readonly port: number;
  private readonly server: WebSocketServer;
  private readonly modules: BridgeModule[];
  private readonly log: (line: string) => void;
  private readonly version: string;
  private nextId = 1;

  private constructor(server: WebSocketServer, port: number, options: BridgeOptions) {
    this.server = server;
    this.port = port;
    this.modules = options.modules;
    this.version = options.version ?? '0.0.0';
    this.log = options.log ?? (() => undefined);
    server.on('connection', (socket, request) => this.connect(socket, request));
  }

  /** Start listening; resolves once the port is open. */
  static start(options: BridgeOptions) {
    const port = options.port ?? BRIDGE_PORT;
    const origins = options.origins ?? [];
    const answers = new Map<string, Promise<boolean>>();
    const ask = (origin: string) => {
      const normal = origin.replace(/\/+$/, '').toLowerCase();
      let answer = answers.get(normal);

      if (!answer) {
        answer = Promise.resolve()
          .then(() => options.ask!(normal))
          .catch(() => false);
        answers.set(normal, answer);
      }

      return answer;
    };

    return new Promise<Bridge>((resolve, reject) => {
      const server = new WebSocketServer({
        port,
        host: options.host ?? '127.0.0.1',
        maxPayload: 512 * 1024 * 1024,
        verifyClient: ({ origin }: { origin: string }, done: (allowed: boolean) => void) => {
          if (options.anyOrigin || originAllowed(origin, origins)) return done(true);
          if (!options.ask || !askable(origin)) return done(false);

          void ask(origin).then(done);
        },
      });

      server.once('listening', () => {
        const address = server.address();

        resolve(new Bridge(server, typeof address === 'object' && address ? address.port : port, options));
      });
      server.once('error', reject);
    });
  }

  /** How many studio pages are connected. */
  get clients() {
    return this.server.clients.size;
  }

  async close() {
    for (const module of this.modules) await module.close();
    for (const socket of this.server.clients) socket.terminate();

    await new Promise<void>((resolve) => this.server.close(() => resolve()));
  }

  private connect(socket: WebSocket, request: IncomingMessage) {
    const peer: BridgePeer = {
      id: this.nextId++,
      send: (message) => socket.readyState === socket.OPEN && socket.send(JSON.stringify(message)),
      sendBinary: (header, data) => socket.readyState === socket.OPEN && socket.send(pack(header, data)),
    };

    this.log(`Studio connected from ${request.headers.origin ?? 'an unknown page'}`);
    socket.on('message', (data: RawData, binary: boolean) => this.receive(peer, data, binary));
    socket.on('close', () => {
      for (const module of this.modules) module.leave(peer);
      this.log('Studio disconnected');
    });
  }

  private receive(peer: BridgePeer, raw: RawData, binary: boolean) {
    const data = Array.isArray(raw) ? Buffer.concat(raw) : Buffer.from(raw as ArrayBuffer);

    if (binary) {
      const unpacked = unpack(data);
      const service = unpacked?.header.service;

      if (unpacked) for (const module of this.modules) if (module.service === service) module.receiveBinary?.(peer, unpacked.header, unpacked.data);
      return;
    }

    let message: ToBridge;

    try {
      message = JSON.parse(data.toString('utf8'));
    } catch {
      return peer.send({ type: 'error', message: 'Messages must be JSON' });
    }

    if (message.type === 'hello') return peer.send(this.hello());

    for (const module of this.modules) {
      try {
        if (module.receive(peer, message)) return;
      } catch (error) {
        this.log(`${module.service}: ${error instanceof Error ? error.message : String(error)}`);
        peer.send({ type: 'error', message: `${module.service} could not handle ${message.type}` });

        return;
      }
    }
  }

  private hello(): FromBridge {
    const missing = { available: false, reason: 'Not part of this bridge' };
    const services: Record<BridgeService, { available: boolean; reason?: string }> = { link: missing, reaper: missing };

    for (const module of this.modules) services[module.service] = module.availability;

    return { type: 'hello', bridge: 'Toneflix Studio bridge', version: this.version, services };
  }
}
