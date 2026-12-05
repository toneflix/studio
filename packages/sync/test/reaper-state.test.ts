import assert from 'node:assert/strict';
import { test } from 'node:test';
import { makeClip, makeNoteClip, type TimelineState } from '@toneflix/studio-core';
import type { ReaperState } from '../src/bridge-protocol.ts';
import { applyReaperState, reaperStateOf } from '../src/reaper-state.ts';

const session: TimelineState = {
  tracks: [
    { id: 'drums', name: 'Drums', color: '#4F9CF9', automation: { volume: [{ time: 1, value: 0.5 }] } },
    { id: 'lead', name: 'Lead', instrument: { id: 'synth' } },
  ],
  clips: [
    makeClip({ id: 'c1', track: 'drums', source: 'drums.wav', start: 0, offset: 0, duration: 8 }),
    makeClip({ id: 'c2', track: 'drums', source: 'fill.wav', start: 8, offset: 0, duration: 1 }),
    makeNoteClip({ id: 'n1', track: 'lead', start: 0, duration: 4 }),
  ],
};
const files = new Map([['drums.wav', '/media/drums.wav']]);

test('the studio sends audio tracks and the clips REAPER has files for', () => {
  const state = reaperStateOf(session, { drums: { volume: 0.5, pan: 0.2, mute: true, solo: false } }, files, { bpm: 100, meter: [3, 4] });

  assert.deepEqual(state, {
    bpm: 100,
    meter: [3, 4],
    tracks: [{ id: 'drums', name: 'Drums', color: '#4f9cf9', mute: true, solo: false, volume: 0.5, pan: 0.2, automation: { volume: [{ time: 1, value: 0.5 }] } }],
    items: [{ id: 'c1', track: 'drums', file: '/media/drums.wav', start: 0, length: 8, offset: 0, gain: 1, fadeIn: 0, fadeOut: 0 }],
  });
});

const reaper = (): ReaperState => reaperStateOf(session, {}, files, { bpm: 100 });

test('only what changed in REAPER is applied', () => {
  const last = reaper();
  const next = structuredClone(last);

  next.items[0]!.start = 2;
  next.tracks[0]!.mute = true;

  // The studio renamed the track meanwhile; REAPER's old name must not undo it
  const renamed = { ...session, tracks: [{ ...session.tracks[0]!, name: 'Beat' }, session.tracks[1]!] };
  const { state, mixer, changed } = applyReaperState(renamed, last, next, (file) => file);

  assert.equal(changed, true);
  assert.equal(state.tracks[0]!.name, 'Beat');
  assert.equal(state.clips.find((c) => c.id === 'c1')!.start, 2);
  assert.deepEqual(mixer, { drums: { mute: true } });
});

test('tracks and items new in REAPER come in, and removed ones go', () => {
  const last = reaper();
  const next = structuredClone(last);

  next.tracks.push({ id: 'rg', name: 'Guitar', mute: false, solo: false, volume: 1, pan: 0 });
  next.items = [{ id: 'ri', track: 'rg', file: '/home/me/gtr.wav', start: 1, length: 2, offset: 0, gain: 1, fadeIn: 0, fadeOut: 0 }];

  const { state, mixer } = applyReaperState(session, last, next, (file) => `reaper:${file}`);

  assert.deepEqual(
    state.clips.map((c) => [c.id, c.source]),
    [
      ['c2', 'fill.wav'],
      ['n1', 'notes:n1'],
      ['ri', 'reaper:/home/me/gtr.wav'],
    ],
  );
  assert.equal(state.tracks.at(-1)!.name, 'Guitar');
  assert.deepEqual(mixer.rg, { mute: false, solo: false, volume: 1, pan: 0 });
});

test('the first project from REAPER removes nothing, and nothing changed returns the same state', () => {
  const { state, changed } = applyReaperState(session, null, { bpm: 100, tracks: [], items: [] }, (f) => f);

  assert.equal(state, session);
  assert.equal(changed, false);

  const same = applyReaperState(session, reaper(), reaper(), (f) => f);

  assert.equal(same.state, session);
  assert.equal(same.changed, false);
});

test('a tempo change in REAPER comes through', () => {
  const next = { ...reaper(), bpm: 87 };

  assert.equal(applyReaperState(session, reaper(), next, (f) => f).bpm, 87);
});
