# Toneflix Studio

![A multitrack timeline playing audio stems with a synth lead and a drum beat on instrument tracks](https://raw.githubusercontent.com/toneflix/studio/main/docs/public/screenshot.png)

**The studio engine for the web.** Give any web app a real multitrack editor. Your users arrange, cut and shape audio as freely as in a desktop DAW, right in the browser.

- **Edit without limits.** Split anything, drag clips anywhere, layer them and move them between tracks. Nothing snaps back unless you ask it to.
- **Hear every edit.** Playback follows the timeline as you work, with a mixer, effects, loops, a metronome and mixdown to WAV.
- **Play instruments.** Instrument tracks play note clips through a built-in synth, drum kit or sampler, or any Web Audio Module instrument. Draw and edit their notes in a piano roll, or program beats in a step sequencer with swing, with a mouse or on a phone. Load your own samples onto drum pads and sampler keys. Play and record notes on on-screen keys, the computer keyboard or a MIDI device.
- **Record over the mix.** Arm a track and record a voice or instrument while the music plays. Takes land where they were performed, with the waveform drawn as you go.
- **Plugins, live.** Put Web Audio Module plugins on any track or the master and hear them as you play, with their own editors. They are saved with the project and printed into the mix.
- **Fast with big sessions.** Waveforms are drawn in the background and cached on the device, so long recordings open instantly the next time.
- **Fits any stack.** No framework and no dependencies. Use the built-in toolbar and track controls, swap their icons for your own, or build your own UI on the same API.
- **Works with desktop studios.** Save a session for REAPER, or as a DAWproject for Bitwig Studio, Studio One and Cubase, and open it again. Open Ableton Live sets. Export stems and MIDI that line up in Logic Pro, FL Studio or any other DAW.
- **Open by design.** MIT licensed, with plain data you can save anywhere.

Read the docs and try the playground at **[toneflix.github.io/studio](https://toneflix.github.io/studio/)**.

> Status: the timeline, waveforms, playback, recording, instruments, plugins, the mixer, project exchange with desktop DAWs, sync over MIDI clock and Ableton Link, and live edits with REAPER are here. A plugin for live sync with any DAW is next; see the [roadmap](#roadmap).

## Roadmap

| | What | |
| --- | --- | --- |
| Done | Edit, mix and play | Free clip editing, cached waveforms, undo, playback with a mixer, buses, automation, markers, tempo changes, loops and a metronome |
| Done | Recording | Record over the mix onto any track, lined up with what was heard |
| Done | Instruments and plugins | Synth, drum kit and sampler tracks, piano roll, step sequencer, keys and MIDI input; Web Audio Module plugins and instruments |
| Done | Project exchange with desktop DAWs | REAPER projects and DAWprojects (Bitwig Studio, Studio One, Cubase) both ways, Ableton Live sets in, stems and MIDI out for Logic Pro, FL Studio and the rest |
| Done | Transport and tempo sync over MIDI clock | Play, stop, position and tempo in step with a desktop DAW or hardware, as leader or follower |
| Done | Ableton Link | Tempo, bars and play in step with Link apps through a small bridge app |
| Done | Live edits with REAPER | A REAPER script that talks to the studio through the bridge, so tracks, clips, mixing and automation change in both at once |
| Future | Any DAW, live, audio included | A Toneflix Studio plugin (VST3 and AU, built with JUCE) inside Ableton Live, FL Studio or Logic Pro that streams audio and changes between the desktop DAW and the web studio |

## Use

```ts
import { AudioEngine, StudioTimeline, Waveforms, linkPlayback, makeClip, uid } from '@toneflix/studio';

const engine = new AudioEngine();

const timeline = new StudioTimeline('#editor', {
  grid: { bpm: 120, meter: [4, 4], snap: 'beat' },
  createTrack: () => ({ id: uid('t'), name: 'New stem' }),
});

timeline.load({
  tracks: [{ id: 'vox', name: 'Vocals' }],
  clips: [makeClip({ track: 'vox', source: 'vox.wav', start: 0, offset: 0, duration: 12 })],
});

// Peaks are worked out in a worker and kept in Cache Storage, so a stem is analysed once per device
const waveforms = new Waveforms();
const audio = await engine.context.decodeAudioData(bytes);
const peaks = await waveforms.get('vox.wav:v1', () => audio);
timeline.setSource({ id: 'vox.wav', duration: audio.duration }, peaks);

// Play it: edits are heard at once, the playhead follows, Space plays and pauses
engine.setBuffer('vox.wav', audio);
linkPlayback(timeline, engine);

timeline.on('change', ({ state, final }) => final && save(state));
```

## Editing

| Gesture | What it does |
| --- | --- |
| Drag a clip | Moves it in time and to other lanes; past or over other clips. Below the last lane makes a new one (with `createTrack`) |
| Drag a clip edge | Trims it, up to the ends of its audio |
| Drag a corner handle | Fade in or out |
| Click, Shift or Ctrl/Cmd click | Select, add to or toggle the selection |
| Drag on an empty lane | Selects the clips the box touches (Shift adds to the selection) |
| Drag on the ruler | Selects a time range across all tracks |
| Alt while dragging | Turns snapping off |
| Ctrl/Cmd + wheel | Zoom around the pointer |
| S, Delete, Ctrl+D, Ctrl+A | Split at the playhead, delete, duplicate, select all |
| Arrows | Nudge by the snap step, or move up and down a lane |
| + above the headers, click a track name | Add an empty audio track, audio from a file, or an instrument, drum or sampler track; rename, duplicate, move or delete one from its menu |
| Double-click an empty spot on an instrument track | Adds a one-bar note clip |
| Double-click a note clip | Opens it in the piano roll: click to draw notes, drag to move or resize them. Drum clips open as a step sequencer with swing |
| Markers and tempo in the ruler | Right-click the ruler to add a marker or tempo change, or double-click above the bar numbers for a marker; drag to move, click a marker to jump there, click a tempo to set it or the meter |
| Track menu, Show volume/pan automation | Opens a lane under the track: click to add points, drag to move, double-click to remove |
| Ctrl+Z, Ctrl+Shift+Z | Undo and redo |

Where clips overlap on a lane, the one that starts later is on top and is the one heard. `audibleRanges(clips)` gives the heard part of each clip, for players and mix renderers.

## Packages

Install `@toneflix/studio` for everything, or only the parts your app uses. Every package is released with the same version.

| Package | What it gives you |
| --- | --- |
| [`@toneflix/studio`](packages/studio) | Everything below, from one import |
| [`@toneflix/studio-core`](packages/core) | Tracks, clips, pure edits (`splitClips`, `moveClips`, `trimStart`, `setFades`…), snapping, `TimelineModel` and `History`. No DOM or audio, so it also runs on servers and in tests |
| [`@toneflix/studio-waveforms`](packages/waveforms) | `Waveforms`, `PeaksWorker`, `PeaksCache` and `drawWaveform`: peaks off the main thread, cached on the device |
| [`@toneflix/studio-audio`](packages/audio) | `AudioEngine`: playback with a mixer, effects, volume and pan automation, loops, a metronome and offline mixdown |
| [`@toneflix/studio-recorder`](packages/recorder) | `Recorder`: records a microphone or line input onto a track, lined up with what was playing; `NoteRecorder` records notes played live |
| [`@toneflix/studio-plugins`](packages/plugins) | `PluginRack`: Web Audio Module (WAM 2) plugins on tracks and the master, live, with their editors, saved with the project and in the mixdown |
| [`@toneflix/studio-wams`](packages/wams) | `curatedWams` and `curatedWamSource`: reviewed Web Audio Module effects, served pinned from jsDelivr |
| [`@toneflix/studio-exchange`](packages/exchange) | `saveProject` and `openProject`: sessions in the app's own format with plugins, or to and from REAPER and DAWproject (Bitwig Studio, Studio One, Cubase), and Ableton Live sets in, with tracks, clips, fades, automation, markers, tempo and the audio; instrument tracks to and from MIDI files; `exportStems` for any other DAW |
| [`@toneflix/studio-sync`](packages/sync) | `StudioSync`: play, stop, position and tempo in step with desktop DAWs and hardware over MIDI clock, both ways, with Ableton Link sessions, and live two-way editing with REAPER |
| [`@toneflix/studio-bridge`](packages/bridge) | `toneflix-bridge`: the small app on the musician's computer that links the studio page to Ableton Link and REAPER |
| [`@toneflix/studio-controls`](packages/controls) | `StudioToolbar`, `trackStrip`, `StudioMixer`, `StudioBrowser`, `StudioPianoRoll` and `StudioKeys`: playback, recording and editing buttons, track arm, mute, solo and volume, a mixer with plugin slots, a browser of sounds and plugins from any source, a piano roll and step sequencer, and keys with MIDI input, with Lucide icons you can replace |
| [`@toneflix/studio-timeline`](packages/timeline) | `StudioTimeline`, the editor view. Restyle it with the `--tfs-*` CSS variables or fill track headers with `renderHeader` |

## Develop

```sh
pnpm install
pnpm test        # node --test, no browser needed
pnpm demo        # the demo page with made-up audio
pnpm docs:dev    # the docs site with a live playground
pnpm build       # each package's dist/ with type declarations
```

## Release

Publish a GitHub release tagged with the version, like `v0.2.0`. The Publish workflow takes the version from the tag, runs the checks, publishes every package to npm and saves the version in each `package.json` on the default branch. A release marked as a pre-release goes out under the `next` tag.

To publish without a release, run the Publish workflow from the Actions tab with a version and a dist-tag.

## License

MIT
