// Builds EndoCare, starts it with a throwaway profile and storage folder, and hands a script a `page` to drive.
//   node script/endocare/drive.ts --out out-me --shots shots [--size 1360x860] [--no-build] [--keep] steps.mjs
// steps.mjs: export default async ({ page, dir, samples }) => { ... }
import { spawn, spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { once } from 'node:events';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { setTimeout as pause } from 'node:timers/promises';
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    out: { type: 'string', default: 'out' },
    shots: { type: 'string', default: 'shots' },
    size: { type: 'string', default: '1360x860' },
    'no-build': { type: 'boolean', default: false },
    keep: { type: 'boolean', default: false },
  },
});
const steps = positionals[0];
if (steps == null) throw new Error('Give a steps file');
const project = resolve(import.meta.dirname, '../..');
const samplesFolder = resolve(project, '../samples');

if (!values['no-build']) {
  const built = spawnSync(process.execPath, ['node_modules/electron-vite/bin/electron-vite.js', 'build', '-c', 'endocare.vite.config.ts', '--logLevel', 'warn'], {
    cwd: project, env: { ...process.env, ENDOCARE_OUT: values.out }, stdio: 'inherit',
  });
  if (built.status !== 0) throw new Error('The build failed');
}

const dir = await mkdtemp(join(tmpdir(), 'endocare-'));
const profile = join(dir, 'profile');
const storage = join(dir, 'storage');
await Promise.all([mkdir(profile), mkdir(storage), mkdir(values.shots, { recursive: true })]);
await writeFile(join(profile, 'settings.json'), JSON.stringify({
  storageRoot: storage,
  departments: [{ id: randomUUID(), name: 'Endoscopy', channels: ['Endoscopy', 'Ultrasound', 'Vitals', 'Room'].map((name, i) => ({ id: randomUUID(), name, device: `simulated:${i + 1}` })) }],
  idle: { minSeconds: 20, marginSeconds: 5 },
}));

const app = spawn(join(project, 'node_modules/electron/dist/electron.exe'), [join(project, values.out, 'main/endocare.js'), `--user-data-dir=${profile}`, '--remote-debugging-port=0'], {
  cwd: project, stdio: ['ignore', 'inherit', 'pipe'],
});
const exited = once(app, 'exit');
app.stderr.on('data', (chunk: Buffer) => { if (!/DevTools listening/u.test(String(chunk))) process.stderr.write(chunk); });

async function findPage() {
  for (let i = 0; i < 100; i += 1) {
    try {
      const [port] = (await readFile(join(profile, 'DevToolsActivePort'), 'utf8')).split('\n', 1);
      const targets = await (await fetch(`http://127.0.0.1:${port}/json`)).json() as { type: string, url: string, webSocketDebuggerUrl: string }[];
      const target = targets.find(({ type, url }) => type === 'page' && url.startsWith('endocare://'));
      if (target != null) return target.webSocketDebuggerUrl;
    } catch { /* not up yet */ }
    await pause(100);
  }
  throw new Error('The window never opened');
}

function report(method: string | undefined, { exceptionDetails, entry, args }: Record<string, any>) {
  switch (method) {
    case 'Runtime.exceptionThrown': { console.log('[page error]', exceptionDetails.exception?.description ?? exceptionDetails.text); break; }
    case 'Log.entryAdded': { console.log(`[${entry.level}]`, entry.text, entry.url ?? ''); break; }
    case 'Runtime.consoleAPICalled': { console.log('[console]', ...args.map((arg: { value?: unknown, description?: string }) => arg.value ?? arg.description)); break; }
    default:
  }
}

async function connect() {
  const socket = new WebSocket(await findPage());
  await once(socket, 'open');
  const waiting = new Map<number, { done: (value: Record<string, unknown>) => void, fail: (error: Error) => void }>();
  let last = 0;
  socket.addEventListener('message', ({ data }) => {
    const message = JSON.parse(String(data)) as { id?: number, result?: Record<string, unknown>, error?: { message: string }, method?: string, params?: Record<string, any> };
    if (message.id != null) {
      const call = waiting.get(message.id);
      waiting.delete(message.id);
      if (message.error == null) call?.done(message.result ?? {});
      else call?.fail(new Error(message.error.message));
    } else {
      report(message.method, message.params ?? {});
    }
  });
  return (method: string, params: Record<string, unknown> = {}) => new Promise<Record<string, any>>((resolveCall, rejectCall) => {
    last += 1;
    waiting.set(last, { done: resolveCall, fail: rejectCall });
    socket.send(JSON.stringify({ id: last, method, params }));
  });
}

const send = await connect();
await Promise.all([send('Runtime.enable'), send('Log.enable'), send('Page.enable'), send('DOM.enable')]);
const resize = async (width: number, height: number) => { await send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false }); };
const [width = 1360, height = 860] = values.size.split('x').map(Number);
await resize(width, height);

/** Runs a function, or an expression, in the page and returns its JSON value. */
async function evaluate(code: string | ((...args: any[]) => unknown), ...args: unknown[]) {
  const expression = typeof code === 'string' ? code : `(${code.toString()})(...${JSON.stringify(args)})`;
  const { result, exceptionDetails } = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true, userGesture: true, allowUnsafeEvalBlockedByCSP: false });
  if (exceptionDetails != null) throw new Error(exceptionDetails.exception?.description ?? exceptionDetails.text);
  return result.value;
}

// A target is a CSS selector, or `text=Label` for the smallest visible control with that text or label.
const locate = (target: string) => {
  const label = target.startsWith('text=') ? target.slice(5) : null;
  const candidates = [...document.querySelectorAll<HTMLElement>(label == null ? target : 'button, a, input, select, [role=button], [role=radio], [role=option], [role=menuitem], label, summary')];
  const top = [...document.querySelectorAll('dialog[open]')].at(-1);
  const shown = candidates.filter((element) => element.getClientRects().length > 0 && (label == null || element.textContent?.trim() === label || element.getAttribute('aria-label') === label));
  const element = shown.find((candidate) => top?.contains(candidate)) ?? shown[0];
  if (element == null) return null;
  element.scrollIntoView({ block: 'nearest' });
  const box = element.getBoundingClientRect();
  return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
};

const keys: Record<string, [code: string, keyCode: number, text?: string]> = {
  Enter: ['Enter', 13, '\r'],
  Escape: ['Escape', 27],
  Tab: ['Tab', 9],
  Space: ['Space', 32, ' '],
  Delete: ['Delete', 46],
  Backspace: ['Backspace', 8],
  ArrowLeft: ['ArrowLeft', 37],
  ArrowUp: ['ArrowUp', 38],
  ArrowRight: ['ArrowRight', 39],
  ArrowDown: ['ArrowDown', 40],
  Home: ['Home', 36],
  End: ['End', 35],
  F9: ['F9', 120],
  PageDown: ['PageDown', 34],
};

const page = {
  send,
  resize,
  pause,
  eval: evaluate,
  async wait(target: string, timeout = 10_000) {
    for (const end = Date.now() + timeout; Date.now() < end; await pause(50)) {
      const point = await evaluate(locate, target);
      if (point != null) return point as { x: number, y: number };
    }
    await page.shot('timeout');
    throw new Error(`Never appeared: ${target}`);
  },
  async mouse(type: 'mousePressed' | 'mouseReleased' | 'mouseMoved', x: number, y: number, extra = {}) {
    await send('Input.dispatchMouseEvent', { type, x, y, button: type === 'mouseMoved' ? 'none' : 'left', clickCount: 1, ...extra });
  },
  async click(target: string, { hold = 0 } = {}) {
    const { x, y } = await page.wait(target);
    await page.mouse('mouseMoved', x, y);
    await page.mouse('mousePressed', x, y);
    await pause(hold);
    await page.mouse('mouseReleased', x, y);
    await pause(60);
  },
  /** Types into whatever has focus, or clicks `target` first. */
  async type(text: string, target?: string) {
    if (target != null) await page.click(target);
    await send('Input.insertText', { text });
  },
  async key(name: string, modifiers: { ctrl?: boolean, shift?: boolean } = {}) {
    const [code, keyCode, text] = keys[name] ?? [`${/^\d$/u.test(name) ? 'Digit' : 'Key'}${name.toUpperCase()}`, name.toUpperCase().codePointAt(0)!, name];
    const event = { key: code === 'Space' ? ' ' : name, code, windowsVirtualKeyCode: keyCode, modifiers: (modifiers.ctrl ? 2 : 0) + (modifiers.shift ? 8 : 0) };
    await send('Input.dispatchKeyEvent', { type: 'keyDown', ...event, ...(text != null && !modifiers.ctrl && { text }) });
    await send('Input.dispatchKeyEvent', { type: 'keyUp', ...event });
    await pause(40);
  },
  /** Drops real files on the page, as if dragged from Explorer. `finish: false` leaves them hovering. */
  async drop(paths: string[], target = 'body', { finish = true } = {}) {
    const { x, y } = await page.wait(target);
    const data = { items: [], files: paths.map((path) => resolve(path)), dragOperationsMask: 1 };
    await send('Input.dispatchDragEvent', { type: 'dragEnter', x, y, data });
    await send('Input.dispatchDragEvent', { type: 'dragOver', x, y, data });
    if (finish) await send('Input.dispatchDragEvent', { type: 'drop', x, y, data });
    await pause(100);
  },
  async shot(name: string) {
    const { data } = await send('Page.captureScreenshot', { format: 'png' });
    const path = resolve(values.shots, `${name}.png`);
    await writeFile(path, Buffer.from(data, 'base64'));
    console.log('shot', path);
  },
  /** Creates a case through the API and returns it. */
  newCase: (patient: Record<string, unknown> = {}, rest: Record<string, unknown> = {}) => evaluate(async (given: object, more: object) => {
    const [department] = (await window.endocare.getSettings()).departments;
    return window.endocare.createCase({ patient: { hospitalNumber: 'H-10482', name: 'Asha Rao', age: 54, sex: 'F', ...given }, departmentId: department!.id, procedure: 'Colonoscopy', doctor: 'Dr Mehta', ...more });
  }, patient, rest),
  /** Imports files into a case, one per channel in order, through the same path as a drop. */
  importInto: async (caseId: string, paths: string[]) => {
    const { result } = await send('Runtime.evaluate', { expression: "globalThis.testInput = Object.assign(document.createElement('input'), { type: 'file', multiple: true })" });
    await send('DOM.setFileInputFiles', { files: paths.map((path) => resolve(path)), objectId: result.objectId });
    return evaluate(async (id: string) => {
      const { files, rejected } = await window.endocare.pickDropped([...(globalThis as unknown as { testInput: HTMLInputElement }).testInput.files!]);
      if (rejected.length > 0) throw new Error(JSON.stringify(rejected));
      const [settings, file] = await Promise.all([window.endocare.getSettings(), window.endocare.getCase(id)]);
      const { channels } = settings.departments.find((department) => department.id === file.department.id)!;
      return window.endocare.importVideos(id, crypto.randomUUID(), files.map(({ token }, i) => ({ token, channelId: channels[i % channels.length]!.id })));
    }, caseId);
  },
};

export type Page = typeof page;

try {
  const samples = (await readdir(samplesFolder)).filter((name) => name.endsWith('.mp4')).map((name) => join(samplesFolder, name));
  const { default: run } = await import(pathToFileURL(resolve(steps)).href) as { default: (tools: { page: Page, dir: string, storage: string, samples: string[] }) => Promise<void> };
  await run({ page, dir, storage, samples });
} catch (error) {
  console.error(error);
  process.exitCode = 1;
} finally {
  await Promise.race([send('Browser.close').catch(() => undefined), pause(2000)]);
  if (await Promise.race([exited, pause(12_000).then(() => 'late')]) === 'late') { app.kill(); console.error('EndoCare had to be killed'); }
  if (values.keep) console.log('kept', dir);
  else await rm(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
}
process.exit();
