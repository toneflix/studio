# Toneflix Studio Bridge (tray app)

The [Toneflix Studio](https://toneflix.github.io/studio/) bridge as a desktop app. It runs [`@toneflix/studio-bridge`](../bridge) from the menu bar or system tray, with Ableton Link built in, so musicians can sync the web studio with Link apps and REAPER without a terminal or Node.js. It starts at login, and its menu shows the Link session, the REAPER project and the connected studio pages.

Installers for macOS, Windows and Linux are built by the `Bridge app` workflow and attached to each GitHub release.

```sh
pnpm --filter @toneflix/studio-bridge-app start   # run it from source
pnpm --filter @toneflix/studio-bridge-app dist    # build installers for this system into release/
```

Settings live in `settings.json` in the app's data folder (**Allowed sites > Edit settings…** opens it): `port`, `origins` (sites allowed to connect; the app asks the first time a new site tries), `reaper` (REAPER sync on or off) and `reaperDir` (a portable REAPER's folder).

GPL-2.0-or-later, because it includes Ableton's [Link](https://github.com/Ableton/link) library through the [`abletonlink`](https://www.npmjs.com/package/abletonlink) package. See [COPYING](COPYING).
