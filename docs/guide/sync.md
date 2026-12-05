# Sync with DAWs

Toneflix Studio can play in step with the music software and gear a musician already has. `StudioSync` from `@toneflix/studio-sync` holds every kind of sync in one place, and the toolbar's sync button opens a dialog to set it up.

```ts
import { AudioEngine, StudioSync, StudioTimeline, StudioToolbar } from '@toneflix/studio';

const sync = new StudioSync(engine, {
  // A followed clock's tempo goes to the timeline and the engine
  setTempo: (bpm) => {
    timeline.setGrid({ bpm });
    engine.metronome.grid.set({ bpm });
  },
});

new StudioToolbar('#toolbar', { timeline, engine, sync });
```

The sync button lights up while any sync is on.

## MIDI clock

MIDI clock is the oldest and most widely supported way to keep music software in step. Every desktop DAW (Ableton Live, Logic Pro, FL Studio, Cubase, Bitwig, REAPER…) and most drum machines and synths can send it, follow it, or both. It carries play, stop, the song position and the tempo. It does not carry audio or edits.

The studio uses the browser's Web MIDI support, which Chrome, Edge, Opera and Firefox have. The browser asks the user for MIDI access the first time.

**Send clock** makes the studio the leader: a DAW or device set to follow MIDI clock plays when the studio plays, stops when it stops and jumps when it seeks or loops. Ticks go out 24 to a quarter note at the grid's tempo, tempo changes included, scheduled a little ahead with time stamps so they stay steady.

**Follow clock** makes the studio follow: Start, Continue and Stop from the input drive playback, song position pointers move the playhead, the tempo is read from the ticks, and playback is pulled back in step whenever it drifts more than 30 ms.

To connect a DAW on the same computer, both need a virtual MIDI port:

- **macOS:** open Audio MIDI Setup, show the MIDI Studio, double-click IAC Driver and tick "Device is online".
- **Windows:** install [loopMIDI](https://www.tobias-erichsen.de/software/loopmidi.html) and add a port.
- **Linux:** load `snd-virmidi`, or use any ALSA or JACK virtual port.

Then pick that port in the studio and in the DAW's MIDI sync settings (for example Live's Link/Tempo/MIDI preferences, Logic's MIDI Sync project settings, or FL Studio's MIDI settings with "Send master sync" or "Sync" input).

### Without the dialog

`MidiClockOut` and `MidiClockIn` work on any Web MIDI port, or anything with the same `send` or `midimessage` events:

```ts
import { MidiClockIn, MidiClockOut } from '@toneflix/studio-sync';

const access = await navigator.requestMIDIAccess();
const output = [...access.outputs.values()][0];
const input = [...access.inputs.values()][0];

// Lead: send clock to the output
const out = new MidiClockOut(engine, output, { offset: 0 });

// Or follow: play along with clock from the input
const follow = new MidiClockIn(engine, input, { onTempo: (bpm) => timeline.setGrid({ bpm }) });
follow.on('tempo', ({ bpm }) => console.log(`${bpm} BPM`));

out.destroy();
follow.destroy();
```

`offset` (milliseconds) shifts every message to make up for a slow device or audio interface. `MidiClockIn` also takes `tolerance`, the drift in seconds it allows before pulling playback back in step.

### Starting in step

`AudioEngine.play(from, { at })` starts playback with `from` heard at a given context time, and `engine.clock` tells where the current run of playback began. Sync code uses both to line playback up with another clock; your own code can too.
