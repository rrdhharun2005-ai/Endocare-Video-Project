// EndoCare starts here. LosslessCut's own editor window is not part of this build.
import { join } from 'node:path';
import type { BrowserWindow } from 'electron';
import { app, dialog, session } from 'electron';

import type { EndoCareEvents } from '../../common/endocare/types.ts';
import { findMedia, recoverRecordings, registerIpc } from './ipc.ts';
import { createMedia } from './media.ts';
import { handleScheme, registerScheme } from './protocol.ts';
import { createRecorder } from './recorder.ts';
import type { Emit } from './services.ts';
import { createStore } from './store.ts';
import { createWindow, lockDown } from './window.ts';

let window: BrowserWindow | null = null;

function reportError(error: unknown) {
  // Messages and stacks only: no patient details, no arguments.
  console.error(error instanceof Error ? error.stack : 'Unknown error');
}

const emit: Emit = (event, payload: EndoCareEvents[keyof EndoCareEvents]) => {
  if (window != null && !window.isDestroyed()) window.webContents.send(`endocare:on:${event}`, payload);
};

async function start() {
  await app.whenReady();
  lockDown(session.defaultSession);

  const store = await createStore({ settingsFile: join(app.getPath('userData'), 'settings.json'), defaultRoot: join(app.getPath('videos'), 'EndoCare') });
  const media = createMedia({ cacheDir: join(app.getPath('userData'), 'posters') });
  const recorder = createRecorder({ emit, media });

  handleScheme(session.defaultSession, (caseId, kind, itemId) => findMedia({ store, media }, caseId, kind, itemId));
  registerIpc({ window: () => window, store, media, recorder, emit, reportError });

  await recoverRecordings({ store, recorder, reportError }).catch(reportError);
  window = createWindow();
  window.on('close', (event) => {
    if (window == null || recorder.status() == null) return;
    const choice = dialog.showMessageBoxSync(window, {
      type: 'question', buttons: ['Keep recording', 'Stop and close'], defaultId: 0, cancelId: 0, message: 'A recording is running.', detail: 'Closing stops it. Everything recorded so far is kept.',
    });
    if (choice === 0) event.preventDefault();
  });
  window.on('closed', () => { window = null; });

  let disposed = false;
  app.on('before-quit', (event) => {
    if (disposed) return;
    event.preventDefault();
    recorder.dispose().catch(reportError).finally(() => { disposed = true; app.quit(); });
  });
}

process.on('unhandledRejection', reportError);
registerScheme();
// Same id as the installer's, so the taskbar shows our icon and name
app.setAppUserModelId('care.endocare.app');
app.enableSandbox();
app.on('window-all-closed', () => app.quit());

// Someone who can start the packaged app with a debugging port could read every case through it.
const debugged = app.isPackaged && ['remote-debugging-port', 'remote-debugging-pipe', 'inspect', 'inspect-brk'].some((name) => app.commandLine.hasSwitch(name));
if (debugged || !app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (window?.isMinimized()) window.restore();
    window?.focus();
  });
  // Not a top-level await: Electron is only ready once this file has finished loading.
  // eslint-disable-next-line unicorn/prefer-top-level-await
  start().catch((error: unknown) => {
    reportError(error);
    dialog.showErrorBox('EndoCare could not start', error instanceof Error ? error.message : 'Unknown error');
    app.exit(1);
  });
}
