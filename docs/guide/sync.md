# Sync with DAWs

Toneflix Studio can play in step with the music software and gear a musician already has: over MIDI clock, in an Ableton Link session, and (through a small bridge app) with REAPER. `StudioSync` from `@toneflix/studio-sync` holds every kind of sync in one place, and the toolbar's sync button opens a dialog to set it up.

```ts
import { AudioEngine, StudioSync, StudioTimeline, StudioToolbar } from '@toneflix/studio';

const sync = new StudioSync(engine, {
  // Live REAPER sync edits this timeline; leave it out to keep REAPER sync off
  timeline,
  // Audio that comes from REAPER, for example to draw its waveform
  onSource: (id, buffer) => drawWaveform(id, buffer),
  // A followed tempo goes to the timeline and the engine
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

## The bridge app

A web page can't reach Ableton Link or REAPER on its own: Link talks over the local network with UDP, and REAPER only scripts itself. The Toneflix Studio bridge runs on the musician's computer and links the studio page to both over a WebSocket on `ws://127.0.0.1:47160`. It comes two ways.

### The tray app

For musicians: download the installer for macOS, Windows or Linux from the [releases page](https://github.com/toneflix/studio/releases). It sits in the menu bar or system tray, starts with the computer, and needs no terminal or Node.js. Ableton Link is built in.

Its menu shows whether a studio page is connected, the Link session's tempo and other apps, and the REAPER project it is in step with. From there you can install the REAPER script, turn REAPER sync off, and choose whether it starts at login. The first time a page from any site other than this computer or the docs tries to connect, the app asks whether to allow it and remembers a yes, so a studio built into your own app works without setup. **Allowed sites** lists the sites allowed so far, each with **Remove**, and **Edit settings…** opens its settings file, where `origins` holds those sites and `port` moves the bridge to another port; the bridge restarts when the file is saved.

The installers aren't signed yet. On macOS, right-click the app and choose **Open** the first time; on Windows, choose **More info > Run anyway**.

The tray app is licensed under the GPL-2.0, because it includes Ableton's Link library. The rest of Toneflix Studio stays MIT.

### The command line

For developers, or a computer without a desktop: the same bridge as a Node.js package.

```sh
# With Ableton Link (abletonlink builds Link's C++ library on install)
npm install -g @toneflix/studio-bridge abletonlink
toneflix-bridge

# Or without installing
npx -p @toneflix/studio-bridge -p abletonlink toneflix-bridge
```

The bridge listens only on this computer, and only pages served from `localhost`, `127.0.0.1` and the Toneflix Studio docs may connect without asking. The tray app asks the person about any other site; the command line bridge has no window to ask in, so let your own app's pages in with `--origin`:

```sh
toneflix-bridge --origin https://studio.example.com
```

Other options: `--port` to listen elsewhere (pass the same `url` to the studio), and `--help`.

The `abletonlink` package is not bundled with this package, because Ableton's Link library is licensed under the GPL-2.0. Install it next to the bridge to use Link; without it, the bridge runs and says Link is off.

## Ableton Link

[Link](https://www.ableton.com/link/) keeps tempo, beats and bars in step between apps on the same network: Ableton Live, Bitwig Studio, Traktor, Reason, Serato, Max, and many iOS and Android music apps. Unlike MIDI clock, nobody leads: any app can change the tempo and the others follow.

Join from the sync dialog, or in code:

```ts
sync.setLink(true);
sync.on('change', () => console.log(sync.linkState)); // { bpm, beat, phase, quantum, playing, peers }
```

What is shared:

- **Tempo, both ways.** The session's tempo is set on the grid (through `setTempo`), and changing the studio's tempo changes the session's.
- **Bars.** Playback lines its bars up with the session's phase, checked twice a second and corrected when it is more than 20 ms out. The quantum, the beats bars line up on, is the grid's bar length.
- **Play and stop**, with Start Stop Sync on in the other apps. When the session starts, the studio starts from the bar the playhead is in, on the session's next bar line; pressing play or stop in the studio starts or stops the session.

`LinkSync` does the same work for your own UI, given a `BridgeClient`:

```ts
import { BridgeClient, LinkSync } from '@toneflix/studio-sync';

const bridge = new BridgeClient({ url: 'ws://127.0.0.1:47160' });
const link = new LinkSync(engine, bridge, { setTempo: (bpm) => timeline.setGrid({ bpm }) });
```

## Live REAPER sync

With REAPER, sync goes further than the clock: the session and the project open in REAPER stay in step while both are edited. REAPER is fully scriptable, so the bridge comes with a ReaScript that runs inside it.

What goes both ways, as it changes:

- **Tracks:** name, colour, mute, solo, volume, pan, and volume and pan automation.
- **Audio clips (REAPER items):** track, position, length, offset into the file, gain and fades.
- **Audio:** the studio's audio is saved as WAV files in the sync folder for REAPER to play, and audio recorded or imported in REAPER is read back into the studio, waveform and all.
- **Play, stop and the play position**, and the tempo.

Instrument tracks and note clips stay in the studio, and REAPER's MIDI items and FX stay in REAPER.

### Set it up

1. Start the bridge (see above) and copy the script into REAPER's Scripts folder: choose **Install the REAPER script…** in the tray app's menu, or run

   ```sh
   toneflix-bridge install-reaper
   ```

2. In REAPER, open **Actions > Show action list**, choose **New action > Load ReaScript…**, and pick `Scripts/Toneflix Studio/toneflix-sync.lua`. Run it; it keeps running in the background (run it again to stop). Give it a toolbar button to see whether it is on.
3. In the studio, open the sync dialog and press **Sync with REAPER**, or call `sync.setReaper(true)`.

On connecting, the two sides merge: the studio's audio tracks appear in REAPER and REAPER's tracks appear in the studio. After that, each side applies only what changed on the other since it last heard from it, field by field, and removes only what the other side once had and took away. Edits made at the same moment on both sides don't undo each other. Changes from REAPER land in the studio's undo history as "Edit in REAPER", and changes from the studio land in REAPER's as "Toneflix Studio sync".

The bridge and the script pass messages through files in `toneflix-sync` inside REAPER's resource folder. For a portable REAPER install, pass its folder to the bridge with `--reaper-dir`, or set `reaperDir` in the tray app's settings. The bridge serves pages only the audio files REAPER's project uses.

### In code

`ReaperSync` does the same work for your own UI:

```ts
import { BridgeClient, ReaperSync } from '@toneflix/studio-sync';

const reaper = new ReaperSync(timeline, engine, new BridgeClient(), { onSource: drawWaveform });

reaper.on('change', ({ connected }) => console.log(connected ? `In step with ${reaper.project}` : 'Waiting for REAPER'));
```

`reaperStateOf` and `applyReaperState` are the pure halves: what a session looks like to REAPER, and how a project from REAPER is merged into a session.
