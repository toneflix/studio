# @toneflix/studio-exchange

Project exchange for [Toneflix Studio](https://toneflix.github.io/studio/). Save a session, with its audio, in the app's own format (plugins included), as a REAPER project or as a DAWproject for Bitwig Studio, Studio One and Cubase, and open any of them, or an Ableton Live set, again: tracks, clips, fades, volume and pan automation, markers, tempo changes and mixer settings carry over. Instrument tracks also go out and come back as MIDI files (`exportMidi`, `importMidi`, `toMidi`, `fromMidi`), and `exportStems` renders every track as a WAV file, lined up for Logic Pro, FL Studio, Ableton Live or any other DAW.

```sh
pnpm add @toneflix/studio-exchange
```

```ts
import { openProject, saveProject } from '@toneflix/studio-exchange';

// 'app' keeps plugins; 'reaper' makes a project REAPER opens; 'dawproject' one Bitwig, Studio One and Cubase open
const { blob, fileName } = await saveProject('app', timeline, engine, { app: { name: 'My app', extension: 'myapp' }, plugins });
const { format, missing } = await openProject(file, timeline, engine, { plugins });
```

`toReaper(state)`, `fromReaper(text)`, `toDawProject(state)`, `fromDawProject(xml)` and `fromAbleton(xml)` work on the project text alone, on servers too. It is one part of Toneflix Studio. Install [`@toneflix/studio`](https://www.npmjs.com/package/@toneflix/studio) to get every part from one import. See [Project files and other DAWs](https://toneflix.github.io/studio/guide/projects) for the full guide.

MIT License.
