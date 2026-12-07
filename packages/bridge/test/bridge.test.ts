import assert from 'node:assert/strict';
import { test } from 'node:test';
import { WebSocket } from 'ws';
import { Bridge, originAllowed } from '../src/bridge.ts';
import { LinkModule, type LinkSession } from '../src/link.ts';

/** A Link session that reports once per update, with a test-controlled beat. */
const fakeLink = () => {
  const made: (LinkSession & { updates: () => void })[] = [];
  const create = (bpm: number, quantum: number) => {
    let callback: ((...args: [number, number, number, boolean, number]) => void) | null = null;
    const link = {
      bpm,
      quantum,
      isPlaying: false,
      enabled: false,
      enable() {
        this.enabled = true;
      },
      disable() {
        this.enabled = false;
      },
      enablePlayStateSync() {},
      startUpdate(_: number, cb: typeof callback) {
        callback = cb;
      },
      stopUpdate() {
        callback = null;
      },
      updates() {
        callback?.(8, 0, this.bpm, this.isPlaying, 1);
      },
    };

    made.push(link);

    return link;
  };

  return { made, factory: { create } };
};

const connect = (port: number, origin: string) =>
  new Promise<{ socket: WebSocket; messages: Record<string, unknown>[]; next: () => Promise<Record<string, unknown>> }>((resolve, reject) => {
    const socket = new WebSocket(`ws://127.0.0.1:${port}`, { origin });
    const messages: Record<string, unknown>[] = [];
    const waiting: ((m: Record<string, unknown>) => void)[] = [];

    socket.on('message', (data) => {
      const message = JSON.parse(String(data));
      const waiter = waiting.shift();

      if (waiter) waiter(message);
      else messages.push(message);
    });
    socket.on('open', () => resolve({ socket, messages, next: () => (messages.length ? Promise.resolve(messages.shift()!) : new Promise((r) => waiting.push(r))) }));
    socket.on('error', reject);
  });

test('only pages from this computer, the docs and listed origins may connect', () => {
  assert.equal(originAllowed('http://localhost:5173'), true);
  assert.equal(originAllowed('https://127.0.0.1'), true);
  assert.equal(originAllowed('https://toneflix.github.io'), true);
  assert.equal(originAllowed('https://evil.example'), false);
  assert.equal(originAllowed('https://studio.example.com/', ['https://studio.example.com']), true);
  assert.equal(originAllowed(undefined), false);
});

test('a page joins Link, gets the session and changes its tempo and play state', async () => {
  const { made, factory } = fakeLink();
  const bridge = await Bridge.start({ port: 0, modules: [new LinkModule(factory)] });
  const page = await connect(bridge.port, 'http://localhost:5173');

  page.socket.send(JSON.stringify({ type: 'hello', client: 'test' }));
  const hello = await page.next();

  assert.equal(hello.type, 'hello');
  assert.deepEqual((hello.services as Record<string, unknown>).link, { available: true });

  page.socket.send(JSON.stringify({ type: 'link:enable', enabled: true, bpm: 98, quantum: 3 }));
  page.socket.send(JSON.stringify({ type: 'link:set', bpm: 101, playing: true }));
  await new Promise((r) => setTimeout(r, 50));
  made[0]!.updates();

  assert.deepEqual(await page.next(), { type: 'link:state', beat: 8, phase: 0, bpm: 101, quantum: 3, playing: true, peers: 1 });

  page.socket.close();
  await new Promise((r) => setTimeout(r, 50));
  assert.equal((made[0] as unknown as { enabled: boolean }).enabled, false);
  await bridge.close();
});

test('pages from other origins are turned away', async () => {
  const bridge = await Bridge.start({ port: 0, modules: [] });

  await assert.rejects(connect(bridge.port, 'https://evil.example'));
  await bridge.close();
});

test('pages from other origins are let in once the person allows them, and asked about once', async () => {
  const asked: string[] = [];
  const bridge = await Bridge.start({
    port: 0,
    modules: [],
    ask: (origin) => {
      asked.push(origin);

      return origin === 'https://studio.example.com';
    },
  });

  const page = await connect(bridge.port, 'https://studio.example.com');

  await assert.rejects(connect(bridge.port, 'https://evil.example'));
  await assert.rejects(connect(bridge.port, 'https://evil.example'));
  page.socket.close();
  await connect(bridge.port, 'https://studio.example.com').then(({ socket }) => socket.close());
  assert.deepEqual(asked, ['https://studio.example.com', 'https://evil.example']);
  await bridge.close();
});

test('pages without a web origin are turned away without asking', async () => {
  let asked = 0;
  const bridge = await Bridge.start({ port: 0, modules: [], ask: () => ++asked > 0 });

  await assert.rejects(connect(bridge.port, 'file://'));
  await assert.rejects(connect(bridge.port, 'null'));
  assert.equal(asked, 0);
  await bridge.close();
});

test('without the abletonlink package, Link is reported as unavailable', async () => {
  const bridge = await Bridge.start({ port: 0, modules: [new LinkModule({ error: 'Install abletonlink' })] });
  const page = await connect(bridge.port, 'http://localhost');

  page.socket.send(JSON.stringify({ type: 'hello', client: 'test' }));
  assert.deepEqual(((await page.next()).services as Record<string, unknown>).link, { available: false, reason: 'Install abletonlink' });

  page.socket.send(JSON.stringify({ type: 'link:enable', enabled: true }));
  assert.deepEqual(await page.next(), { type: 'link:off', reason: 'Install abletonlink' });
  page.socket.close();
  await bridge.close();
});
