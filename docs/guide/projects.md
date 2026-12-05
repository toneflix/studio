# Project files and other DAWs

`@toneflix/studio-exchange` saves a whole session, audio included, and opens it again. It has three formats:

| Format | File | Plugins | Opens in |
| --- | --- | --- | --- |
| Your app's own | `.tfstudio`, or the extension you choose | Kept, with their settings | Your app, or any app built on Toneflix Studio |
| REAPER | `.zip` with an `.rpp` and the audio | Left out | [REAPER](https://www.reaper.fm), on Windows, macOS and Linux, and back in your app |
| DAWproject | `.dawproject` with the audio inside | Left out | [Bitwig Studio](https://www.bitwig.com), [Studio One](https://www.presonus.com), [Cubase](https://www.steinberg.net/cubase/) and other apps that read the open [DAWproject](https://github.com/bitwig/dawproject) format, and back in your app |

Ableton Live sets (`.als`) open too, as described [below](#ableton-live).

Pick the app format to keep working later, and REAPER or DAWproject to finish a song in a desktop studio. The format decides whether plugins go along: desktop studios host VST, AU and CLAP plugins rather than Web Audio Modules, so their projects carry none.

## From the toolbar

The toolbar's **File** menu has:

- **Open project…**, which takes any format back: an app project, a `.dawproject`, a zip with an `.rpp` and its audio, or an `.rpp` picked together with its audio files. It also opens an Ableton Live `.als` picked with its samples.
- **Save as {app} project**, **Save as REAPER project** and **Save as DAWproject**, which download the file.
- **Export stems for any DAW (.zip)**, described [below](#stems-for-any-daw).
- **Export mix (WAV)**.

The `openProject` and `saveProject` items put the same actions on buttons of their own; with more than one format, the save button asks which.

```ts
new StudioToolbar('#toolbar', {
  timeline,
  engine,
  plugins,
  app: {
    name: 'Toneflix Music',
    id: 'toneflix-music',
    version: '2.1',
    description: 'Songs made on Toneflix Music',
    copyright: '© Toneflix',
    url: 'https://toneflix.net',
    extension: 'tfmusic',
  },
  projectName: 'My song',
  // Draw waveforms for the audio of an opened project
  onProjectSource: (id, buffer) => void waveforms.get(`project:${id}`, () => buffer).then((peaks) => timeline.setSource({ id }, peaks)),
  onProjectOpen: ({ format, missing }) => missing.length && alert(`Audio not found: ${missing.join(', ')}`),
});
```

`app` says who is saving. Its name labels your format in the save menu, its extension names the file, and every detail is written into each project: into `project.json` in your format, into REAPER's project notes (View > Project notes), and into a DAWproject's `Application` and `metadata.xml`. Without it the format is called Toneflix Studio and the files end in `.tfstudio`. `projectFormats` picks the formats offered: `['app']` saves straight to one format with no menu, and `['app', 'dawproject']` leaves REAPER out.

## What carries over

| | App format | REAPER | DAWproject |
| --- | --- | --- | --- |
| Tracks: names, colours, volume, pan, mute, solo | Yes | Yes | Yes |
| Clips: position, length, offset, fades | Yes | Yes | Yes |
| Clip gain | Yes | Yes | No; the format has no clip gain |
| Volume and pan automation | Yes | Yes | Yes |
| Markers | Yes | Yes; a REAPER region comes back as a marker at its start | Yes |
| Tempo, meter and their changes | Yes | Yes | Yes; a tempo ramp comes back as steps at its points |
| Master volume and pan | Yes | Yes | Yes |
| Buses, outputs and sends | Yes | No | Yes, as effect tracks |
| Note clips | Yes | Yes, as MIDI items; drums on MIDI channel 10 | Yes, as note clips; drums on MIDI channel 10 |
| Instruments and their samples | Yes | No; a MIDI track comes back on the built-in drums or synth | No; a note track comes back on the built-in drums or synth |
| Plugins on tracks and the master, with their settings | Yes | No | No |
| Who saved it | `app` in `project.json` | Project notes | `Application` and `metadata.xml` |

Plugins are saved by URL with their settings, and load again from that URL when the project opens, so the plugin files must still be reachable. Opening a REAPER project clears the plugins that were loaded.

In REAPER, Bitwig, Studio One or Cubase, give a MIDI or note track a virtual instrument to hear it. Coming back, a track whose notes use channel 10 plays the drum kit and any other MIDI track plays the synth. Note times follow the tempo map both ways.

A DAWproject times the arrangement in beats and each audio clip's content in seconds, so audio keeps its speed when the tempo changes. Audio another app warped (stretched to its tempo) opens at its own speed, starting where the warped clip started. Looped note clips come back with their loop written out. Track groups become buses that their tracks play into.

## Ableton Live

Live has no DAWproject support yet, so Toneflix Studio reads its own sets. Open an `.als` picked together with its samples, or a zip of the set's project folder. Run **File > Collect All and Save** in Live first, so every sample sits in the project folder where Toneflix Studio can find it by name.

| From a Live set | Comes in as |
| --- | --- |
| Audio and MIDI tracks: names, volume, pan, mute (track activator), solo | Tracks; MIDI tracks play the drum kit when they hold a Drum Rack, the synth otherwise |
| Arrangement audio clips: position, length, start, fades, clip gain | Audio clips; warped audio plays at its own speed from where the clip starts |
| Arrangement MIDI clips | Note clips, with a looped clip's loop written out |
| Track volume and pan automation | Automation |
| Tempo, time signature and their automation | Tempo and meter changes; a ramp becomes steps at its points |
| Locators | Markers |
| Return tracks and group tracks, sends and group membership | Buses, sends and outputs |
| Session clips, devices, plugins, clip envelopes, track colours | Left out |

Going the other way, save as a REAPER project or DAWproject for desktop studios, or export MIDI and the mix for Live.

## From code

```ts
import { openProject, saveProject, fromReaper, toReaper, fromDawProject, toDawProject } from '@toneflix/studio';

const { blob, fileName } = await saveProject('app', timeline, engine, { app, name: 'My song', plugins });
const { format, missing } = await openProject(file, timeline, engine, { plugins });

// Or the REAPER project text alone, without audio, on a server or in a worker
const rpp = toReaper(state, { bpm: 120, meter: [4, 4], mixer: engine.mixer.snapshot(), notes: 'Made with Toneflix Music' });
const { state, bpm, meter, mixer, files, notes } = fromReaper(rpp);

// The same for a DAWproject's project.xml and metadata.xml
const { project, metadata } = toDawProject(state, { bpm: 120, meter: [4, 4], mixer: engine.mixer.snapshot(), metadata: { title: 'My song' } });
const opened = fromDawProject(project, metadata);
```

`saveAppProject`, `saveReaperProject` and `saveDawProject` save one format each, and `openReaperProject`, `openDawProject` and `openAbletonSet` open one format only. `fromAbleton(xml)` reads a Live set's XML, which `await gunzip(bytes)` unpacks from an `.als` file. An app project is a zip with `project.json` (a `ProjectManifest`) beside an `audio` folder of WAV files.

`toReaper` and `toDawProject` name each source's file `audio/<source>.wav` unless you pass `file: (source) => path`; `toDawProject` also takes `audio: (source) => ({ channels, sampleRate, duration })` for the file details the format asks for. `fromReaper` and `fromDawProject` give every audio file a source id made from its file name, and `files` maps those ids to the paths in the project. `zip(entries)` and `unzip(bytes)` are there too, for packing your own bundles.

## Stems for any DAW

Logic Pro, FL Studio, Ableton Live and the rest can't open these projects, but every one of them takes stems. **Export stems for any DAW (.zip)** in the File menu renders each track with clips as its own 24-bit WAV file, all from the start of the song to its end, so they line up when they are dropped at the start of the first bar. Each stem keeps its track's volume, pan, automation and plugins, and the buses it plays or sends into, such as a reverb return; master plugins stay off. The zip also has the instrument tracks as a MIDI file, to play them on the DAW's own instruments, and a `Read me.txt` with the tempo, meter, tempo changes and markers, with times and bars.

```ts
import { exportStems } from '@toneflix/studio';

const { blob, fileName } = await exportStems(timeline, engine, {
  name: 'My song',
  plugins,
  tracks: ['vox', 'bass'], // every track with clips when left out
  bitDepth: 24,
  onProgress: (done, total) => (bar.value = done / total),
});
```

## MIDI files

Instrument tracks also go out and come back as Standard MIDI Files (`.mid`), which every DAW and notation app opens. The toolbar's **File** menu has **Export MIDI (.mid)** when there is an instrument track, and **Import MIDI…** when people can add tracks.

Export writes one MIDI track per instrument track with its note clips, drum tracks on channel 10 and the others on channels of their own. The tempo map, meters and markers go into the file's first track. Only the notes a clip plays are written, so the hidden parts of a trimmed clip stay behind, and a clip's gain scales its velocities.

Import adds an instrument track with one note clip for each track and channel in the file, from the playhead. Channel 10 plays the drum kit and the rest play the synth. The notes keep their bars and beats on the project's tempo, so a file made at 90 BPM plays at the project's 120 BPM in step with the rest.

```ts
import { exportMidi, importMidi, fromMidi, toMidi, midiClip } from '@toneflix/studio';

const { blob, fileName } = exportMidi(timeline, { name: 'My song' });
const tracks = await importMidi(file, timeline, { at: timeline.time, synth: { id: wamUrl } });

// Or the bytes alone, for example on a server
const bytes = toMidi(state, { bpm: 120, meter: [4, 4], tracks: ['bass'] });
const { bpm, meter, tempo, markers, parts, duration } = fromMidi(bytes);
const clip = midiClip(parts[0], 'bass', 0, timeline.grid, duration);
```

`fromMidi` times notes in seconds on the file's own tempo map, which comes back as `bpm`, `meter` and `tempo`; pass `{ grid }` to time them on another grid instead. Each part has a `name`, its `channel`, `drums` for channel 10, and its `notes`. Files timed in SMPTE frames are not read.
