# @toneflix/studio-bridge

The bridge app for [Toneflix Studio](https://toneflix.github.io/studio/). A web page can't reach Ableton Link or REAPER on its own, so this small Node.js app runs on the musician's computer and links the studio page to them over a WebSocket on `ws://127.0.0.1:47160`.

```sh
npm install -g @toneflix/studio-bridge abletonlink
toneflix-bridge
```

Or run it without installing: `npx -p @toneflix/studio-bridge -p abletonlink toneflix-bridge`.

Musicians who'd rather not use a terminal can install the Toneflix Studio Bridge tray app from the [releases page](https://github.com/toneflix/studio/releases) instead. It runs this bridge with Link built in and starts with the computer.

For live REAPER sync, copy the script into REAPER and load it from the Actions list (Load ReaScript):

```sh
toneflix-bridge install-reaper
```

Only pages from `localhost`, `127.0.0.1`, the Toneflix Studio docs and [Toneflix Music](https://music.toneflix.net) may connect; add your app with `--origin https://studio.example.com`. See `--help` for the rest.

Ableton Link comes from the [`abletonlink`](https://www.npmjs.com/package/abletonlink) package, installed next to the bridge. It isn't bundled because Link is licensed under the GPL-2.0; without it the bridge runs and reports Link as off.

The studio side is `StudioSync` (or `LinkSync` and `BridgeClient`) in [`@toneflix/studio-sync`](https://www.npmjs.com/package/@toneflix/studio-sync). See [Sync with DAWs](https://toneflix.github.io/studio/guide/sync) for the full guide.

MIT License.
