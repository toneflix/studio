import assert from 'node:assert/strict';
import { test } from 'node:test';
import { stemNotes } from '../src/stems.ts';

test('the stems note gives the tempo map and markers with times and bars', () => {
  const text = stemNotes(
    {
      tracks: [],
      clips: [],
      markers: [
        { id: 'c', time: 8, name: 'Chorus' },
        { id: 'v', time: 2, name: 'Verse' },
      ],
      tempo: [{ id: 't', time: 8, bpm: 90, meter: [3, 4] }],
    },
    { bpm: 120, meter: [4, 4], sampleRate: 48000, name: 'Song', app: { name: 'Toneflix Studio', version: '0.8.0' } },
  );

  assert.match(text, /Tempo 120 BPM, 4\/4, 48000 Hz\./);
  assert.match(text, /0:08\.000 \(bar 5 beat 1\): 90 BPM, 3\/4/);
  assert.match(text, /0:02\.000 \(bar 2 beat 1\): Verse\n {2}0:08\.000 \(bar 5 beat 1\): Chorus/);
  assert.match(text, /Made with Toneflix Studio 0\.8\.0/);
});
