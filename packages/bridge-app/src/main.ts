import { watch } from 'node:fs';
import { join } from 'node:path';
import { Bridge, installReaperScript, LinkModule, ReaperModule, reaperResourcePath } from '@toneflix/studio-bridge';
import { app, dialog, Menu, nativeImage, shell, Tray, type MenuItemConstructorOptions } from 'electron';
import { LoginItem } from './login-item.ts';
import { SettingsFile } from './settings.ts';

const GUIDE = 'https://toneflix.github.io/studio/guide/sync';

/**
 * The bridge as a tray app: it runs the bridge in the background, shows how Link and
 * REAPER are doing in its menu, and starts with the computer.
 */
class BridgeApp {
  private readonly settings = new SettingsFile(join(app.getPath('userData'), 'settings.json'));
  private readonly loginItem = new LoginItem();
  private readonly lines: string[] = [];
  private tray: Tray | null = null;
  private bridge: Bridge | null = null;
  private link: LinkModule | null = null;
  private reaper: ReaperModule | null = null;
  private problem: string | null = null;
  private shownMenu = '';

  async start() {
    if (!this.settings.value.setUp) {
      this.loginItem.enabled = true;
      this.settings.update({ setUp: true });
    }

    this.tray = new Tray(this.icon());
    this.tray.setToolTip('Toneflix Studio bridge');
    this.tray.on('click', () => this.tray?.popUpContextMenu());

    await this.run();
    setInterval(() => this.refresh(), 1000);
    this.watchSettings();
  }

  async stop() {
    await this.bridge?.close();
    this.bridge = null;
  }

  /** Starts the bridge with the current settings, stopping one that runs. */
  private async run() {
    await this.stop();

    const { port, origins, reaper, reaperDir } = this.settings.value;
    const log = (line: string) => this.log(line);

    this.link = new LinkModule(undefined, log);
    this.reaper = reaper ? new ReaperModule({ dir: join(reaperDir ?? reaperResourcePath(), 'toneflix-sync'), log }) : null;
    this.problem = null;

    try {
      this.bridge = await Bridge.start({
        port,
        origins,
        ask: (origin) => this.allow(origin),
        modules: this.reaper ? [this.link, this.reaper] : [this.link],
        version: app.getVersion(),
        log,
      });
      this.log(`Listening on ws://127.0.0.1:${this.bridge.port}`);
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code;

      this.link.close();
      this.reaper?.close();
      this.problem = code === 'EADDRINUSE' ? `Port ${port} is in use. Is the bridge already running?` : String((error as Error).message);
      this.log(this.problem);
    }

    this.refresh();
  }

  private log(line: string) {
    this.lines.push(`${new Date().toLocaleTimeString()}  ${line}`);
    if (this.lines.length > 8) this.lines.shift();
  }

  /** Redraws the menu when what it shows has changed, so an open menu isn't closed every second. */
  private refresh() {
    const items = this.menu();
    const key = JSON.stringify(items, (name, value) => (name === 'click' ? undefined : value));

    if (!this.tray || key === this.shownMenu) return;

    this.shownMenu = key;
    this.tray.setContextMenu(Menu.buildFromTemplate(items));
    this.tray.setToolTip(`Toneflix Studio bridge: ${this.problem ?? this.linkLine()}`);
  }

  private menu(): MenuItemConstructorOptions[] {
    const note = (label: string): MenuItemConstructorOptions => ({ label, enabled: false });
    const { reaper, origins } = this.settings.value;

    return [
      note(`Toneflix Studio bridge ${app.getVersion()}`),
      ...(this.problem
        ? [note(this.problem), { label: 'Try again', click: () => void this.run() }]
        : [note(`Running on port ${this.bridge?.port}`), note(this.pagesLine())]),
      { type: 'separator' },
      note(this.linkLine()),
      note(this.reaperLine()),
      { type: 'separator' },
      { label: 'Sync with REAPER', type: 'checkbox', checked: reaper, click: (item) => this.change({ reaper: item.checked }) },
      { label: 'Install the REAPER script…', enabled: reaper, click: () => void this.installReaper() },
      {
        label: 'Allowed sites',
        submenu: [
          note('Localhost and the Toneflix Studio docs'),
          ...origins.map((origin) => ({
            label: origin,
            submenu: [{ label: 'Remove', click: () => this.change({ origins: origins.filter((other) => other !== origin) }) }],
          })),
          { type: 'separator' },
          { label: 'Edit settings…', click: () => void shell.openPath(this.settings.path) },
        ],
      },
      { label: 'Recent activity', submenu: this.lines.length ? this.lines.map(note) : [note('Nothing yet')] },
      { type: 'separator' },
      { label: 'Start at login', type: 'checkbox', checked: this.loginItem.enabled, click: (item) => (this.loginItem.enabled = item.checked) },
      { label: 'Sync guide', click: () => void shell.openExternal(GUIDE) },
      { label: 'Quit', role: 'quit' },
    ];
  }

  private pagesLine() {
    const pages = this.bridge?.clients ?? 0;

    return !pages ? 'No studio pages connected' : pages === 1 ? '1 studio page connected' : `${pages} studio pages connected`;
  }

  private linkLine() {
    if (!this.link?.availability.available) return 'Ableton Link: not available';

    const { joined, peers, bpm, playing } = this.link.status;
    if (!joined) return 'Ableton Link: off until a page joins';

    const apps = !peers ? 'no other apps' : peers === 1 ? '1 other app' : `${peers} other apps`;

    return `Ableton Link: ${bpm === null ? '' : `${bpm.toFixed(1)} BPM, ${playing ? 'playing' : 'stopped'}, `}${apps}`;
  }

  private reaperLine() {
    if (!this.reaper) return 'REAPER: off';

    const { connected, project, pages } = this.reaper.status;
    if (!connected) return 'REAPER: waiting for the sync script';

    return `REAPER: ${project || 'untitled project'}${pages ? ', in step' : ', no page syncing'}`;
  }

  private change(changes: Parameters<SettingsFile['update']>[0]) {
    this.settings.update(changes);
    void this.run();
  }

  /** Ask whether a site may use the bridge, and remember a yes in the settings. */
  private async allow(origin: string) {
    app.focus({ steal: true });

    const { response } = await dialog.showMessageBox({
      type: 'question',
      message: `Let ${origin} use the Toneflix Studio bridge?`,
      detail: 'It will be able to join Ableton Link with your other music apps and edit the project open in REAPER. Only allow sites you trust.',
      buttons: ['Allow', "Don't allow"],
      defaultId: 1,
      cancelId: 1,
    });
    const allowed = response === 0;

    this.log(`${allowed ? 'Allowed' : 'Turned away'} ${origin}`);
    if (allowed && !this.settings.value.origins.includes(origin)) this.settings.update({ origins: [...this.settings.value.origins, origin] });
    this.refresh();

    return allowed;
  }

  private async installReaper() {
    try {
      const target = installReaperScript(this.settings.value.reaperDir ?? reaperResourcePath(), join(app.getAppPath(), 'reaper', 'toneflix-sync.lua'));
      const { response } = await dialog.showMessageBox({
        type: 'info',
        message: 'The REAPER sync script is installed',
        detail: `In REAPER, open Actions > Show action list > New action > Load ReaScript, and pick:\n\n${target}\n\nRun it from the Actions list whenever you want to sync.`,
        buttons: ['OK', 'Show the file'],
      });

      if (response === 1) shell.showItemInFolder(target);
    } catch (error) {
      dialog.showErrorBox('Could not install the REAPER script', error instanceof Error ? error.message : String(error));
    }
  }

  /** Restarts the bridge when the settings file is edited by hand. */
  private watchSettings() {
    let timer: ReturnType<typeof setTimeout> | undefined;

    watch(this.settings.path, () => {
      clearTimeout(timer);
      timer = setTimeout(() => this.settings.reload() && void this.run(), 300);
    });
  }

  private icon() {
    const name = process.platform === 'darwin' ? 'trayTemplate.png' : 'tray.png';
    const image = nativeImage.createFromPath(join(app.getAppPath(), 'assets', name));

    if (process.platform === 'darwin') image.setTemplateImage(true);

    return image;
  }
}

if (!app.requestSingleInstanceLock()) app.quit();
else {
  const bridgeApp = new BridgeApp();

  app.dock?.hide();
  // A tray app keeps running with no windows open
  app.on('window-all-closed', () => undefined);
  app.on('before-quit', () => void bridgeApp.stop());
  void app.whenReady().then(() => bridgeApp.start());
}
