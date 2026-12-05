import assert from 'node:assert/strict';
import { test } from 'node:test';
import { MidiClockIn } from '../src/midi-clock-in.ts';
import { FakeEngine } from './fake.ts';

const input = () => ({ addEventListener: () => undefined, removeEventListener: () => undefined });

/** Page milliseconds between ticks at a tempo */
const gap = (bpm: number) => 60000 / bpm / 24;

test('Start plays from the top on the first tick, in step with it', () => {
  const engine = new FakeEngine();
  const clock = new MidiClockIn(engine.asEngine, input(), { onTempo: false });

  clock.receive([0xfa], 1000);
  assert.equal(engine.plays.length, 0);

  clock.receive([0xf8], 1500);
  assert.deepEqual(engine.plays, [[0, 0.5]]);
  assert.equal(clock.playing, true);
});

test('a song position moves the playhead while stopped, and Continue plays from there', () => {
  const engine = new FakeEngine();
  const clock = new MidiClockIn(engine.asEngine, input(), { onTempo: false });

  clock.receive([0xf2, 16, 0], 1000);
  assert.equal(engine.time, 2);

  clock.receive([0xfb], 1000);
  clock.receive([0xf8], 2000);
  assert.deepEqual(engine.plays, [[2, 1]]);

  clock.receive([0xfc], 2100);
  assert.equal(engine.isPlaying, false);
});

test('the tempo follows the ticks and playback is pulled back when it drifts', () => {
  const engine = new FakeEngine();
  const tempos: number[] = [];
  const clock = new MidiClockIn(engine.asEngine, input());

  clock.on('tempo', ({ bpm }) => tempos.push(bpm));
  clock.receive([0xfa], 1000);

  // 90 BPM: the grid's tempo is set before the first drift check
  for (let i = 0; i < 48; i++) clock.receive([0xf8], 1000 + i * gap(90));

  assert.deepEqual(tempos, [90]);
  assert.equal(engine.metronome.grid.bpm, 90);
  assert.equal(engine.plays.length, 1);

  // Playback fell behind by a tenth of a second
  engine.clock = { origin: engine.clock!.origin - 0.1, start: engine.clock!.start };
  for (let i = 48; i < 52; i++) clock.receive([0xf8], 1000 + i * gap(90));
  assert.equal(engine.plays.length, 2);
  assert.ok(Math.abs(engine.plays[1]![0] - (60 / 90 / 24) * 48) < 1e-6);
});
