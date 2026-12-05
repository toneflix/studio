import assert from 'node:assert/strict';
import { test } from 'node:test';
import { MidiClockOut } from '../src/midi-clock-out.ts';
import { FakeEngine, fakeOutput } from './fake.ts';

const TICK = 0.5 / 24;

test('playing from the start sends Start, then ticks at the tempo', async () => {
  const engine = new FakeEngine();
  const output = fakeOutput();
  const clock = new MidiClockOut(engine.asEngine, output);

  engine.context.currentTime = 1;
  await engine.play(0, { at: 1 });
  clock.destroy();

  const [song, start, ...rest] = output.sent;

  assert.deepEqual(song, [[0xf2, 0, 0], undefined]);
  assert.deepEqual(start, [[0xfa], 1]);
  assert.deepEqual(
    rest.slice(0, 5).map(([data, at]) => [data[0], at]),
    [0, 1, 2, 3, 4].map((i) => [0xf8, +(1 + i * TICK).toFixed(4)]),
  );
  assert.deepEqual(output.sent.at(-1), [[0xfc], undefined]);
});

test('playing from later sends a song position and Continue', async () => {
  const engine = new FakeEngine();
  const output = fakeOutput();
  const clock = new MidiClockOut(engine.asEngine, output);

  output.sent.length = 0;
  await engine.play(2, { at: 0 });
  clock.destroy();

  assert.deepEqual(output.sent.slice(0, 3), [
    [[0xf2, 16, 0], -0.001],
    [[0xfb], 0],
    [[0xf8], 0],
  ]);
});

test('a loop sends Stop, the loop start and Continue on every lap', async () => {
  const engine = new FakeEngine();
  const output = fakeOutput();
  const clock = new MidiClockOut(engine.asEngine, output);

  engine.loop = { start: 1, end: 2 };
  output.sent.length = 0;
  await engine.play(1.95, { at: 0 });
  clock.destroy();

  const kinds = output.sent.map(([data, at]) => [data[0], at]);
  const wrap = kinds.findIndex(([kind]) => kind === 0xfc);

  assert.deepEqual(kinds.slice(wrap, wrap + 4), [
    [0xfc, 0.048],
    [0xf2, 0.049],
    [0xfb, 0.05],
    [0xf8, 0.05],
  ]);
  assert.deepEqual(output.sent[wrap + 1]![0], [0xf2, 8, 0]);
});

test('an edit while playing carries on without telling receivers to move', async () => {
  const engine = new FakeEngine();
  const output = fakeOutput();
  const clock = new MidiClockOut(engine.asEngine, output);

  await engine.play(0, { at: 0 });
  engine.context.currentTime = 0.05;
  // The engine restarts from where it is when the arrangement changes
  engine.clock = { origin: 0.05, start: 0.05 };
  engine.fire('play', { time: 0.05 });
  clock.destroy();

  const kinds = output.sent.map(([data]) => data[0]);

  assert.equal(kinds.filter((k) => k === 0xfa || k === 0xfb).length, 1);
  const ticks = output.sent.filter(([data]) => data[0] === 0xf8).map(([, at]) => at!);

  assert.deepEqual(ticks, [...ticks].sort((a, b) => a - b));
  assert.equal(new Set(ticks).size, ticks.length);
});

test('a seek while stopped sends a song position', () => {
  const engine = new FakeEngine();
  const output = fakeOutput();
  const clock = new MidiClockOut(engine.asEngine, output);

  engine.seek(4);
  clock.destroy();

  assert.deepEqual(output.sent.at(-1), [[0xf2, 32, 0], undefined]);
});
