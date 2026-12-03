import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Emitter } from '@toneflix/studio-core';
import type { BridgeClient, BridgeClientEvents } from '../src/bridge-client.ts';
import type { LinkState, ToBridge } from '../src/bridge-protocol.ts';
import { LinkSync } from '../src/link-sync.ts';
import { FakeEngine } from './fake.ts';

class FakeBridge extends Emitter<BridgeClientEvents> {
  status = 'open';
  sent: ToBridge[] = [];
  open() {}
  send(message: ToBridge) {
    this.sent.push(message);
  }
  state(state: Partial<LinkState>) {
    this.emit('message', { type: 'link:state', beat: 0, phase: 0, bpm: 120, quantum: 4, playing: false, peers: 1, ...state });
  }
  get asClient() {
    return this as unknown as BridgeClient;
  }
}

const setup = () => {
  const engine = new FakeEngine();
  const bridge = new FakeBridge();
  const tempos: number[] = [];
  const link = new LinkSync(engine.asEngine, bridge.asClient, {
    setTempo: (bpm) => {
      tempos.push(bpm);
      engine.metronome.grid.set({ bpm });
    },
  });

  return { engine, bridge, tempos, link };
};

test('joining asks the bridge for Link with the session tempo and bar length', () => {
  const { bridge } = setup();

  assert.deepEqual(bridge.sent[0], { type: 'link:enable', enabled: true, bpm: 120, quantum: 4 });
});

test('tempo is shared both ways, without the old tempo coming back', () => {
  const { engine, bridge, tempos } = setup();

  bridge.state({ bpm: 100 });
  assert.deepEqual(tempos, [100]);

  engine.metronome.grid.set({ bpm: 110 });
  bridge.state({ bpm: 100 });
  assert.deepEqual(bridge.sent.at(-1), { type: 'link:set', bpm: 110, quantum: 4 });

  // The session has not taken it up yet
  bridge.state({ bpm: 100 });
  bridge.state({ bpm: 110 });
  assert.deepEqual(tempos, [100]);
  assert.equal(engine.metronome.grid.bpm, 110);
});

test('the session starting plays from the playhead\'s bar on the next bar line', () => {
  const { engine, bridge } = setup();
  const now = performance.now();

  // Context time 0 is heard now
  Object.assign(engine.context, { getOutputTimestamp: () => ({ contextTime: 0, performanceTime: now }) });
  engine.seek(2.7);
  bridge.state({ beat: 2, playing: false });
  bridge.state({ beat: 2, playing: true });

  const [[from, at]] = engine.plays;

  // Bar 2 starts at 2 s at 120 BPM; two beats to the next bar line are about a second
  assert.equal(from, 2);
  assert.ok(Math.abs(at! - 1) < 0.05, `starts at ${at}`);
});

test('playing here starts the session, and its echo is not acted on', async () => {
  const { engine, bridge } = setup();

  bridge.state({ playing: false });
  await engine.play(0);
  assert.deepEqual(bridge.sent.at(-1), { type: 'link:set', playing: true });

  bridge.state({ playing: true });
  assert.equal(engine.plays.length, 1);

  bridge.state({ playing: false });
  assert.equal(engine.isPlaying, false);
});

test('leaving tells the bridge', () => {
  const { bridge, link } = setup();

  link.destroy();
  assert.deepEqual(bridge.sent.at(-1), { type: 'link:enable', enabled: false });
});
