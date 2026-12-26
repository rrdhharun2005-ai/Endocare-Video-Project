// Hostile input against every door into EndoCare. Seeded, temp folders only.
// The media tests need ENDOCARE_FFMPEG_DIR and are skipped without it.
import { spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdir, mkdtemp, readdir, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import type * as NodeFs from 'node:fs/promises';
// eslint-disable-next-line import-js/no-extraneous-dependencies
import { afterAll, beforeAll, describe, expect, test, vi } from 'vitest';

import { argumentSchemas, caseSchema, droppedPathsSchema, settingsSchema } from '../../common/endocare/schemas.ts';
import { keptRanges, mergeRanges, skipRemoved } from '../../common/endocare/timeline.ts';
import type { CaseFile, NewCase, Track } from '../../common/endocare/types.ts';
import { methods, pageUrl } from '../../common/endocare/types.ts';
import { createApi, findMedia, recoverRecordings, registerIpc } from './ipc.ts';
import { createMedia } from './media.ts';
import { handleScheme, parseRange } from './protocol.ts';
import { inputArgs, runTool } from './run.ts';
import type { Media, Recorder, Store } from './services.ts';
import { createStore } from './store.ts';

const mocks = vi.hoisted(() => ({ handlers: new Map<string, unknown>(), statted: [] as string[] }));

vi.mock('electron', () => ({
  app: { isPackaged: false, getAppPath: () => 'nowhere', getVersion: () => '0', getPath: () => 'nowhere' },
  dialog: {},
  shell: { showItemInFolder: () => undefined },
  protocol: {},
  ipcMain: { handle: (name: string, handler: unknown) => mocks.handlers.set(name, handler) },
}));

vi.mock('node:fs/promises', async (original) => {
  const real = await original<typeof NodeFs>();
  const lstat = ((path: string, ...rest: []) => {
    mocks.statted.push(path);
    return real.lstat(path, ...rest);
  }) as typeof real.lstat;
  return { ...real, lstat, default: { ...real, lstat } };
});

const ffmpegDir = process.env['ENDOCARE_FFMPEG_DIR'];
const patientName = 'Zzyzx Testpatient';
let temp = '';

beforeAll(async () => { temp = await mkdtemp(join(tmpdir(), 'ec-security-')); });
afterAll(async () => { await rm(temp, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }); });

const newFolder = () => mkdtemp(join(temp, 't-'));

/** Park and Miller's generator */
function random(seed: number) {
  let state = seed;
  const next = () => {
    state = (state * 48_271) % 2_147_483_647;
    return state / 2_147_483_647;
  };
  return { next, int: (below: number) => Math.floor(next() * below), pick: <T>(items: readonly T[]) => items[Math.floor(next() * items.length)]! };
}

const uuid = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/u;
const someId = '3f2b8c1a-9d4e-4f6a-8b2c-1a2b3c4d5e6f';
const otherId = '7a1c2d3e-4f5a-4b6c-9d8e-0f1a2b3c4d5e';

const patient = { hospitalNumber: 'H-10482', name: patientName, age: 54, sex: 'F' as const };
const departments = [{ id: someId, name: 'Endoscopy', channels: [{ id: otherId, name: 'Scope', device: null }] }];

const validArguments: { [K in keyof typeof argumentSchemas]: unknown[] } = {
  getInfo: [],
  getSettings: [],
  saveDepartments: [departments],
  chooseStorageRoot: [],
  listCases: [],
  createCase: [{ patient, departmentId: someId, procedure: 'Colonoscopy', doctor: 'Dr M' }],
  getCase: [someId],
  updatePatient: [someId, { patient, procedure: 'x', doctor: 'y' }],
  revealCase: [someId],
  pickVideos: [],
  importVideos: [someId, otherId, [{ token: someId, channelId: otherId }]],
  setTrackOffset: [someId, otherId, 1.5],
  addCut: [someId, { in: 1, out: 2 }],
  restoreCut: [someId, otherId],
  trashCutAgain: [someId, otherId],
  listTrash: [],
  takeStills: [someId, 3, [otherId]],
  removeStill: [someId, otherId],
  restoreStill: [someId, otherId],
  findIdleEnd: [someId, otherId],
  answerIdle: [someId, 'accept'],
  exportCase: [someId, otherId, { mode: 'fast', trackIds: [otherId] }],
  revealExport: [someId, otherId],
  cancelJob: [someId],
  verifyCase: [someId, otherId],
  listAudit: [null],
  listDevices: [],
  startRecording: [someId],
  markStill: [],
  stopRecording: [],
};

const hostile: unknown[] = [
  null, undefined, true, 0, -0, -1, 1e308, -1e308, NaN, Infinity, 2 ** 53, 0.5,
  '', ' ', '..', '../..', String.raw`..\..\Windows`, String.raw`\\server\share`, String.raw`C:\Windows\win.ini`, 'file:///etc/passwd', 'con', 'NUL', 'a.mp4:evil',
  'a\0b', 'a\nb', 'x\u{202E}y', 'x\u{2066}y', 'a'.repeat(10_000), '<img src=x onerror=alert(1)>', '__proto__', 'constructor', '%00', '-i', someId.toUpperCase(), `${someId}\n`,
  [], {}, [null], [[[[]]]], Array.from({ length: 600 }, () => someId), Array.from({ length: 17 }, () => ({ id: randomUUID(), name: 'c', device: null })),
  JSON.parse('{"__proto__":{"polluted":true}}'), JSON.parse('{"constructor":{"prototype":{"polluted":true}}}'), { toString: null }, new Date(0),
];

type Random = ReturnType<typeof random>;

/** Changes one place in a copy of the value. */
function mutate(value: unknown, r: Random): unknown {
  if (value == null || typeof value !== 'object' || r.next() < 0.2) return r.pick(hostile);
  if (Array.isArray(value)) {
    const copy = [...value];
    const roll = r.next();
    if (roll < 0.15 || copy.length === 0) copy.push(r.pick(hostile));
    else if (roll < 0.25) copy.pop();
    else {
      const at = r.int(copy.length);
      copy[at] = mutate(copy[at], r);
    }
    return copy;
  }
  const entries = Object.entries(value);
  const roll = r.next();
  if (roll < 0.15) return Object.fromEntries([...entries, [r.pick(['extra', '__proto__', 'constructor', 'path']), r.pick(hostile)]]);
  if (roll < 0.25) return Object.fromEntries(entries.slice(1));
  const at = r.int(entries.length);
  return Object.fromEntries(entries.map(([key, item], index) => [key, index === at ? mutate(item, r) : item]));
}

const keysOf = (value: unknown): string[] => (value != null && typeof value === 'object'
  ? [...(Array.isArray(value) ? [] : Object.keys(value)), ...Object.values(value).flatMap((item) => keysOf(item))]
  : []);
const allowedKeys = new Set(keysOf(Object.values(validArguments)));

const hidden = /[\p{Cc}\u{202A}-\u{202E}\u{2066}-\u{2069}]/u;
const idKeys = new Set(['id', 'departmentId', 'channelId', 'token', 'trackIds']);

function stringFault(value: string, key: string) {
  if (value.length > 500 || hidden.test(value)) return true;
  if (idKeys.has(key)) return !new RegExp(uuid, 'iu').test(value);
  return key === 'hospitalNumber' && !/^[\w-]{1,40}$/u.test(value);
}

/** Where a value breaks the contract, checked without using the schemas. */
function faults(value: unknown, key = ''): string[] {
  if (typeof value === 'number') return Number.isFinite(value) ? [] : [`${key}: ${value}`];
  if (typeof value === 'string') return stringFault(value, key) ? [`${key}: ${JSON.stringify(value.slice(0, 80))}`] : [];
  if (Array.isArray(value)) return [...(value.length > 500 ? [`${key}: too many`] : []), ...value.flatMap((item) => faults(item, key))];
  if (value == null || typeof value !== 'object') return [];
  return [
    ...(Object.getPrototypeOf(value) === Object.prototype ? [] : [`${key}: odd prototype`]),
    ...Object.entries(value).flatMap(([name, item]) => (allowedKeys.has(name) ? faults(item, name) : [`${name}: unknown key`])),
  ];
}

describe('argument schemas', () => {
  test('every method has a schema that accepts a normal call', () => {
    expect(methods.filter((method) => !argumentSchemas[method].safeParse(validArguments[method]).success)).toStrictEqual([]);
  });

  test('thousands of hostile calls stay inside the contract', () => {
    const r = random(20261226);
    let accepted = 0;
    const wrong: string[] = [];
    for (let round = 0; round < 250; round += 1) {
      for (const method of methods) {
        const result = argumentSchemas[method].safeParse(mutate(validArguments[method], r));
        if (!result.success) continue;
        accepted += 1;
        if (result.data.length !== validArguments[method].length) wrong.push(`${method}: arity`);
        wrong.push(...faults(result.data).map((fault) => `${method} ${fault}`));
      }
    }
    expect(wrong).toStrictEqual([]);
    expect(accepted).toBeGreaterThan(0);
    expect(({} as Record<string, unknown>)['polluted']).toBeUndefined();
  });

  test('paths, ids and counts that must never pass', () => {
    const bad: [keyof typeof argumentSchemas, unknown[]][] = [
      ['getCase', ['../../x']],
      ['getCase', [someId, someId]],
      ['createCase', [{ patient: { ...patient, hospitalNumber: '../x' }, departmentId: someId, procedure: '', doctor: '' }]],
      ['createCase', [{ patient: { ...patient, hospitalNumber: 'CON' }, departmentId: someId, procedure: '', doctor: '' }]],
      ['createCase', [{ patient: { ...patient, hospitalNumber: 'a.b' }, departmentId: someId, procedure: '', doctor: '' }]],
      ['importVideos', [someId, otherId, [{ token: someId, channelId: otherId, path: String.raw`C:\x` }]]],
      ['saveDepartments', [[{ ...departments[0], channels: Array.from({ length: 17 }, () => ({ id: randomUUID(), name: 'c', device: null })) }]]],
      ['addCut', [someId, { in: 2, out: 1 }]],
      ['setTrackOffset', [someId, otherId, '5']],
    ];
    expect(bad.filter(([method, args]) => argumentSchemas[method].safeParse(args).success)).toStrictEqual([]);
    expect(droppedPathsSchema.safeParse(Array.from({ length: 101 }, () => String.raw`C:\a`)).success).toBe(false);
  });

  test('no pattern is slow on a hostile string', () => {
    const long = 100_000;
    const inputs = [`a${'-'.repeat(long)}!`, `a${'.'.repeat(long)}!`, `a${' .'.repeat(long / 2)}!`, `${'a.mp4'.repeat(long / 5)}!`, `${'0'.repeat(long)}-`, `bytes=${'1'.repeat(long)}-${'2'.repeat(long)}x`];
    const track = { id: someId, channelId: otherId, channelName: 'c', playbackFile: null, offset: 0, duration: 1, width: 1, height: 1, fps: 1, codec: 'h264', bytes: 1, sha256: 'a'.repeat(64), source: 'imported' };
    for (const text of inputs) {
      const started = performance.now();
      argumentSchemas.createCase.safeParse([{ patient: { ...patient, hospitalNumber: text, name: text }, departmentId: text, procedure: text, doctor: text }]);
      caseSchema.shape.tracks.safeParse([{ ...track, file: text, sha256: text }]);
      parseRange(text, 1000);
      /^\/((?:assets\/)?[\w-]+(?:\.[\w-]+)*)$/u.exec(`/${text}`);
      expect(performance.now() - started).toBeLessThan(250);
    }
  });
});

describe('timeline', () => {
  test('kept and removed never overlap, fill the case, and merging twice changes nothing', () => {
    const r = random(7);
    for (let round = 0; round < 2000; round += 1) {
      const duration = r.int(100_000) / 100;
      const ranges = Array.from({ length: r.int(12) }, () => {
        const from = (r.int(140_000) - 20_000) / 100;
        return { in: from, out: from + (r.int(30_000) - 2000) / 100 };
      });
      const removed = mergeRanges(ranges, duration);
      const kept = keptRanges(ranges, duration);
      expect(mergeRanges(removed, duration)).toStrictEqual(removed);
      const all = [...removed, ...kept].toSorted((a, b) => a.in - b.in);
      for (const [index, range] of all.entries()) {
        expect(range.out).toBeGreaterThan(range.in);
        expect(range.in).toBeCloseTo(index === 0 ? 0 : all[index - 1]!.out, 9);
      }
      expect(all.at(-1)?.out ?? 0).toBeCloseTo(duration, 9);
      for (const range of kept) expect(skipRemoved(range.in, removed)).toBe(range.in);
    }
  });
});

describe('byte ranges', () => {
  test('a range is inside the file or refused', () => {
    const r = random(11);
    const numbers = ['', '0', '1', '999', '1000', '1001', '99999999999999999999', '9007199254740993', '-1', '1e3', ' 1'];
    const outside: unknown[] = [];
    for (let round = 0; round < 4000; round += 1) {
      const size = r.pick([0, 1, 1000, 2 ** 40]);
      const range = parseRange(`${r.pick(['bytes=', 'bytes=', 'items=', 'BYTES='])}${r.pick(numbers)}-${r.pick(numbers)}${r.pick(['', '', ',0-1', '\n'])}`, size);
      if (range != null && !(range.start >= 0 && range.start <= range.end && range.end < size)) outside.push(range);
    }
    expect(outside).toStrictEqual([]);
    expect(parseRange('bytes=-5000', 1000)).toStrictEqual({ start: 0, end: 999 });
    expect(parseRange('bytes=1000-', 1000)).toBeNull();
  });
});

describe('endocare:// addresses', () => {
  const pageFolder = fileURLToPath(new URL('../renderer/', import.meta.url));
  let serve: (request: Request) => Promise<Response>;
  const asked: string[][] = [];
  let media = '';

  beforeAll(async () => {
    media = join(await newFolder(), 'x.mp4');
    await writeFile(media, Buffer.alloc(100, 1));
    const session = { protocol: { handle: (_scheme: string, handler: typeof serve) => { serve = handler; } } };
    handleScheme(session as never, async (...ids) => {
      asked.push(ids);
      return ids[2] === otherId ? media : null;
    });
  });

  test('tricks reach neither a file outside the page nor the case lookup', async () => {
    const r = random(5);
    const parts = ['..', '.', '%2e%2e', '%2E%2E', '%00', '%2f', '%5c', '\\', '//', 'assets', 'index.html', 'C:', 'con', someId, someId.toUpperCase(), 'track', 'poster', 'still', 'TRACK', 'x'.repeat(500), '?a=..', '#..'];
    mocks.statted.length = 0;
    asked.length = 0;
    for (let round = 0; round < 3000; round += 1) {
      const host = r.pick(['app', 'media', 'media', 'APP', 'evil', 'app.', String.raw`app\..`]);
      // Half are shaped like a media address, so the lookup is reached as well as refused.
      const segments = r.next() < 0.5
        ? [r.pick([someId, someId, ...parts]), r.pick(['track', 'poster', 'still', r.pick(parts)]), r.pick([otherId, someId, r.pick(parts)])]
        : Array.from({ length: r.int(6) }, () => r.pick(parts));
      const path = segments.join(r.pick(['/', '/', '/', '\\']));
      const url = `endocare://${host}/${path}`;
      // Chromium never hands over an address that doesn't parse.
      if (!URL.canParse(url)) continue;
      const response = await serve(new Request(url));
      expect([200, 404]).toContain(response.status);
      await response.body?.cancel();
    }
    expect(asked.length).toBeGreaterThan(0);
    expect(mocks.statted.length).toBeGreaterThan(0);
    for (const [caseId, kind, itemId] of asked) {
      expect(caseId).toMatch(uuid);
      expect(itemId).toMatch(uuid);
      expect(['track', 'poster', 'still']).toContain(kind);
    }
    const pageFiles = mocks.statted.filter((item) => item !== media);
    for (const path of pageFiles) expect(relative(pageFolder, path)).not.toMatch(/^\.\.|^[A-Za-z]:/u);
  });

  test('ranges over a real file, and other verbs', async () => {
    const url = `endocare://media/${someId}/track/${otherId}`;
    const get = async (range: string) => {
      const response = await serve(new Request(url, { headers: { Range: range } }));
      const bytes = (await response.arrayBuffer()).byteLength;
      return [response.status, bytes];
    };
    await expect(get('bytes=-5000')).resolves.toStrictEqual([206, 100]);
    await expect(get('bytes=10-19')).resolves.toStrictEqual([206, 10]);
    await expect(get('bytes=100-')).resolves.toStrictEqual([416, 0]);
    await expect(get('bytes=0-1,5-6')).resolves.toStrictEqual([416, 0]);
    expect((await serve(new Request(url, { method: 'POST' }))).status).toBe(405);
    expect((await serve(new Request(`${url}/extra`))).status).toBe(404);
  });
});

describe('who may call', () => {
  const secret = String.raw`C:\Users\x\Videos\EndoCare\Endoscopy\2026\H-10482`;
  const reported: unknown[] = [];
  const boom = () => { throw new Error(`ENOENT: ${secret} ${patientName}`); };
  const broken = new Proxy({}, { get: (_target, name) => (name === 'then' ? undefined : boom) });
  const mainFrame = { url: pageUrl };
  const webContents = { mainFrame };
  let hasWindow = true;

  beforeAll(() => {
    registerIpc({
      window: () => (hasWindow ? { webContents } as never : null),
      store: broken as Store,
      media: broken as Media,
      recorder: broken as Recorder,
      emit: () => undefined,
      reportError: (error) => { reported.push(error); },
    });
  });

  const channels = [...methods, 'pickDropped'];
  const call = (method: string, event: unknown, args: unknown[]) => (mocks.handlers.get(`endocare:${method}`) as (event: unknown, ...args: unknown[]) => Promise<{ ok: boolean, message?: string }>)(event, ...args);
  const leaks = (answer: { message?: string }) => [patientName, 'H-10482', secret, 'ENOENT', '    at ', '.ts:'].filter((forbidden) => (answer.message ?? '').includes(forbidden));

  test('only the window, its top frame and our page are answered', async () => {
    const events = [
      { sender: {}, senderFrame: mainFrame },
      { sender: webContents, senderFrame: { url: pageUrl } },
      { sender: webContents, senderFrame: null },
    ];
    const ours = { sender: webContents, senderFrame: mainFrame };
    const answers: unknown[] = [];
    for (const method of channels) {
      for (const event of events) answers.push(await call(method, event, []));
      mainFrame.url = 'https://evil.example/';
      answers.push(await call(method, ours, []));
      mainFrame.url = pageUrl;
      hasWindow = false;
      answers.push(await call(method, ours, []));
      hasWindow = true;
    }
    expect(answers).toStrictEqual(answers.map(() => ({ ok: false, message: 'Not allowed.' })));
  });

  test('wrong arguments and internal failures say nothing private', async () => {
    const event = { sender: webContents, senderFrame: mainFrame };
    const r = random(3);
    const wrong: string[] = [];
    for (const method of methods) {
      const good = validArguments[method];
      const tries = [good, [...good, 'extra'], good.slice(0, -1), ...Array.from({ length: 20 }, () => mutate(good, r))];
      for (const args of tries) {
        if (!Array.isArray(args)) continue;
        const answer = await call(method, event, args);
        wrong.push(...leaks(answer).map((leak) => `${method} leaked ${leak}`));
        if (answer.ok && !argumentSchemas[method].safeParse(args).success) wrong.push(`${method} accepted bad arguments`);
      }
    }
    for (const args of [[], [null], [[1]], [[String.raw`C:\a`]]]) wrong.push(...leaks(await call('pickDropped', event, args)));
    expect(wrong).toStrictEqual([]);
  });
});

const newCase = (departmentId: string, hospitalNumber = 'H-1'): NewCase => ({ patient: { ...patient, hospitalNumber }, departmentId, procedure: '', doctor: '' });

async function newStore() {
  const folder = await newFolder();
  const settingsFile = join(folder, 'profile', 'settings.json');
  const root = join(folder, 'storage');
  const options = { settingsFile, defaultRoot: root, operator: 'tester' };
  const store = await createStore(options);
  return { folder, root, options, store, departmentId: store.settings().departments[0]!.id };
}

const trackNamed = (file: string, extra: Partial<Track> = {}): Track => ({
  id: randomUUID(), channelId: otherId, channelName: 'Scope', file, playbackFile: null, offset: 0, duration: 10, width: 64, height: 64, fps: 30, codec: 'h264', bytes: 1, sha256: 'a'.repeat(64), source: 'imported', ...extra,
});

describe('case.json on disk', () => {
  test('a planted case cannot name a file outside its folder', async () => {
    const { store, departmentId } = await newStore();
    const file = await store.create(newCase(departmentId));
    const { root, recordings } = await store.folders(file.id);
    const names = [
      '../x.mp4', String.raw`..\x.mp4`, String.raw`C:\x.mp4`, 'C:x.mp4', '/x.mp4', String.raw`\\h\s\x.mp4`, 'a.mp4:evil', 'a.mp4::$DATA', 'a.mp4.', 'a.mp4 ', '.mp4', 'a..mp4', 'a/b.mp4', '%2e%2e.mp4', 'a\0.mp4',
    ];
    for (const name of names) {
      for (const planted of [{ tracks: [trackNamed(name)] }, { tracks: [trackNamed('a.mp4', { playbackFile: name })] }, { stills: [{ id: randomUUID(), trackId: otherId, t: 0, file: name, createdAt: file.createdAt, removedAt: null }] }]) {
        await writeFile(join(root, 'case.json'), JSON.stringify({ ...file, ...planted }));
        await expect(store.get(file.id)).rejects.toThrow('can\'t be read');
      }
    }
    for (const planted of [{ id: 'x' }, { version: 2 }, { tracks: Array.from({ length: 501 }, () => trackNamed('a.mp4')) }, { cuts: {} }]) {
      await writeFile(join(root, 'case.json'), JSON.stringify({ ...file, ...planted }));
      await expect(store.get(file.id)).rejects.toThrow('can\'t be read');
    }
    const track = trackNamed('a.mp4');
    await writeFile(join(root, 'case.json'), JSON.stringify({ ...file, tracks: [track] }));
    const found = await findMedia({ store, media: {} as Media }, file.id, 'track', track.id);
    expect(dirname(found!)).toBe(recordings);
  });

  test('device names are not accepted as file names', () => {
    const devices = ['NUL.mp4', 'CON.mp4', 'COM1.mp4', 'aux.jpg'];
    expect(devices.filter((name) => caseSchema.shape.tracks.safeParse([trackNamed(name)]).success)).toStrictEqual([]);
  });

  test('a junction in place of recordings, or of the case folder, is refused', async () => {
    const { folder, store, departmentId, options } = await newStore();
    const file = await store.create(newCase(departmentId));
    const { root, recordings } = await store.folders(file.id);
    const outside = join(folder, 'outside');
    await mkdir(outside);
    await rm(recordings, { recursive: true });
    await symlink(outside, recordings, 'junction');
    await expect(store.folders(file.id)).rejects.toThrow('link');
    await rm(recordings, { recursive: true });
    await writeFile(join(outside, 'case.json'), await readFile(join(root, 'case.json')));
    await rm(root, { recursive: true });
    await symlink(outside, root, 'junction');
    await expect(store.get(file.id)).rejects.toThrow('case');
    const reopened = await createStore(options);
    await expect(reopened.list()).resolves.toStrictEqual([]);
  });

  test('a link to a file inside recordings is not served', async (context) => {
    const { folder, store, departmentId } = await newStore();
    const file = await store.create(newCase(departmentId));
    const { root, recordings } = await store.folders(file.id);
    const target = join(folder, 'private.mp4');
    await writeFile(target, 'private');
    // Making a file link needs Developer Mode or an administrator.
    await symlink(target, join(recordings, 'a.mp4'), 'file').catch(() => context.skip());
    const track = trackNamed('a.mp4');
    await writeFile(join(root, 'case.json'), JSON.stringify({ ...file, tracks: [track] }));
    await expect(findMedia({ store, media: {} as Media }, file.id, 'track', track.id)).resolves.toBeNull();
  });

  // Windows folders ignore case, so the containment check must too.
  test('a hospital number typed in another case still opens', async () => {
    const { store, departmentId } = await newStore();
    await store.create(newCase(departmentId, 'ab-1'));
    const second = await store.create(newCase(departmentId, 'AB-1'));
    await expect(store.get(second.id)).resolves.toMatchObject({ id: second.id });
  });

  test('settings planted on disk are replaced, and the damaged file is kept', async () => {
    const { options, root } = await newStore();
    await writeFile(options.settingsFile, '{"__proto__":{"polluted":1},"storageRoot":5}');
    const store = await createStore(options);
    expect(store.settings().storageRoot).toBe(resolve(root));
    expect(settingsSchema.safeParse(store.settings()).success).toBe(true);
    expect((await readdir(dirname(options.settingsFile))).some((name) => name.includes('.damaged-'))).toBe(true);
    expect(({} as Record<string, unknown>)['polluted']).toBeUndefined();
  });

  // Accepted risk in security/CHECKLIST.md: anyone who can write the folder can rewrite a case unnoticed.
  test('an edit to case.json made outside the app is not detected', async () => {
    const { store, departmentId } = await newStore();
    const file = await store.create(newCase(departmentId));
    const { root } = await store.folders(file.id);
    await writeFile(join(root, 'case.json'), JSON.stringify({ ...file, doctor: 'someone else' }));
    await expect(store.get(file.id)).resolves.toMatchObject({ doctor: 'someone else' });
    await expect(store.audit(null)).resolves.toMatchObject({ intact: true });
  });

  test('a shortened or edited audit log is noticed', async () => {
    const { store, departmentId, root } = await newStore();
    for (let n = 0; n < 3; n += 1) await store.create(newCase(departmentId, `H-${n}`));
    const log = join(root, 'audit', 'audit.jsonl');
    const text = await readFile(log, 'utf8');
    expect(text).not.toContain(patientName);
    expect((await store.audit(null)).intact).toBe(true);
    await writeFile(log, `${text.trimEnd().split('\n').slice(0, -1).join('\n')}\n`);
    expect((await store.audit(null)).intact).toBe(false);
    await writeFile(log, text.replace('tester', 'nobody'));
    expect((await store.audit(null)).intact).toBe(false);
  });
});

/** An api over a real store, with stand-ins for the slow parts. */
async function apiWith(media: Partial<Media>, recorder: Partial<Recorder> = {}) {
  const made = await newStore();
  const api = createApi({ window: () => null, store: made.store, media: media as Media, recorder: { status: () => null, ...recorder } as Recorder, emit: () => undefined, reportError: () => undefined });
  const file = await made.store.create(newCase(made.departmentId));
  return { ...made, api, file };
}

const pause = (ms: number) => new Promise((_resolve) => { setTimeout(_resolve, ms); });
const tracksOf = (count: number) => Array.from({ length: count }, (_, n) => trackNamed(`t${n}.mp4`));

function countingStill() {
  const seen = { running: 0, peak: 0 };
  const still = async () => {
    seen.running += 1;
    seen.peak = Math.max(seen.peak, seen.running);
    await pause(5);
    seen.running -= 1;
  };
  return { seen, still };
}

const addTracks = (store: Store, file: CaseFile, tracks: Track[]) => store.update(file.id, { action: 'video.import', detail: '' }, (draft) => { draft.tracks.push(...tracks); });

describe('races', () => {
  test('changes made at once are all kept', async () => {
    const { api, store, file } = await apiWith({ exportCase: async () => { await pause(30); return { id: randomUUID(), mode: 'fast', createdAt: new Date().toISOString(), files: ['a.mp4'] }; } });
    await addTracks(store, file, tracksOf(1));
    const trackId = (await store.get(file.id)).tracks[0]!.id;
    await Promise.all([
      api.exportCase(file.id, randomUUID(), { mode: 'fast', trackIds: [trackId] }),
      ...Array.from({ length: 30 }, (_, n) => api.addCut(file.id, { in: n / 10, out: n / 10 + 0.05 })),
    ]);
    const after = await store.get(file.id);
    expect(after.cuts).toHaveLength(30);
    expect(after.exports).toHaveLength(1);
    expect((await store.audit(null)).intact).toBe(true);
  });

  test('stopping twice files each recording once', async () => {
    let tracks: Track[] = [];
    let caseId = '';
    const stopped = pause(20);
    const { api, store, file } = await apiWith({}, { stop: async () => { await stopped; return { caseId, tracks, marks: [] }; } });
    caseId = file.id;
    tracks = tracksOf(2);
    await Promise.allSettled([api.stopRecording(), api.stopRecording()]);
    expect((await store.get(file.id)).tracks).toHaveLength(2);
  });

  test('stills after a recording are taken a few at a time', async () => {
    const { seen, still } = countingStill();
    let caseId = '';
    const tracks = tracksOf(8);
    const { api, file } = await apiWith({ still }, { stop: async () => ({ caseId, tracks, marks: Array.from({ length: 25 }, (_, n) => n / 10) }) });
    caseId = file.id;
    await api.stopRecording();
    expect(seen.peak).toBeLessThanOrEqual(8);
  });

  test('a repeated channel takes one still', async () => {
    const { seen, still } = countingStill();
    const { api, store, file } = await apiWith({ still });
    await addTracks(store, file, tracksOf(1));
    const trackId = (await store.get(file.id)).tracks[0]!.id;
    const after = await api.takeStills(file.id, 1, Array.from({ length: 200 }, () => trackId));
    expect(after.stills).toHaveLength(1);
    expect(seen.peak).toBe(1);
  });
});

describe('after a crash', () => {
  test('one broken case does not stop the others being recovered', async () => {
    const made = await newStore();
    const older = await made.store.create(newCase(made.departmentId, 'H-1'));
    await pause(5);
    const newer = await made.store.create(newCase(made.departmentId, 'H-2'));
    const { recordings } = await made.store.folders(newer.id);
    await rm(recordings, { recursive: true });
    await symlink(made.folder, recordings, 'junction');
    const recovered: string[] = [];
    const recorder = { recover: async (folder: string) => { recovered.push(folder); return []; } } as unknown as Recorder;
    await recoverRecordings({ store: made.store, recorder, reportError: () => undefined });
    const { recordings: wanted } = await made.store.folders(older.id);
    expect(recovered).toContain(wanted);
  });
});

const tool = (args: string[]) => {
  const made = spawnSync(join(ffmpegDir!, process.platform === 'win32' ? 'ffmpeg.exe' : 'ffmpeg'), ['-v', 'error', '-nostdin', '-y', ...args]);
  if (made.status !== 0) throw new Error(made.stderr.toString());
};
const colour = (size: string, seconds: number) => ['-f', 'lavfi', '-i', `color=s=${size}:r=10:d=${seconds}`];
const job = () => ({ signal: new AbortController().signal, progress: () => undefined });

describe.skipIf(ffmpegDir == null)('hostile media', () => {
  let folder = '';
  let port = 0;
  let connections = 0;
  const server = createServer((socket) => { connections += 1; socket.destroy(); });
  const media = () => createMedia({ cacheDir: join(folder, 'cache'), ffmpegDir });

  beforeAll(async () => {
    folder = await newFolder();
    await new Promise<void>((_resolve) => { server.listen(0, '127.0.0.1', _resolve); });
    port = (server.address() as { port: number }).port;
    tool([...colour('64x64', 1), '-c:v', 'libx264', '-pix_fmt', 'yuv420p', join(folder, 'good.mp4')]);
  });
  afterAll(() => { server.close(); });

  test('playlists and scripts dressed as video read nothing and call nobody', { timeout: 30_000 }, async () => {
    const url = `http://127.0.0.1:${port}/seg.ts`;
    const local = join(folder, 'good.mp4').replaceAll('\\', '/');
    const tricks: Record<string, string> = {
      hlsNet: `#EXTM3U\n#EXT-X-TARGETDURATION:2\n#EXTINF:2,\n${url}\n#EXT-X-ENDLIST\n`,
      hlsFile: `#EXTM3U\n#EXT-X-TARGETDURATION:2\n#EXTINF:2,\nfile:${local}\n#EXT-X-ENDLIST\n`,
      concat: `ffconcat version 1.0\nfile '${local}'\n`,
      concatNet: `ffconcat version 1.0\nfile '${url}'\n`,
      svg: `<?xml version="1.0"?><svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="64" height="64"><image xlink:href="${url}" width="64" height="64"/></svg>`,
      sdp: `v=0\no=- 0 0 IN IP4 127.0.0.1\ns=x\nc=IN IP4 127.0.0.1\nt=0 0\nm=video ${port} RTP/AVP 96\na=rtpmap:96 H264/90000\n`,
      subtitle: '1\n00:00:00,000 --> 00:00:01,000\nhello\n',
      mpd: `<?xml version="1.0"?><MPD xmlns="urn:mpeg:dash:schema:mpd:2011" type="static"><Period><AdaptationSet><Representation id="1" bandwidth="1"><BaseURL>${url}</BaseURL></Representation></AdaptationSet></Period></MPD>`,
    };
    const paths = await Promise.all(Object.entries(tricks).map(async ([name, text]) => {
      const path = join(folder, `${name}.mp4`);
      await writeFile(path, text);
      return path;
    }));
    const result = await media().offer(paths);
    expect(result.files).toStrictEqual([]);
    for (const path of paths) await expect(runTool('ffprobe', inputArgs(path), { ffmpegDir, timeoutMs: 10_000 })).rejects.toThrow('ffprobe');
    await pause(100);
    expect(connections).toBe(0);
  });

  test('network paths, devices, links, folders and empty files are turned away', async () => {
    await writeFile(join(folder, 'empty.mp4'), '');
    await symlink(folder, join(folder, 'link.mp4'), 'junction');
    const result = await media().offer([String.raw`\\127.0.0.1\share\a.mp4`, String.raw`\\.\PhysicalDrive0`, String.raw`\\?\C:\a.mp4`, '//host/a.mp4', 'relative.mp4', join(folder, 'link.mp4'), join(folder, 'empty.mp4')]);
    expect(result.files).toStrictEqual([]);
    expect(result.rejected).toHaveLength(7);
  });

  test('a truncated file is refused', async () => {
    const whole = await readFile(join(folder, 'good.mp4'));
    await writeFile(join(folder, 'short.mp4'), whole.subarray(0, Math.floor(whole.length / 2)));
    expect((await media().offer([join(folder, 'short.mp4')])).files).toStrictEqual([]);
  });

  test('a picture wider than a case can hold is refused when chosen', async () => {
    tool([...colour('17000x64', 0.2), '-c:v', 'mjpeg', '-pix_fmt', 'yuvj420p', join(folder, 'wide.avi')]);
    expect((await media().offer([join(folder, 'wide.avi')])).files).toStrictEqual([]);
  });

  test('a ten day recording is refused when chosen', async () => {
    tool([...colour('64x64', 0.2), '-vf', 'setpts=N*900000/TB', '-fps_mode', 'passthrough', '-enc_time_base', '1:10', '-c:v', 'mjpeg', '-pix_fmt', 'yuvj420p', join(folder, 'long.mkv')]);
    expect((await media().offer([join(folder, 'long.mkv')])).files).toStrictEqual([]);
  });

  test('one chosen file is imported once, however fast it is asked twice', async () => {
    const importer = media();
    const [picked] = (await importer.offer([join(folder, 'good.mp4')])).files;
    const target = await newFolder();
    const request = [{ token: picked!.token, channelId: otherId, channelName: 'Scope' }];
    const results = await Promise.allSettled([importer.importFiles(target, request, job()), importer.importFiles(target, request, job())]);
    expect(results.filter(({ status }) => status === 'fulfilled')).toHaveLength(1);
  });
});
