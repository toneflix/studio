# Toolbar and track controls

`@toneflix/studio-controls` has ready-made controls drawn with [Lucide](https://lucide.dev) icons: a toolbar for playback and editing with a transport display and output meter, and track headers with mute, solo, volume and a level meter. The icons are built in, so there's nothing extra to install, and you can replace any of them.

## Toolbar

```ts
import { AudioEngine, StudioTimeline, StudioToolbar, linkPlayback } from '@toneflix/studio';

const engine = new AudioEngine();
const timeline = new StudioTimeline('#editor');

new StudioToolbar('#toolbar', { timeline, engine });
linkPlayback(timeline, engine);
```

The default toolbar has a File menu, the browser button beside it, play, stop, loop and metronome, the transport display, split, duplicate, delete, undo, redo, zoom, fit, snap, the mixer, sync, the output meter and info. The File menu opens and saves a [project](./projects), in your app's format, REAPER's or DAWproject, and exports the mix as a WAV file (or calls `onSave`). `openProject`, `saveProject` and `export` are also items of their own, for toolbars that want them as buttons. Undo, redo, split, duplicate and delete are disabled when there's nothing to do. Play turns into pause while playing. Given a `StudioSync` as `sync`, the sync button opens a dialog to [sync with DAWs](./sync) and stays lit while sync is on; `syncLabels` changes its text.

Pick the buttons and their order with `items`. `'|'` adds a divider:

```ts
new StudioToolbar('#toolbar', {
  timeline,
  engine,
  items: ['play', 'stop', '|', 'split', 'undo', 'redo'],
});
```

Without an `engine`, the playback buttons and the meter are left out.

### On phones

A full toolbar doesn't fit on a phone. With `compact`, the toolbar keeps a few items on the bar when the screen is narrower than 640 pixels, and moves the rest into a **More** (⋯) menu. Its buttons grow to 40 pixels there, for fingers.

```ts
new StudioToolbar('#toolbar', {
  timeline,
  engine,
  compact: { width: 640, keep: ['file', 'browser', 'play', 'stop', 'record'] },
});
```

`compact: true` keeps the defaults shown above (`COMPACT_KEEP`). `keep` takes item names and your actions' ids. The More menu lists every tucked button by its label, with a ✓ on those switched on, and the snap picker as a submenu; the transport display and output meter are left out while compact. Put `'more'` in `items` to place the More button; it goes last otherwise. `toolbar.compacted` says whether the toolbar is compact now.

### Record

Given a `recorder`, the toolbar gets a red record button after stop, and `trackStrip(engine, { recorder })` adds an R button to each track that arms it. See [Recording](./recording). Given `notes`, a `NoteRecorder`, recording an instrument track records the notes played on the `keys` instead; see [Keys and MIDI](./instruments#keys-and-midi). The `keys` item is a button that shows and hides the keys; it isn't in the default items.

```ts
const recorder = new Recorder(engine);

new StudioToolbar('#toolbar', { timeline, engine, recorder });
new StudioTimeline('#editor', { renderHeader: trackStrip(engine, { recorder }) });
```

### Transport display

The `display` item shows where the playhead is in bars, beats and sixteenths (`3.2.1`) and in minutes and seconds, with the tempo and time signature beside them. Type a new tempo or pick a time signature there to change the timeline's grid and the metronome together.

### Session info

The `info` item opens a dialog with the number of tracks, clips and selected clips, the playhead, the length, the tempo and the time signature. It stays up to date while open. Add your own rows, or replace them, with `info`:

```ts
new StudioToolbar('#toolbar', {
  timeline,
  engine,
  info: (rows) => [...rows, ['Project', song.title]],
});
```

Open it from your own UI with `toolbar.showInfo()`.

### Output meter

The `meter` item shows the master output level for the left and right sides, from -60 dB to 0 dB. It only does work while something plays.

Each button's name is its tooltip and is read by screen readers. Change them with `labels`, for example to translate them:

```ts
new StudioToolbar('#toolbar', { timeline, engine, labels: { play: 'Lecture', pause: 'Pause' } });
```

Loop repeats the selected range, or four bars from the playhead when nothing is selected. Export mixes the timeline and downloads it as `mix.wav`. Set `exportName` to change the file name.

## Your own buttons

Add buttons with `actions`. Each one names the item it goes `before` or `after`, or goes at the end. You can also put its `id` in `items`:

```ts
const toolbar = new StudioToolbar('#toolbar', {
  timeline,
  engine,
  actions: [
    {
      id: 'share',
      label: 'Share',
      icon: '<circle cx="18" cy="5" r="3"/><circle cx="6" cy="12" r="3"/><circle cx="18" cy="19" r="3"/>',
      after: 'export',
      onClick: ({ timeline }) => share(timeline.state),
    },
  ],
});

const remove = toolbar.addAction({ id: 'publish', label: 'Publish', icon: publishSvg, before: 'info', onClick: publish });
```

`onClick` gets the timeline, the engine, the toolbar, `mix()` (the mix as a WAV `Blob`) and `download()`. While a returned promise runs, the button is disabled so it can't start twice. Give an action `pressed` or `disabled` functions to show its state; they're read whenever the toolbar refreshes.

## Saving

Pass `onSave` to turn the export button into Save. It's called instead of downloading, for example to upload the mix or store the project, and the button waits until it finishes:

```ts
new StudioToolbar('#toolbar', {
  timeline,
  engine,
  onSave: async ({ timeline, mix }) => {
    await api.saveProject(timeline.state);
    await api.uploadMix(await mix());
  },
});
```

The save button shows even without an engine; `mix()` needs one.

## Track strips

`trackStrip` fills each track header with a tab in the track's colour, its name, M (mute) and S (solo) buttons, a volume slider and a level meter. Double-click or double-tap the slider to set it back to full volume. Set `meter: false` to leave the meter out.

Drag the bottom edge of a track to make it taller or shorter, and double-click the edge to give it the default height again. Short tracks hide the volume slider.

```ts
const timeline = new StudioTimeline('#editor', {
  headerWidth: 180,
  renderHeader: trackStrip(engine),
});
```

## Mixer

`StudioMixer` is a mixing desk view: a channel strip for each track with sends, a pan knob, M and S, a fader with a dB scale and readout, a level meter, its output and the track's name in its colour. Bus strips follow the tracks, and a master strip sits at the end. Strips follow the timeline as tracks are added, renamed or moved, and stay in step with the track headers.

```ts
import { StudioMixer } from '@toneflix/studio';

const mixer = new StudioMixer('#editor', { timeline, engine, hidden: true });

new StudioToolbar('#toolbar', { timeline, engine, mixer });
```

The mixer slides up over the bottom of the element you give it, usually the timeline's, so opening it doesn't move anything else on the page. Pass `docked: true` to place it in the page flow instead, for example in a panel of your own.

Given a `mixer`, the toolbar gets a mixer button that shows and hides it. You can also call `mixer.show()`, `hide()` and `toggle()`, and listen for `toggle`. The header's expand button makes the mixer fill the element, like a mixer window, and back; call `setExpanded(true)` or listen for `expand` to do the same from your app.

| Control | |
| --- | --- |
| Fader | Drag, click or use the arrow keys. Double-click or double-tap for 0 dB. The top is +6 dB; set `maxVolume` to change it |
| Pan knob | Drag up or down, or use the arrow keys. Double-click or double-tap to centre it |
| Send | Drag sideways or use the arrow keys for the level. Click or tap for pre or post fader, 0 dB and remove. A dashed send is pre-fader |
| Send + | Sends the channel to a bus, or to a new one |
| Output (→) | Where the channel plays: the master, a bus, or a new bus |
| Bus name | Click for rename and remove; double-click to rename |

### Buses and sends

**Add bus** in the header adds a bus strip in the next of `busColors`. Point tracks' outputs at a bus to group them, like a drum bus, or send copies of several tracks to one with its own plugins, like a reverb return. Buses can play and send into other buses; routes that would loop back aren't offered. Pass `buses: false` to leave buses, sends and outputs out of the view.

Given a `PluginRack` as `plugins`, each strip gets insert slots for plugins above the pan knob, and `catalog` lists the plugins its + button offers. See [Plugins](./plugins).

Set `--tfs-mixer-height` (440px) to size it, `--tfs-channel-width` (84px) for the strips, `--tfs-inserts-height` (60px) for the insert slots and `--tfs-sends-height` (40px) for the sends.

## Custom icons

Pass `icons` to swap individual icons. An icon can be SVG markup, either a whole `<svg>` or only the shapes drawn in a 24×24 box, or a function that returns an element:

```ts
new StudioToolbar('#toolbar', {
  timeline,
  engine,
  icons: {
    play: '<svg viewBox="0 0 16 16"><path d="M4 2l10 6-10 6z" fill="currentColor"/></svg>',
    loop: () => {
      const icon = document.createElement('i');
      icon.className = 'fa-solid fa-repeat';
      return icon;
    },
  },
});

trackStrip(engine, { icons: { mute: myMuteIcon } });
```

To change icons everywhere at once, call `setDefaultIcons` before making any controls:

```ts
import { setDefaultIcons } from '@toneflix/studio';

setDefaultIcons({ play: playSvg, pause: pauseSvg, stop: stopSvg });
```

Mute and solo show the letters M and S unless you give them icons. The arm button always shows R.

Icon names: `play`, `pause`, `stop`, `record`, `loop`, `metronome`, `split`, `duplicate`, `delete`, `undo`, `redo`, `zoomIn`, `zoomOut`, `fit`, `snap`, `export`, `mute`, `solo`, `info`, `save`, `close`, `mixer`, `saveProject`, `openProject`, `browser`, `chevron` (beside File), `plugin` and `add` (in the browser and mixer), `expand` and `collapse` (in the mixer), and `sync`. Icons use `currentColor`, so they take the button's text colour. Play, pause, stop and record are solid shapes; the rest are outlines.

## Styling

Set these CSS variables on the toolbar or any parent of it:

| Variable | Default | |
| --- | --- | --- |
| `--tfs-toolbar-bg` | `#18181b` | Toolbar background |
| `--tfs-toolbar-text` | `#e8e8ea` | Icon colour |
| `--tfs-toolbar-hover` | `rgba(255,255,255,.08)` | Button hover |
| `--tfs-toolbar-line` | `rgba(255,255,255,.1)` | Dividers |
| `--tfs-toolbar-active` | `#03bfff` | Play, and buttons that are on |
| `--tfs-toolbar-active-text` | `#03141c` | Icons on the active colour |
| `--tfs-toolbar-size` | `32px` | Button size |
| `--tfs-mute` / `--tfs-solo` | `#f5b53d` / `#03bfff` | Mute and solo when on |
| `--tfs-record` | `#ff4d5e` | The record button, and armed tracks |
| `--tfs-meter-off` | `rgba(255,255,255,.07)` | Unlit part of the meters |
| `--tfs-display-bg` | `#0b0d10` | Transport display background |
| `--tfs-display-text` / `--tfs-display-muted` | `#e8e8ea` / `#7d8590` | Display numbers and captions |

Buttons have the class `tfs-tool` and a `data-tool` attribute with their name, for more specific styling.
