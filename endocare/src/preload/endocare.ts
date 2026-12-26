// Runs sandboxed. Puts a fixed list of calls on window.endocare and nothing else.
import type * as Electron from 'electron';

import type { EndoCareApi, EndoCareBridge, EndoCareEvents } from '../common/endocare/types.ts';
import { events, methods } from '../common/endocare/types.ts';

// eslint-disable-next-line @typescript-eslint/no-require-imports
const { contextBridge, ipcRenderer, webUtils } = require('electron') as typeof Electron;

async function call(channel: string, ...args: unknown[]): Promise<unknown> {
  const answer = await ipcRenderer.invoke(`endocare:${channel}`, ...args) as { ok: true, value: unknown } | { ok: false, message: string };
  if (!answer.ok) throw new Error(answer.message);
  return answer.value;
}

const api = Object.fromEntries(methods.map((method) => [method, (...args: unknown[]) => call(method, ...args)])) as unknown as EndoCareApi;

const bridge: EndoCareBridge = {
  ...api,
  pickDropped: (files) => call('pickDropped', files.map((file) => webUtils.getPathForFile(file)).filter((path) => path !== '')) as ReturnType<EndoCareBridge['pickDropped']>,
  on: (event, listener) => {
    if (!events.includes(event)) throw new Error('Unknown event');
    const handler = (_event: unknown, payload: EndoCareEvents[typeof event]) => listener(payload);
    ipcRenderer.on(`endocare:on:${event}`, handler);
    return () => { ipcRenderer.off(`endocare:on:${event}`, handler); };
  },
};

contextBridge.exposeInMainWorld('endocare', bridge);
