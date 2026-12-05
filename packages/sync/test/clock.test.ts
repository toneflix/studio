import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Grid } from '@toneflix/studio-core';
import { readSongPosition, sixteenthsAt, songPositionMessage, TempoTracker, ticksBetween } from '../src/clock.ts';

test('ticks fall 24 to a quarter note and follow tempo changes', () => {
  const grid = new Grid({ bpm: 120 });

  grid.setTempo([{ id: 'x', time: 1, bpm: 60 }]);

  const ticks = ticksBetween(grid, 0, 1.1);

  assert.equal(ticks[0]!.index, 0);
  assert.ok(Math.abs(ticks[1]!.time - 0.5 / 24) < 1e-9);
  // Two quarters at 120 BPM fill the first second, then ticks are twice as far apart
  assert.equal(ticks.filter((t) => t.time < 1 - 1e-9).length, 48);
  assert.ok(Math.abs(ticks.at(-1)!.time - (1 + 2 / 24)) < 1e-9);
});

test('ticks start after the last one sent', () => {
  const grid = new Grid({ bpm: 120 });

  assert.deepEqual(
    ticksBetween(grid, 0, 0.1, 2).map((t) => t.index),
    [3, 4],
  );
});

test('song position pointers carry sixteenths in two 7-bit bytes', () => {
  const grid = new Grid({ bpm: 120 });

  assert.equal(sixteenthsAt(grid, 2), 16);
  assert.deepEqual(songPositionMessage(200), [0xf2, 200 & 0x7f, 1]);
  assert.equal(readSongPosition(72, 1), 200);
  assert.deepEqual(songPositionMessage(-3), [0xf2, 0, 0]);
});

test('the tempo tracker reads tempo from tick gaps and resets after a pause', () => {
  const tracker = new TempoTracker();

  for (let i = 0; i < 30; i++) tracker.tick(i * (60000 / 100 / 24));
  assert.ok(Math.abs(tracker.bpm! - 100) < 1e-6);

  tracker.tick(10000);
  assert.equal(tracker.bpm, null);
});
