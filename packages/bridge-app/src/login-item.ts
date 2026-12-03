import { existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { app } from 'electron';

/**
 * Starts the app when the person logs in. macOS and Windows use the system's login items;
 * Linux desktops read an autostart entry from the XDG autostart folder.
 */
export class LoginItem {
  private readonly desktopFile = join(process.env.XDG_CONFIG_HOME ?? join(homedir(), '.config'), 'autostart', 'toneflix-studio-bridge.desktop');

  get enabled() {
    if (process.platform === 'linux') return existsSync(this.desktopFile);

    return app.getLoginItemSettings().openAtLogin;
  }

  set enabled(on: boolean) {
    if (process.platform !== 'linux') {
      app.setLoginItemSettings({ openAtLogin: on });

      return;
    }

    if (!on) {
      rmSync(this.desktopFile, { force: true });

      return;
    }

    // An AppImage runs from a temporary mount, so start the AppImage file itself
    const command = process.env.APPIMAGE ?? process.execPath;

    mkdirSync(join(this.desktopFile, '..'), { recursive: true });
    writeFileSync(
      this.desktopFile,
      ['[Desktop Entry]', 'Type=Application', 'Name=Toneflix Studio Bridge', `Exec="${command}"`, 'X-GNOME-Autostart-enabled=true', 'Terminal=false', ''].join('\n'),
    );
  }
}
