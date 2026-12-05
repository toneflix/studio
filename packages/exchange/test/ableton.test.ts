import assert from 'node:assert/strict';
import { test } from 'node:test';
import { gzipSync } from 'node:zlib';
import { fromAbleton, gunzip } from '../src/ableton.ts';

const near = (actual: number, expected: number, message?: string) => assert.ok(Math.abs(actual - expected) < 1e-6, message ?? `${actual} is not ${expected}`);

const mixer = (volume: number, pan: number, on: boolean, ids: [number, number], sends = '') => `
  <Mixer>
    <Sends>${sends}</Sends>
    <Speaker><Manual Value="${on}" /></Speaker>
    <SoloSink Value="false" />
    <Pan><Manual Value="${pan}" /><AutomationTarget Id="${ids[1]}"><LockEnvelope Value="0" /></AutomationTarget></Pan>
    <Volume><Manual Value="${volume}" /><AutomationTarget Id="${ids[0]}"><LockEnvelope Value="0" /></AutomationTarget></Volume>
  </Mixer>`;

const name = (text: string) => `<Name><EffectiveName Value="${text}" /><UserName Value="${text}" /><Annotation Value="" /></Name>`;

/** A Live 12 set: an audio track in a group sending to a return, a drum rack track, tempo and meter changes and locators. */
const set = `<?xml version="1.0" encoding="UTF-8"?>
<Ableton MajorVersion="5" MinorVersion="12.0_12049" SchemaChangeCount="3" Creator="Ableton Live 12.1" Revision="">
  <LiveSet>
    <Tracks>
      <GroupTrack Id="10">
        ${name('Band')}
        <TrackGroupId Value="-1" />
        <DeviceChain>${mixer(0.5, 0, true, [100, 101])}</DeviceChain>
      </GroupTrack>
      <AudioTrack Id="11">
        ${name('Guitar')}
        <TrackGroupId Value="10" />
        <AutomationEnvelopes>
          <Envelopes>
            <AutomationEnvelope Id="0">
              <EnvelopeTarget><PointeeId Value="111" /></EnvelopeTarget>
              <Automation><Events>
                <FloatEvent Id="1" Time="-63072000" Value="1" />
                <FloatEvent Id="2" Time="4" Value="0.5" />
                <FloatEvent Id="3" Time="8" Value="1" />
              </Events></Automation>
            </AutomationEnvelope>
          </Envelopes>
        </AutomationEnvelopes>
        <DeviceChain>
          ${mixer(0.7079, -0.25, true, [111, 112], '<TrackSendHolder Id="0"><Send><Manual Value="0.5" /></Send><Active Value="true" /></TrackSendHolder>')}
          <MainSequencer>
            <Sample>
              <ArrangerAutomation>
                <Events>
                  <AudioClip Id="1" Time="8">
                    <CurrentStart Value="8" />
                    <CurrentEnd Value="16" />
                    <Loop><LoopStart Value="2" /><LoopEnd Value="10" /><StartRelative Value="0" /><LoopOn Value="false" /></Loop>
                    <Name Value="Riff" />
                    <Disabled Value="false" />
                    <SampleRef>
                      <FileRef>
                        <RelativePathType Value="3" />
                        <RelativePath Value="Samples/Recorded/riff.wav" />
                        <Path Value="/Users/someone/Music/Song Project/Samples/Recorded/riff.wav" />
                      </FileRef>
                      <DefaultDuration Value="441000" />
                      <DefaultSampleRate Value="44100" />
                    </SampleRef>
                    <Fades><FadeInLength Value="1" /><FadeOutLength Value="0" /></Fades>
                    <IsWarped Value="true" />
                    <WarpMarkers>
                      <WarpMarker Id="0" SecTime="0" BeatTime="0" />
                      <WarpMarker Id="1" SecTime="5" BeatTime="10" />
                    </WarpMarkers>
                    <SampleVolume Value="0.5" />
                  </AudioClip>
                  <AudioClip Id="2" Time="16">
                    <CurrentStart Value="16" />
                    <CurrentEnd Value="20" />
                    <Loop><LoopStart Value="1.5" /><LoopEnd Value="3.5" /><StartRelative Value="0" /><LoopOn Value="false" /></Loop>
                    <Name Value="" />
                    <SampleRef><FileRef><RelativePath Value="" /><Path Value="C:\\Samples\\hit.wav" /></FileRef></SampleRef>
                    <IsWarped Value="false" />
                  </AudioClip>
                  <AudioClip Id="3" Time="24">
                    <CurrentStart Value="24" />
                    <CurrentEnd Value="28" />
                    <Disabled Value="true" />
                    <SampleRef><FileRef><RelativePath Value="Samples/off.wav" /></FileRef></SampleRef>
                  </AudioClip>
                </Events>
              </ArrangerAutomation>
            </Sample>
          </MainSequencer>
        </DeviceChain>
      </AudioTrack>
      <MidiTrack Id="12">
        ${name('Drums')}
        <TrackGroupId Value="-1" />
        <DeviceChain>
          ${mixer(1, 0, false, [121, 122])}
          <MainSequencer>
            <ClipTimeable>
              <ArrangerAutomation>
                <Events>
                  <MidiClip Id="4" Time="0">
                    <CurrentStart Value="0" />
                    <CurrentEnd Value="4" />
                    <Loop><LoopStart Value="0" /><LoopEnd Value="1" /><StartRelative Value="0" /><LoopOn Value="true" /></Loop>
                    <Name Value="Kick" />
                    <Notes>
                      <KeyTracks>
                        <KeyTrack Id="0">
                          <Notes>
                            <MidiNoteEvent Time="0" Duration="0.25" Velocity="127" OffVelocity="64" IsEnabled="true" NoteId="1" />
                            <MidiNoteEvent Time="0.5" Duration="0.25" Velocity="64" OffVelocity="64" IsEnabled="false" NoteId="2" />
                          </Notes>
                          <MidiKey Value="36" />
                        </KeyTrack>
                      </KeyTracks>
                    </Notes>
                  </MidiClip>
                </Events>
              </ArrangerAutomation>
            </ClipTimeable>
          </MainSequencer>
          <DeviceChain><Devices><DrumGroupDevice Id="0" /></Devices></DeviceChain>
        </DeviceChain>
      </MidiTrack>
      <ReturnTrack Id="13">
        ${name('A-Reverb')}
        <DeviceChain>${mixer(0.8, 0.1, true, [131, 132])}</DeviceChain>
      </ReturnTrack>
    </Tracks>
    <MainTrack>
      <AutomationEnvelopes>
        <Envelopes>
          <AutomationEnvelope Id="0">
            <EnvelopeTarget><PointeeId Value="8" /></EnvelopeTarget>
            <Automation><Events>
              <FloatEvent Id="1" Time="-63072000" Value="120" />
              <FloatEvent Id="2" Time="16" Value="60" />
            </Events></Automation>
          </AutomationEnvelope>
          <AutomationEnvelope Id="1">
            <EnvelopeTarget><PointeeId Value="9" /></EnvelopeTarget>
            <Automation><Events>
              <EnumEvent Id="1" Time="-63072000" Value="201" />
              <EnumEvent Id="2" Time="16" Value="200" />
            </Events></Automation>
          </AutomationEnvelope>
        </Envelopes>
      </AutomationEnvelopes>
      <DeviceChain>
        <Mixer>
          <Volume><Manual Value="0.9" /><AutomationTarget Id="1" /></Volume>
          <Pan><Manual Value="0" /><AutomationTarget Id="2" /></Pan>
          <Speaker><Manual Value="true" /></Speaker>
          <Tempo><Manual Value="140" /><AutomationTarget Id="8" /></Tempo>
          <TimeSignature><Manual Value="201" /><AutomationTarget Id="9" /></TimeSignature>
        </Mixer>
      </DeviceChain>
    </MainTrack>
    <Locators>
      <Locators>
        <Locator Id="0"><Time Value="8" /><Name Value="Verse" /><Annotation Value="" /></Locator>
        <Locator Id="1"><Time Value="0" /><Name Value="Intro" /><Annotation Value="" /></Locator>
      </Locators>
    </Locators>
  </LiveSet>
</Ableton>`;

test('an Ableton Live set opens with its tracks, clips, mixer and tempo', async () => {
  const read = fromAbleton(await gunzip(new Uint8Array(gzipSync(set))));

  assert.equal(read.application, 'Ableton Live 12.1');
  assert.equal(read.bpm, 120, 'the tempo envelope wins over the manual tempo');
  assert.deepEqual(read.meter, [4, 4]);
  assert.deepEqual(read.state.tempo!.map((c) => [c.time, c.bpm, c.meter]), [[8, 60, [3, 4]]]);
  assert.deepEqual(read.state.markers!.map((m) => [m.time, m.name]), [
    [0, 'Intro'],
    [4, 'Verse'],
  ]);
  assert.deepEqual(
    read.state.tracks.map((t) => [t.name, t.instrument?.id]),
    [
      ['Guitar', undefined],
      ['Drums', 'drums'],
    ],
  );
  assert.deepEqual(read.state.tracks[0]!.automation, {
    volume: [
      { time: 2, value: 0.5 },
      { time: 4, value: 1 },
    ],
  });

  assert.deepEqual(read.mixer.buses.map((b) => [b.id, b.name]), [
    ['bus1', 'A-Reverb'],
    ['bus2', 'Band'],
  ]);
  assert.deepEqual(read.mixer.tracks.t1, { volume: 0.7079, pan: -0.25, mute: false, solo: false, output: 'bus2', sends: [{ bus: 'bus1', level: 0.5 }] });
  assert.equal(read.mixer.tracks.t2!.mute, true);
  assert.equal(read.mixer.master.volume, 0.9);

  const [riff, hit, kick] = read.state.clips;

  assert.equal(read.state.clips.length, 3, 'disabled clips stay out');
  assert.deepEqual([riff!.track, riff!.source, riff!.name, riff!.gain], ['t1', 'riff', 'Riff', 0.5]);
  near(riff!.start, 4);
  near(riff!.duration, 4);
  near(riff!.offset, 1, 'two warped beats at half a second a beat');
  near(riff!.fadeIn, 0.5);
  assert.deepEqual(read.files, { riff: 'Samples/Recorded/riff.wav', hit: 'C:\\Samples\\hit.wav' });

  // Past the change to 60 bpm, an unwarped clip keeps its offset in seconds
  near(hit!.start, 8);
  near(hit!.duration, 4);
  near(hit!.offset, 1.5);

  assert.deepEqual(kick!.notes!.map((n) => [n.pitch, n.start, n.duration, Math.round(n.velocity * 127)]), [
    [36, 0, 0.125, 127],
    [36, 0.5, 0.125, 127],
    [36, 1, 0.125, 127],
    [36, 1.5, 0.125, 127],
  ]);
});

test('plain XML passes through gunzip and other files are refused', async () => {
  assert.match(await gunzip(new TextEncoder().encode('<Ableton/>')), /Ableton/);
  assert.throws(() => fromAbleton('<Project version="1.0"/>'), /Not an Ableton Live set/);
});
