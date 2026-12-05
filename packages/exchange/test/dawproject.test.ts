import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { makeClip, makeNoteClip, type TimelineState } from '@toneflix/studio-core';
import { fromDawProject, toDawProject } from '../src/dawproject.ts';
import { parseXml } from '../src/xml.ts';

const near = (actual: number, expected: number, message?: string) => assert.ok(Math.abs(actual - expected) < 1e-6, message ?? `${actual} is not ${expected}`);

const state: TimelineState = {
  tracks: [
    { id: 'drums', name: 'Drums', color: '#4f9cf9' },
    {
      id: 'keys',
      name: 'Keys & "soft"',
      automation: {
        volume: [
          { time: 4, value: 0.25 },
          { time: 8, value: 1 },
        ],
        pan: [{ time: 2, value: -0.5 }],
      },
    },
    { id: 'beat', name: 'Beat', instrument: { id: 'drums' } },
    { id: 'lead', name: 'Lead', instrument: { id: 'synth' } },
  ],
  clips: [
    makeClip({ track: 'drums', source: 'drums', start: 0, offset: 0, duration: 16, name: 'Drums' }),
    makeClip({ track: 'keys', source: 'keys', start: 4, offset: 1.5, duration: 6, fadeIn: 1, fadeOut: 0.25 }),
    makeNoteClip({ track: 'beat', start: 2, duration: 2, notes: [{ pitch: 36, start: 0, duration: 0.25, velocity: 1 }] }),
    makeNoteClip({
      track: 'lead',
      start: 10,
      duration: 4,
      notes: [
        { pitch: 60, start: 0, duration: 0.5, velocity: 0.5 },
        { pitch: 64, start: 1, duration: 1, velocity: 0.75 },
      ],
    }),
  ],
  markers: [{ id: 'v', time: 6, name: 'Verse', color: '#ff0000' }],
  tempo: [{ id: 'x', time: 8, bpm: 90, meter: [3, 4] }],
};

const mixer = {
  master: { volume: 0.9, pan: 0, mute: false, solo: false },
  tracks: { keys: { volume: 0.8, pan: 0.3, mute: true, solo: false, output: 'verb' }, lead: { volume: 1, pan: 0, mute: false, solo: true, sends: [{ bus: 'verb', level: 0.5, pre: true }] } },
  buses: [{ id: 'verb', name: 'Reverb', color: '#00ff00', settings: { volume: 0.7, pan: -0.2, mute: false, solo: false } }],
};

test('a project survives a trip through DAWproject', () => {
  const { project, metadata } = toDawProject(state, { bpm: 128, meter: [4, 4], mixer, metadata: { title: 'Song', comment: 'Made with Toneflix Studio' } });
  const read = fromDawProject(project, metadata);

  assert.equal(parseXml(project).name, 'Project');
  assert.equal(read.bpm, 128);
  assert.deepEqual(read.meter, [4, 4]);
  assert.equal(read.application, 'Toneflix Studio');
  assert.equal(read.notes, 'Made with Toneflix Studio');
  assert.deepEqual(
    read.state.tracks.map((t) => [t.name, t.color, t.instrument?.id]),
    [
      ['Drums', '#4f9cf9', undefined],
      ['Keys & "soft"', undefined, undefined],
      ['Beat', undefined, 'drums'],
      ['Lead', undefined, 'synth'],
    ],
  );

  const keysAutomation = read.state.tracks[1]!.automation!;

  assert.deepEqual(keysAutomation.volume!.map((p) => [p.time, p.value]), [
    [4, 0.25],
    [8, 1],
  ]);
  near(keysAutomation.pan![0]!.value, -0.5);
  assert.deepEqual(read.state.markers!.map((m) => [m.time, m.name, m.color]), [[6, 'Verse', '#ff0000']]);
  assert.deepEqual(read.state.tempo!.map((c) => [c.time, c.bpm, c.meter]), [[8, 90, [3, 4]]]);

  const [drums, keys, beat, lead] = read.state.clips;

  assert.deepEqual([keys!.track, keys!.source, keys!.start, keys!.offset, keys!.duration, keys!.fadeIn, keys!.fadeOut], ['t2', 'keys', 4, 1.5, 6, 1, 0.25]);
  near(drums!.duration, 16);
  assert.deepEqual(read.files, { drums: 'audio/drums.wav', keys: 'audio/keys.wav' });
  assert.deepEqual(beat!.notes, [{ pitch: 36, start: 0, duration: 0.25, velocity: 1 }]);

  // The lead plays after the change to 90 bpm, so its times go through the tempo map
  near(lead!.start, 10);
  near(lead!.duration, 4);
  assert.deepEqual(
    lead!.notes!.map((n) => [n.pitch, Math.round(n.start * 1e6) / 1e6, Math.round(n.duration * 1e6) / 1e6, n.velocity]),
    [
      [60, 0, 0.5, 0.5],
      [64, 1, 1, 0.75],
    ],
  );

  assert.deepEqual(read.mixer.master, { volume: 0.9, pan: 0, mute: false, solo: false });
  assert.deepEqual(read.mixer.buses!.map((b) => [b.id, b.name, b.color]), [['bus1', 'Reverb', '#00ff00']]);
  near(read.mixer.buses![0]!.settings!.pan!, -0.2);
  assert.deepEqual({ ...read.mixer.tracks.t2, pan: Math.round(read.mixer.tracks.t2!.pan! * 1e6) / 1e6 }, { volume: 0.8, pan: 0.3, mute: true, solo: false, output: 'bus1' });
  assert.deepEqual(read.mixer.tracks.t4!.sends, [{ bus: 'bus1', level: 0.5, pre: true }]);
  assert.equal(read.mixer.tracks.t4!.solo, true);
});

test('a Bitwig Studio project opens, nested audio clips and warps included', () => {
  const read = fromDawProject(readFileSync(new URL('fixtures/bitwig.xml', import.meta.url), 'utf8'));

  assert.equal(read.bpm, 149);
  assert.equal(read.application, 'Bitwig Studio');
  assert.deepEqual(
    read.state.tracks.map((t) => [t.name, t.instrument?.id]),
    [
      ['Bass', 'synth'],
      ['Drumloop', undefined],
    ],
  );
  near(read.mixer.tracks.t1!.volume!, 0.65914);
  assert.equal(read.mixer.buses!.length, 0);

  const [bass, loop] = read.state.clips;
  const beat = 60 / 149;

  assert.equal(bass!.notes!.length, 9);
  near(bass!.duration, 8 * beat);
  near(bass!.notes![1]!.start, 0.5 * beat);
  assert.equal(loop!.source, 'Drumfunk3 170bpm');
  assert.equal(read.files['Drumfunk3 170bpm'], 'audio/Drumfunk3 170bpm.wav');
  near(loop!.offset, 0);
  near(loop!.duration, 8.00003433227539 * beat);
});

test('clip offsets inside warped audio and looped note clips', () => {
  const read = fromDawProject(`<?xml version="1.0"?>
<Project version="1.0">
  <Application name="Studio One" version="7"/>
  <Transport><Tempo unit="bpm" value="120" id="t"/><TimeSignature numerator="4" denominator="4" id="s"/></Transport>
  <Structure>
    <Track contentType="audio" id="a" name="Loop"><Channel role="regular" id="ac"><Volume unit="decibel" value="-6.0206" id="av"/><Pan unit="normalized" value="0.5" id="ap"/></Channel></Track>
    <Track contentType="notes" id="n" name="Arp"><Channel role="regular" id="nc"/></Track>
    <Channel role="master" id="m"/>
  </Structure>
  <Arrangement id="r">
    <Lanes timeUnit="beats" id="l">
      <Lanes track="a" id="la">
        <Clips id="ca">
          <Clip time="4" duration="4" playStart="2" contentTimeUnit="beats">
            <Warps contentTimeUnit="seconds" timeUnit="beats" id="w">
              <Audio channels="2" sampleRate="44100" duration="8" id="au"><File path="Media/loop.wav"/></Audio>
              <Warp time="0" contentTime="0"/>
              <Warp time="8" contentTime="8"/>
            </Warps>
          </Clip>
        </Clips>
        <Points id="pa" unit="decibel"><Target parameter="av"/><RealPoint time="0" value="0"/></Points>
      </Lanes>
      <Lanes track="n" id="ln">
        <Clips id="cn">
          <Clip time="0" duration="4" playStart="0" loopStart="0" loopEnd="1">
            <Notes id="nn"><Note time="0" duration="0.5" channel="0" key="60" vel="1"/></Notes>
          </Clip>
        </Clips>
      </Lanes>
    </Lanes>
    <TempoAutomation id="ta" unit="bpm"><Target parameter="t"/><RealPoint time="0" value="120"/><RealPoint time="8" value="60"/></TempoAutomation>
  </Arrangement>
</Project>`);

  const [audio, arp] = read.state.clips;

  near(read.mixer.tracks.t1!.volume!, 0.5, 'decibel volume becomes gain');
  near(read.state.tracks[0]!.automation!.volume![0]!.value, 1);
  near(audio!.start, 2);
  near(audio!.duration, 2);
  near(audio!.offset, 2, 'two beats of warps at one second a beat');
  assert.deepEqual(read.state.tempo!.map((c) => [c.time, c.bpm]), [[4, 60]]);
  assert.deepEqual(
    arp!.notes!.map((n) => n.start),
    [0, 0.5, 1, 1.5],
  );
});
