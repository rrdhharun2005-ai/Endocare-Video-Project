// Settings and patients' cases on disk. case.json is the only truth: it is read again for every question and every change.
import { randomUUID } from 'node:crypto';
import { lstat, mkdir, readdir, realpath, rename, rmdir } from 'node:fs/promises';
import { userInfo } from 'node:os';
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';

import { caseSchema, departmentsSchema, patientSchema, settingsSchema } from '../../common/endocare/schemas.ts';
import { activeCuts, caseDuration } from '../../common/endocare/timeline.ts';
import type { CaseFile, CaseSummary, Department, NewCase, Settings, TrashEntry } from '../../common/endocare/types.ts';
import { createAuditLog, errorCode, parseJson, readText, writeAtomic } from './audit.ts';
import type { Store } from './services.ts';
import { UserError } from './services.ts';

interface Options { settingsFile: string, defaultRoot: string, operator?: string, now?: () => Date }
interface Place { root: string, folder: string }

const gone = () => new UserError('That case is no longer in the storage folder.');
const unreachable = () => new UserError('The storage folder can\'t be reached. Check the drive is connected, then try again.');
const subfolders = ['recordings', 'stills', 'exports'] as const;

function defaultSettings(root: string): Settings {
  const channels = ['Endoscopy', 'Ultrasound', 'Vitals', 'Room'].map((name, index) => ({ id: randomUUID(), name, device: `simulated:${index + 1}` }));
  return { storageRoot: root, departments: [{ id: randomUUID(), name: 'Endoscopy', channels }], idle: { minSeconds: 20, marginSeconds: 5 } };
}

/** A department name as a folder name that is safe on Windows. */
function slug(name: string) {
  const safe = name.normalize('NFKD').replaceAll(/\p{M}/gu, '').replaceAll(/[^A-Za-z0-9-]+/gu, '-').slice(0, 40).replaceAll(/^-+|-+$/gu, '');
  if (safe === '') return 'Department';
  return /^(?:con|prn|aux|nul|com\d|lpt\d)$/iu.test(safe) ? `${safe}-dept` : safe;
}

function stamp(date: Date) {
  const two = (value: number) => String(value).padStart(2, '0');
  return `${date.getFullYear()}-${two(date.getMonth() + 1)}-${two(date.getDate())}_${two(date.getHours())}${two(date.getMinutes())}${two(date.getSeconds())}`;
}

/** True if the path is where it says it is: inside the root, with no link or junction leading elsewhere. */
async function isInside(root: string, path: string) {
  const [realRoot, real] = await Promise.all([realpath(root), realpath(path)]);
  // Windows ignores case: a folder made as "ab1" may already be "AB1" on disk.
  return real.toLowerCase() === join(realRoot, relative(root, path)).toLowerCase();
}

/** Real folders only. Links and junctions report themselves as links, not directories. */
async function childFolders(path: string) {
  const entries = await readdir(path, { withFileTypes: true });
  return entries.filter((entry) => entry.isDirectory()).map((entry) => join(path, entry.name)).toSorted();
}

/** The case in this folder, or null if there is no readable, valid case.json. Never writes. */
/** Far more than a real case needs. A planted giant must not fill the memory. */
const largestCaseFile = 20 * 1024 * 1024;

async function readCase(root: string, folder: string): Promise<CaseFile | null> {
  try {
    const path = join(folder, 'case.json');
    const info = await lstat(path);
    if (!info.isFile() || info.size > largestCaseFile || !await isInside(root, folder)) return null;
    const result = caseSchema.safeParse(parseJson(await readText(path) ?? ''));
    return result.success ? result.data : null;
  } catch {
    return null;
  }
}

// eslint-disable-next-line no-console
const skipped = (root: string, folder: string, why: string) => console.warn(`EndoCare skipped ${relative(root, folder).split(sep).join('/')}: ${why}`);

/** Every case under root, at department/year/hospital number/time, by id. */
async function scan(root: string) {
  let folders = [root];
  for (let depth = 0; depth < 4; depth += 1) {
    const found: string[] = [];
    for (const folder of folders) {
      try {
        found.push(...await childFolders(folder));
      } catch (error) {
        if (folder === root) throw error;
        skipped(root, folder, 'the folder can\'t be opened');
      }
    }
    folders = found;
  }

  const index = new Map<string, Place>();
  for (const folder of folders) {
    const file = await readCase(root, folder);
    if (file == null) {
      // A folder without a case.json is not a case. One that has it but can't be read is worth saying.
      if (await lstat(join(folder, 'case.json')).catch(() => null) != null) skipped(root, folder, 'case.json is damaged or unreadable');
    } else if (index.has(file.id)) {
      skipped(root, folder, 'it is a second copy of a case already listed');
    } else {
      index.set(file.id, { root, folder });
    }
  }
  return index;
}

/** Makes root/a/b/... one level at a time, refusing to step through a link. */
async function makeFolders(root: string, names: string[]) {
  let path = root;
  for (const name of names) {
    path = join(path, name);
    try {
      await mkdir(path);
    } catch (error) {
      if (errorCode(error) !== 'EEXIST') throw error;
    }
    const info = await lstat(path);
    if (!info.isDirectory()) throw new UserError(`The storage folder has a link or file where the folder "${name}" should be. Move it away, then try again.`);
  }
  return path;
}

/** A new folder that nobody else has: name, name-2, name-3 and so on. */
async function claimFolder(parent: string, name: string) {
  for (let attempt = 1; ; attempt += 1) {
    const path = join(parent, attempt === 1 ? name : `${name}-${attempt}`);
    try {
      await mkdir(path);
      return path;
    } catch (error) {
      if (errorCode(error) !== 'EEXIST') throw error;
    }
  }
}

const writeCase = (folder: string, file: CaseFile) => writeAtomic(join(folder, 'case.json'), `${JSON.stringify(file, null, 2)}\n`);

/** What a change may never touch: the things that say whose case it is and which recordings are its own. */
function checkKept(before: CaseFile, after: CaseFile) {
  const sameIdentity = after.id === before.id
    && after.createdAt === before.createdAt
    && after.patient.hospitalNumber === before.patient.hospitalNumber
    && after.department.id === before.department.id
    && after.department.name === before.department.name;
  if (!sameIdentity) throw new UserError('A case\'s hospital number, department and date can\'t change.');

  const tracks = new Map(after.tracks.map((track) => [track.id, track]));
  const keptTracks = tracks.size === after.tracks.length && before.tracks.every((old) => {
    const track = tracks.get(old.id);
    return track != null && track.file === old.file && track.sha256 === old.sha256;
  });
  if (!keptTracks) throw new UserError('Recordings can\'t be removed or replaced.');
}

function summarise(file: CaseFile, departments: Department[]): CaseSummary {
  const channels = departments.find(({ id }) => id === file.department.id)?.channels ?? [];
  const poster = channels.map((channel) => file.tracks.find((track) => track.channelId === channel.id)).find((track) => track != null) ?? file.tracks[0];
  const removed = file.stills.filter((still) => still.removedAt != null).length;
  return {
    id: file.id,
    patient: file.patient,
    departmentId: file.department.id,
    departmentName: file.department.name,
    procedure: file.procedure,
    doctor: file.doctor,
    createdAt: file.createdAt,
    duration: caseDuration(file.tracks),
    trackCount: file.tracks.length,
    stillCount: file.stills.length - removed,
    trashCount: activeCuts(file.cuts).length + removed,
    posterTrackId: poster?.id ?? null,
  };
}

function trashOf(file: CaseFile) {
  const shared = { caseId: file.id, patient: file.patient, departmentName: file.department.name, caseCreatedAt: file.createdAt };
  const cuts = activeCuts(file.cuts).map((cut) => ({ at: cut.createdAt, entry: { ...shared, item: { kind: 'cut', cut } } satisfies TrashEntry }));
  const stills = file.stills.flatMap((still) => (still.removedAt == null ? [] : [{ at: still.removedAt, entry: { ...shared, item: { kind: 'still', still } } satisfies TrashEntry }]));
  return [...cuts, ...stills];
}

/** Reads the settings, writing defaults on first run. A damaged file is kept under another name. */
async function loadSettings(settingsFile: string, defaultRoot: string, now: () => Date) {
  // A file that exists but can't be opened throws here, and is left alone.
  const text = await readText(settingsFile);
  if (text != null) {
    const result = settingsSchema.safeParse(parseJson(text));
    if (result.success) return { settings: result.data, damaged: false };
    await rename(settingsFile, `${settingsFile}.damaged-${stamp(now())}-${randomUUID().slice(0, 8)}`);
  }
  const settings = settingsSchema.parse(defaultSettings(resolve(defaultRoot)));
  await mkdir(dirname(settingsFile), { recursive: true });
  await writeAtomic(settingsFile, JSON.stringify(settings, null, 2));
  return { settings, damaged: text != null };
}

export async function createStore({ settingsFile, defaultRoot, operator, now = () => new Date() }: Options): Promise<Store> {
  const loaded = await loadSettings(settingsFile, defaultRoot, now);
  let { settings } = loaded;
  const audit = createAuditLog({ headFile: join(dirname(settingsFile), 'audit-head.json'), who: operator ?? userInfo().username, now });
  const queues = new Map<string, Promise<unknown>>();
  let index = new Map<string, Place>();
  let scanned = false;
  let missedEntry = false;
  let settingsQueue: Promise<unknown> = Promise.resolve();

  /** Never throws: by the time we log, the thing has happened, and saying it failed would be untrue. */
  async function record(root: string, entry: { action: string, caseId: string | null, detail: string }) {
    try {
      await audit.append(root, entry);
    } catch (error) {
      missedEntry = true;
      // eslint-disable-next-line no-console
      console.error(`EndoCare could not write the audit log (${errorCode(error) ?? 'unknown error'})`);
    }
  }

  async function openRoot(root: string) {
    await mkdir(root, { recursive: true });
    return scan(root);
  }

  /** Scans if the folder wasn't there before, so a drive plugged in late just works. */
  async function ready() {
    const root = settings.storageRoot;
    try {
      // An unplugged drive must say so, not show an empty list.
      if (scanned) {
        await lstat(root);
        return;
      }
      const found = await openRoot(root);
      // Another call may have finished first and added cases since.
      if (!scanned && root === settings.storageRoot) [index, scanned] = [found, true];
    } catch {
      throw unreachable();
    }
  }

  async function load(caseId: string) {
    await ready();
    const place = index.get(caseId);
    if (place == null) throw gone();
    const file = await readCase(place.root, place.folder);
    if (file?.id === caseId) return { ...place, file };
    if (await lstat(join(place.folder, 'case.json')).catch(() => null) == null) throw gone();
    throw new UserError('This case\'s file can\'t be read. Nothing has been changed. Ask for help before using this case.');
  }

  async function readAll() {
    await ready();
    const files: CaseFile[] = [];
    for (const [id, { root, folder }] of index) {
      const file = await readCase(root, folder);
      if (file?.id === id) files.push(file);
      else skipped(root, folder, 'case.json is missing or damaged');
    }
    return files;
  }

  function inTurn<T>(caseId: string, work: () => Promise<T>): Promise<T> {
    const result = (queues.get(caseId) ?? Promise.resolve()).then(work);
    const settled = result.catch(() => undefined).finally(() => {
      if (queues.get(caseId) === settled) queues.delete(caseId);
    });
    queues.set(caseId, settled);
    return result;
  }

  function changeSettings(change: () => Promise<Settings>) {
    const result = settingsQueue.then(change);
    settingsQueue = result.catch(() => undefined);
    return result;
  }

  async function saveSettings(next: Settings) {
    const checked = settingsSchema.parse(next);
    await writeAtomic(settingsFile, JSON.stringify(checked, null, 2));
    settings = checked;
    return structuredClone(checked);
  }

  async function create(input: NewCase) {
    await ready();
    const { storageRoot: root, departments } = settings;
    const department = departments.find(({ id }) => id === input.departmentId);
    if (department == null) throw new UserError('That department is no longer here. Choose another.');
    const created = now();
    const file = caseSchema.parse({
      version: 1,
      id: randomUUID(),
      patient: patientSchema.parse(input.patient),
      department: { id: department.id, name: department.name },
      procedure: input.procedure,
      doctor: input.doctor,
      createdAt: created.toISOString(),
      tracks: [],
      cuts: [],
      stills: [],
      exports: [],
      idle: { status: 'unchecked', in: null, out: null, reason: null },
    } satisfies CaseFile);

    const parent = await makeFolders(root, [slug(department.name), String(created.getFullYear()), file.patient.hospitalNumber]);
    const folder = await claimFolder(parent, stamp(created));
    try {
      for (const name of subfolders) await mkdir(join(folder, name));
      await writeCase(folder, file);
    } catch (error) {
      // rmdir only removes empty folders, and these are ones we just made.
      for (const path of [...subfolders.map((name) => join(folder, name)), folder]) await rmdir(path).catch(() => undefined);
      throw error;
    }
    if (root === settings.storageRoot) index.set(file.id, { root, folder });
    await record(root, { action: 'case.create', caseId: file.id, detail: '' });
    return file;
  }

  // eslint-disable-next-line no-console
  await ready().catch(() => console.warn('EndoCare can\'t reach the storage folder'));
  if (loaded.damaged) await record(settings.storageRoot, { action: 'settings.reset', caseId: null, detail: 'damaged settings file kept aside' });

  return {
    settings: () => structuredClone(settings),
    saveDepartments: (departments) => changeSettings(async () => {
      const saved = await saveSettings({ ...settings, departments: departmentsSchema.parse(departments) });
      await record(saved.storageRoot, { action: 'settings.departments', caseId: null, detail: `${saved.departments.length} departments` });
      return saved;
    }),
    setStorageRoot: (path) => changeSettings(async () => {
      if (!isAbsolute(path)) throw new UserError('Choose a full folder path.');
      const root = resolve(path);
      let found: Map<string, Place>;
      try {
        found = await openRoot(root);
      } catch {
        throw new UserError('That folder can\'t be opened. Choose another.');
      }
      const saved = await saveSettings({ ...settings, storageRoot: root });
      [index, scanned] = [found, true];
      await record(root, { action: 'settings.storage', caseId: null, detail: `${found.size} cases found` });
      return saved;
    }),

    list: async () => {
      const files = await readAll();
      return files.map((file) => summarise(file, settings.departments)).toSorted((a, b) => b.createdAt.localeCompare(a.createdAt));
    },
    trash: async () => {
      const files = await readAll();
      return files.flatMap((file) => trashOf(file)).toSorted((a, b) => b.at.localeCompare(a.at)).map(({ entry }) => entry);
    },
    create,
    get: async (caseId) => {
      const { file } = await load(caseId);
      return file;
    },
    folders: async (caseId) => {
      const { root, folder } = await load(caseId);
      const paths = { root: folder, recordings: join(folder, 'recordings'), stills: join(folder, 'stills'), exports: join(folder, 'exports') };
      for (const name of subfolders) {
        await makeFolders(folder, [name]);
        if (!await isInside(root, paths[name])) throw new UserError('A folder in this case leads somewhere else. Ask for help before using this case.');
      }
      return paths;
    },
    update: (caseId, log, change) => inTurn(caseId, async () => {
      const { root, folder, file } = await load(caseId);
      const draft = structuredClone(file);
      change(draft);
      const next = caseSchema.parse(draft);
      checkKept(file, next);
      await writeCase(folder, next);
      await record(root, { ...log, caseId });
      return next;
    }),
    log: (entry) => record((entry.caseId == null ? undefined : index.get(entry.caseId)?.root) ?? settings.storageRoot, entry),
    audit: async (caseId) => {
      const result = await audit.read((caseId == null ? undefined : index.get(caseId)?.root) ?? settings.storageRoot, caseId);
      return { entries: result.entries, intact: result.intact && !missedEntry };
    },
  };
}
