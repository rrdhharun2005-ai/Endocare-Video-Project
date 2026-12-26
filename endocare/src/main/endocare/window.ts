// The one window. It has no Node, no network, no file access; it can only call the methods in the preload.
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Session } from 'electron';
import { app, BrowserWindow, Menu } from 'electron';

import { pageUrl, scheme } from '../../common/endocare/types.ts';

export function lockDown(session: Session) {
  session.setPermissionRequestHandler((_contents, _permission, callback) => callback(false));
  session.setPermissionCheckHandler(() => false);
  session.setDevicePermissionHandler(() => false);
  session.on('will-download', (event) => event.preventDefault());
  session.webRequest.onBeforeRequest(({ url }, callback) => {
    const allowed = url.startsWith(`${scheme}://`) || url.startsWith('blob:') || (!app.isPackaged && url.startsWith('devtools://'));
    callback({ cancel: !allowed });
  });
}

export function createWindow() {
  const window = new BrowserWindow({
    width: 1360,
    height: 860,
    minWidth: 960,
    minHeight: 640,
    show: false,
    title: 'EndoCare',
    // Installed, the icon comes from EndoCare.exe
    ...(!app.isPackaged && { icon: join(app.getAppPath(), 'script/endocare/icon.png') }),
    backgroundColor: '#ffffff',
    titleBarStyle: 'hidden',
    titleBarOverlay: { color: '#ffffff', symbolColor: '#6e6e73', height: 44 },
    webPreferences: {
      preload: fileURLToPath(new URL('../preload/endocare.cjs', import.meta.url)),
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
      webSecurity: true,
      webviewTag: false,
      navigateOnDragDrop: false,
      spellcheck: false,
      // Playback and live pictures must keep time while another window is in front.
      backgroundThrottling: false,
      devTools: !app.isPackaged,
    },
  });

  const { webContents } = window;
  webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  webContents.on('will-navigate', (event) => event.preventDefault());
  webContents.on('will-redirect', (event) => event.preventDefault());
  webContents.on('will-attach-webview', (event) => event.preventDefault());

  Menu.setApplicationMenu(null);
  window.once('ready-to-show', () => window.show());
  window.loadURL(pageUrl);
  return window;
}
