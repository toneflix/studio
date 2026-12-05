# @toneflix/studio-sync

Live sync for [Toneflix Studio](https://toneflix.github.io/studio/). Keep play, stop, position and tempo in step with desktop DAWs, drum machines and synths through MIDI clock (as the leader or the follower) and Ableton Link, and edit the same song live in REAPER and the studio.

```sh
pnpm add @toneflix/studio-sync
```

```ts
import { StudioSync } from '@toneflix/studio-sync';

const sync = new StudioSync(engine, { setTempo: (bpm) => timeline.setGrid({ bpm }) });

await sync.enableMidi();
await sync.sendClock(sync.outputs[0].id);   // lead a DAW
await sync.followClock(sync.inputs[0].id);  // or follow one
```

`MidiClockOut` and `MidiClockIn` work on their own with any Web MIDI port. It is one part of Toneflix Studio. Install [`@toneflix/studio`](https://www.npmjs.com/package/@toneflix/studio) to get every part from one import, and use the toolbar's sync button for a ready-made dialog. See [Sync with DAWs](https://toneflix.github.io/studio/guide/sync) for the full guide.

MIT License.
