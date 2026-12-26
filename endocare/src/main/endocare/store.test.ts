import { randomUUID } from 'node:crypto';
import { mkdir, mkdtemp, readdir, readFile, rename, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, relative, sep } from 'node:path';
// eslint-disable-next-line import-js/no-extraneous-dependencies
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type * as Fs from 'node:fs/promises';
import type { CaseFile, Track } from '../../common/endocare/types.ts';
import type { Store } from './services.ts';
import { createStore } from './store.ts';

vi.mock('node:fs/promises', async (original) => {
  const fs = await original<typeof Fs>();
  return { ...fs, rename: vi.fn<typeof fs.rename>(fs.rename) };
});

let temp: string;
let root: string;
let settingsFile: string;
let clock: Date;
let warnings: string[];

const open = () => createStore({ settingsFile, defaultRoot: root, operator: 'tester', now: () => clock });

beforeEach(async () => {
  temp = await mkdtemp(join(tmpdir(), 'endocare-store-'));
  root = join(temp, 'cases');
  settingsFile = join(temp, 'app', 'settings.json');
  clock = new Date(2026, 2, 4, 10, 20, 30);
  warnings = [];
  vi.spyOn(console, 'warn').mockImplementation((message: string) => { warnings.push(message); });
  vi.spyOn(console, 'error').mockReturnValue(undefined);
});

afterEach(async () => {
  vi.restoreAllMocks();
  await rm(temp, { recursive: true, force: true });
});

const patient = (hospitalNumber = 'H100') => ({ hospitalNumber, name: 'Asha Rao', age: 52, sex: 'F' as const });

const newCase = (store: Store, hospitalNumber?: string) => store.create({
  patient: patient(hospitalNumber), departmentId: store.settings().departments[0]!.id, procedure: 'Gastroscopy', doctor: 'Dr Sen',
});

const track = (channelId: string, over: Partial<Track> = {}): Track => ({
  id: randomUUID(),
  channelId,
  channelName: 'Endoscopy',
  file: 'a.mp4',
  playbackFile: null,
  offset: 0,
  duration: 90,
  width: 1280,
  height: 720,
  fps: 30,
  codec: 'h264',
  bytes: 10,
  sha256: 'a'.repeat(64),
  source: 'recorded',
  ...over,
});

const caseJson = async (store: Store, id: string) => join((await store.folders(id)).root, 'case.json');
const addTrack = (store: Store, id: string, item: Track) => store.update(id, { action: 'video.import', detail: '1' }, (draft) => { draft.tracks.push(item); });

async function everyFile(folder: string) {
  const entries = await readdir(folder, { recursive: true, withFileTypes: true });
  return entries.filter((entry) => entry.isFile()).map((entry) => relative(folder, join(entry.parentPath, entry.name)).split(sep).join('/')).toSorted();
}

describe('settings', () => {
  it('writes defaults on first run', async () => {
    const settings = (await open()).settings();
    expect(settings.storageRoot).toBe(root);
    expect(settings.idle).toStrictEqual({ minSeconds: 20, marginSeconds: 5 });
    expect(settings.departments.map((department) => department.name)).toStrictEqual(['Endoscopy']);
    expect(settings.departments[0]!.channels.map(({ name, device }) => [name, device])).toStrictEqual([
      ['Endoscopy', 'simulated:1'], ['Ultrasound', 'simulated:2'], ['Vitals', 'simulated:3'], ['Room', 'simulated:4'],
    ]);
    expect((await open()).settings()).toStrictEqual(settings);
  });

  it('keeps a damaged settings file and starts from defaults', async () => {
    await open();
    await writeFile(settingsFile, '{"storageRoot": ');
    const store = await open();
    expect(store.settings().storageRoot).toBe(root);
    const kept = (await readdir(dirname(settingsFile))).find((name) => name.startsWith('settings.json.damaged-'))!;
    await expect(readFile(join(dirname(settingsFile), kept), 'utf8')).resolves.toBe('{"storageRoot": ');
  });

  it('hands out copies', async () => {
    const store = await open();
    store.settings().departments.length = 0;
    expect(store.settings().departments).toHaveLength(1);
  });

  it('switches storage folder and reads what is there', async () => {
    const store = await open();
    const { id } = await newCase(store);
    await store.setStorageRoot(join(temp, 'other'));
    await expect(store.list()).resolves.toStrictEqual([]);
    await expect(store.get(id)).rejects.toThrow('no longer in the storage folder');
    await store.setStorageRoot(root);
    expect((await store.list()).map((item) => item.id)).toStrictEqual([id]);
    await expect(store.setStorageRoot('relative')).rejects.toThrow('full folder path');
  });

  it('says so when the storage folder is unreachable, and recovers', async () => {
    await writeFile(join(temp, 'cases'), 'in the way');
    const store = await open();
    await expect(store.list()).rejects.toThrow('can\'t be reached');
    await expect(newCase(store)).rejects.toThrow('can\'t be reached');
    await rm(root);
    await expect(store.list()).resolves.toStrictEqual([]);
  });

  it('does not show an empty list when the drive goes away', async () => {
    const store = await open();
    await newCase(store);
    await rename(root, join(temp, 'unplugged'));
    await expect(store.list()).rejects.toThrow('can\'t be reached');
    await rename(join(temp, 'unplugged'), root);
    await expect(store.list()).resolves.toHaveLength(1);
  });
});

describe('cases', () => {
  it('creates, gets, updates and lists', async () => {
    const store = await open();
    const first = await newCase(store);
    expect((await store.folders(first.id)).root).toBe(join(root, 'Endoscopy', '2026', 'H100', '2026-03-04_102030'));
    clock = new Date(2026, 2, 5, 9, 0, 0);
    const second = await newCase(store, 'H200');
    const { channels } = store.settings().departments[0]!;
    const room = track(channels[3]!.id, { file: 'room.mp4' });
    const scope = track(channels[0]!.id, { file: 'scope.mp4', offset: 5 });
    await addTrack(store, first.id, room);
    await addTrack(store, first.id, scope);
    await store.update(first.id, { action: 'edit', detail: '' }, (draft) => {
      draft.cuts.push({ id: randomUUID(), in: 1, out: 2, by: 'user', acceptedBy: 'tester', createdAt: '2026-03-04T05:00:00.000Z', restoredAt: null }, { id: randomUUID(), in: 3, out: 4, by: 'user', acceptedBy: 'tester', createdAt: '2026-03-04T05:00:00.000Z', restoredAt: '2026-03-04T06:00:00.000Z' });
      draft.stills.push({ id: randomUUID(), trackId: scope.id, t: 6, file: 'still-1.jpg', createdAt: '2026-03-04T05:00:00.000Z', removedAt: null }, { id: randomUUID(), trackId: scope.id, t: 7, file: 'still-2.jpg', createdAt: '2026-03-04T05:00:00.000Z', removedAt: '2026-03-04T07:00:00.000Z' });
    });

    const list = await store.list();
    expect(list.map((item) => item.id)).toStrictEqual([second.id, first.id]);
    expect(list[1]).toMatchObject({ duration: 95, trackCount: 2, stillCount: 1, trashCount: 2, posterTrackId: scope.id });
    expect(list[0]!.posterTrackId).toBeNull();
    expect((await store.trash()).map((entry) => entry.item.kind)).toStrictEqual(['still', 'cut']);

    const copy = await store.get(first.id);
    copy.tracks.length = 0;
    expect((await store.get(first.id)).tracks).toHaveLength(2);
  });

  it('numbers folders made in the same second', async () => {
    const store = await open();
    const made = await Promise.all([newCase(store), newCase(store), newCase(store)]);
    const names = await Promise.all(made.map(async ({ id }) => (await store.folders(id)).root.split(sep).at(-1)));
    expect(names.toSorted()).toStrictEqual(['2026-03-04_102030', '2026-03-04_102030-2', '2026-03-04_102030-3']);
  });

  it('finds everything again after reopening, also when the number differs only by case', async () => {
    const store = await open();
    const made = [await newCase(store, 'ab1'), await newCase(store, 'AB1'), await newCase(store, 'H2')];
    const again = await open();
    expect((await again.list()).map((item) => item.id).toSorted()).toStrictEqual(made.map((item) => item.id).toSorted());
    for (const { id } of made) {
      expect((await store.get(id)).id).toBe(id);
      expect((await again.get(id)).id).toBe(id);
    }
  });

  it('gives a plain message for an unknown or removed case', async () => {
    const store = await open();
    await expect(store.get(randomUUID())).rejects.toThrow('That case is no longer in the storage folder.');
    const { id } = await newCase(store);
    await rm(await caseJson(store, id));
    await expect(store.get(id)).rejects.toThrow('That case is no longer in the storage folder.');
  });

  it('refuses hostile hospital numbers and creates nothing', async () => {
    const store = await open();
    for (const bad of ['..', '.', '../x', String.raw`a\b`, 'a/b', 'CON', 'lpt1', 'रोगी', 'x'.repeat(300), 'a.', ' ', 'c:']) {
      await expect(newCase(store, bad)).rejects.toThrow(/hospital number|letters|Windows reserves|too long/u);
    }
    await expect(everyFile(root)).resolves.toStrictEqual([]);
    await expect(readdir(temp)).resolves.toStrictEqual(['app', 'cases']);
  });

  it('turns hostile department names into safe folders inside the root', async () => {
    const store = await open();
    const names = ['..', 'CON', String.raw`a/b\c`, 'रोगी', 'x'.repeat(60), 'Écho & ultrasound.'];
    await store.saveDepartments(names.map((name) => ({ id: randomUUID(), name, channels: [] })));
    for (const department of store.settings().departments) {
      await store.create({ patient: patient(), departmentId: department.id, procedure: '', doctor: '' });
    }
    expect((await readdir(root)).toSorted()).toStrictEqual(['CON-dept', 'Department', 'Department', 'a-b-c', 'audit', 'x'.repeat(40), 'Echo-ultrasound'].filter((name, i, all) => all.indexOf(name) === i).toSorted());
    await expect((await open()).list()).resolves.toHaveLength(names.length);
    await expect(readdir(temp)).resolves.toStrictEqual(['app', 'cases']);
    await expect(store.saveDepartments([{ id: randomUUID(), name: 'x'.repeat(300), channels: [] }])).rejects.toThrow('Too big');
  });
});

describe('update', () => {
  async function setup() {
    const store = await open();
    const { id } = await newCase(store);
    await addTrack(store, id, track(store.settings().departments[0]!.channels[0]!.id));
    const path = await caseJson(store, id);
    return { store, id, path, before: await readFile(path, 'utf8') };
  }

  const refused: [string, (draft: CaseFile) => void][] = [
    ['a throwing change', () => { throw new Error('boom'); }],
    ['an invalid draft', (draft) => { draft.patient.age = -1; }],
    ['a path as a file name', (draft) => { draft.stills.push({ id: randomUUID(), trackId: draft.tracks[0]!.id, t: 0, file: '../x.jpg', createdAt: draft.createdAt, removedAt: null }); }],
    ['a new id', (draft) => { draft.id = randomUUID(); }],
    ['a new department', (draft) => { draft.department.name = 'Other'; }],
    ['a new date', (draft) => { draft.createdAt = '2020-01-01T00:00:00.000Z'; }],
    ['a new hospital number', (draft) => { draft.patient.hospitalNumber = 'Z9'; }],
    ['a removed track', (draft) => { draft.tracks.length = 0; }],
    ['a replaced file', (draft) => { draft.tracks[0]!.file = 'b.mp4'; }],
    ['a replaced hash', (draft) => { draft.tracks[0]!.sha256 = 'b'.repeat(64); }],
  ];

  it.each(refused)('changes nothing for %s', async (_name, change) => {
    const { store, id, path, before } = await setup();
    const entries = (await store.audit(null)).entries.length;
    await expect(store.update(id, { action: 'edit', detail: '' }, change)).rejects.toThrow(/./u);
    await expect(readFile(path, 'utf8')).resolves.toBe(before);
    await expect(store.get(id)).resolves.toStrictEqual(JSON.parse(before));
    expect((await store.audit(null)).entries).toHaveLength(entries);
  });

  it('changes nothing and leaves no temp file when the rename fails', async () => {
    const { store, id, path, before } = await setup();
    vi.mocked(rename).mockRejectedValue(Object.assign(new Error('full'), { code: 'ENOSPC' }));
    await expect(store.update(id, { action: 'edit', detail: '' }, (draft) => { draft.doctor = 'Other'; })).rejects.toThrow('full');
    vi.mocked(rename).mockReset();
    const real = await vi.importActual<typeof Fs>('node:fs/promises');
    vi.mocked(rename).mockImplementation(real.rename);
    await expect(readFile(path, 'utf8')).resolves.toBe(before);
    expect((await readdir(dirname(path))).filter((name) => name.endsWith('.tmp'))).toStrictEqual([]);
  });

  it('retries a rename that antivirus blocks for a moment', async () => {
    const { store, id } = await setup();
    const blocked = Object.assign(new Error('busy'), { code: 'EPERM' });
    vi.mocked(rename).mockRejectedValueOnce(blocked).mockRejectedValueOnce(blocked);
    await store.update(id, { action: 'edit', detail: '' }, (draft) => { draft.doctor = 'Other'; });
    expect((await store.get(id)).doctor).toBe('Other');
  });

  it('lands all of 50 updates made at once', async () => {
    const { store, id } = await setup();
    await Promise.all(Array.from({ length: 50 }, (_, i) => store.update(id, { action: 'cut.add', detail: String(i) }, (draft) => {
      draft.cuts.push({ id: randomUUID(), in: i, out: i + 0.5, by: 'user', acceptedBy: 'tester', createdAt: draft.createdAt, restoredAt: null });
    })));
    expect((await store.get(id)).cuts).toHaveLength(50);
    const log = await store.audit(id);
    expect(log.intact).toBe(true);
    expect(log.entries.filter((entry) => entry.action === 'cut.add')).toHaveLength(50);
  });

  it('keeps an edit made to the file outside the app', async () => {
    const { store, id, path, before } = await setup();
    await writeFile(path, before.replace('Dr Sen', 'Dr Iyer'));
    await store.update(id, { action: 'edit', detail: '' }, (draft) => { draft.procedure = 'Colonoscopy'; });
    await expect(store.get(id)).resolves.toMatchObject({ doctor: 'Dr Iyer', procedure: 'Colonoscopy' });
  });

  it('never touches a damaged case.json', async () => {
    const { store, id, path } = await setup();
    const damaged = '{"version":1, broken';
    await writeFile(path, damaged);
    await expect(store.update(id, { action: 'edit', detail: '' }, () => undefined)).rejects.toThrow('can\'t be read');
    await expect(store.list()).resolves.toStrictEqual([]);
    const again = await open();
    await expect(again.list()).resolves.toStrictEqual([]);
    await expect(readFile(path, 'utf8')).resolves.toBe(damaged);
    expect(warnings.join(' ')).not.toContain('Asha');
  });
});

describe('index', () => {
  it('does not follow a junction out of the root', async () => {
    const outside = await createStore({ settingsFile: join(temp, 'b', 'settings.json'), defaultRoot: join(temp, 'outside'), operator: 'tester', now: () => clock });
    const { id } = await newCase(outside);
    const store = await open();
    await symlink(join(temp, 'outside', 'Endoscopy'), join(root, 'Linked'), 'junction');
    const again = await open();
    await expect(again.list()).resolves.toStrictEqual([]);
    await expect(again.get(id)).rejects.toThrow('no longer');
    await symlink(join(temp, 'outside', 'Endoscopy'), join(root, 'Endoscopy'), 'junction');
    await expect(newCase(store)).rejects.toThrow('link or file');
    await expect(outside.list()).resolves.toHaveLength(1);
  });

  it('stops using a case folder swapped for a junction, and a recordings folder that leads away', async () => {
    const store = await open();
    const { id } = await newCase(store);
    const folders = await store.folders(id);
    await mkdir(join(temp, 'away'));
    await rm(folders.recordings, { recursive: true });
    await symlink(join(temp, 'away'), folders.recordings, 'junction');
    await expect(store.folders(id)).rejects.toThrow('has a link or file');
    await rm(folders.recordings, { recursive: true });
    await rename(folders.root, join(temp, 'moved'));
    await symlink(join(temp, 'moved'), folders.root, 'junction');
    await expect(store.get(id)).rejects.toThrow('can\'t be read');
  });

  it('keeps the first of two copies of a case', async () => {
    const store = await open();
    const { id } = await newCase(store);
    const path = await caseJson(store, id);
    const copy = join(root, 'Endoscopy', '2026', 'H100', 'zz-copy');
    await mkdir(copy);
    await writeFile(join(copy, 'case.json'), await readFile(path));
    const again = await open();
    await expect(again.list()).resolves.toHaveLength(1);
    expect((await again.folders(id)).root).toBe(dirname(path));
    expect(warnings.join(' ')).toContain('zz-copy: it is a second copy');
  });
});
