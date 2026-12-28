// window.endocare for the browser demo. The screens are the app's own; only this file differs.
// With an API (see saves.ts) case details are saved online and videos stay in this browser.
// Without one everything lives in memory and a reload starts afresh.
import { argumentSchemas } from '../common/endocare/schemas.ts';
import { activeCuts, caseDuration } from '../common/endocare/timeline.ts';
import type { AuditEntry, CaseFile, Channel, EndoCareApi, EndoCareBridge, EndoCareEvents, PickResult, RecordingStatus, Settings, Track } from '../common/endocare/types.ts';
import { methods } from '../common/endocare/types.ts';
import endoscopy from './media/endoscopy.mp4';
import room from './media/room.mp4';
import ultrasound from './media/ultrasound.mp4';
import vitals from './media/vitals.mp4';
import { isNewWorkspace, isSaved, loadWorkspace, saveCase, saveDepartments, saves } from './saves.ts';
import { media } from './types.ts';
import { findVideo, keepVideo } from './videos.ts';

const samples = [endoscopy, ultrasound, vitals, room];
const who = 'Browser demo';
const now = () => new Date().toISOString();
const newId = () => crypto.randomUUID();
const wait = (ms: number) => new Promise((resolve) => { setTimeout(resolve, ms); });
const appOnly = (what: string) => new Error(`${what} works in the installed app, not in this browser demo.`);

const settings: Settings = {
  storageRoot: saves ? 'Case details are saved online. Videos stay in this browser' : 'Browser demo, nothing is saved',
  departments: [{ id: newId(), name: 'Endoscopy', channels: ['Endoscopy', 'Ultrasound', 'Vitals', 'Room'].map((name, i) => ({ id: newId(), name, device: `simulated:${i + 1}` })) }],
  idle: { minSeconds: 20, marginSeconds: 5 },
};
const cases = new Map<string, CaseFile>();
const audit: AuditEntry[] = [];
const picked = new Map<string, { file: File, duration: number, width: number, height: number }>();
const listeners = new Map<string, Set<(payload: never) => void>>();
let recording: { status: RecordingStatus, channels: Channel[], marks: number[], startedAt: number, stop: () => void } | null = null;

function emit<K extends keyof EndoCareEvents>(event: K, payload: EndoCareEvents[K]) {
  const group = listeners.get(event) ?? [];
  for (const listener of group) (listener as (value: EndoCareEvents[K]) => void)(payload);
}

const log = (action: string, caseId: string | null) => { audit.push({ at: now(), who, action, caseId, detail: '' }); };

function open(caseId: string) {
  const file = cases.get(caseId);
  if (file == null) throw new Error('That case is no longer here.');
  return file;
}

function find<T extends { id: string }>(items: T[], id: string) {
  const item = items.find((candidate) => candidate.id === id);
  if (item == null) throw new Error('That is no longer here.');
  return item;
}

const samplesOf = (file: CaseFile) => Object.fromEntries(file.tracks.flatMap(({ id }) => {
  const sample = samples.indexOf(media.get(`${file.id}/track/${id}`) ?? '');
  return sample === -1 ? [] : [[id, sample]];
}));

let last: Promise<unknown> = Promise.resolve();

/** One change at a time, so each starts from the one before it. */
function inTurn<T>(work: () => Promise<T>) {
  const next = last.then(work);
  last = next.catch(() => null);
  return next;
}

/** The first change makes the workspace and saves the sample cases with it. Visitors who only look leave nothing behind. */
async function saveFirst() {
  if (isNewWorkspace()) await saveDepartments(settings.departments);
  for (const file of cases.values()) {
    if (!isSaved(file.id)) await saveCase(file, 'case.create', samplesOf(file)); // eslint-disable-line no-await-in-loop
  }
}

/** Saved before it is shown, so what is on screen is what was kept. */
async function keep(file: CaseFile, action: string) {
  if (saves) {
    await saveFirst();
    await saveCase(file, action, samplesOf(file));
  }
  cases.set(file.id, file);
  log(action, file.id);
  return structuredClone(file);
}

const change = (caseId: string, action: string, edit: (draft: CaseFile) => void) => inTurn(async () => {
  const draft = structuredClone(open(caseId));
  edit(draft);
  return keep(draft, action);
});

async function load(url: string, t: number) {
  const video = document.createElement('video');
  Object.assign(video, { muted: true, preload: 'auto', src: url });
  await new Promise((resolve, reject) => {
    video.addEventListener('loadeddata', resolve, { once: true });
    video.addEventListener('error', () => reject(new Error('This browser can\'t play that file.')), { once: true });
  });
  if (t > 0) {
    video.currentTime = Math.min(t, Math.max(0, video.duration - 0.05));
    await new Promise((resolve) => { video.addEventListener('seeked', resolve, { once: true }); });
  }
  return video;
}

function jpeg(video: HTMLVideoElement, width: number) {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = Math.round(width * (video.videoHeight / video.videoWidth));
  canvas.getContext('2d')?.drawImage(video, 0, 0, canvas.width, canvas.height);
  return new Promise<Blob>((resolve, reject) => {
    canvas.toBlob((blob) => { if (blob == null) reject(new Error('No picture could be taken.')); else resolve(blob); }, 'image/jpeg', 0.85);
  });
}

/** Every case that plays a demo video shows the same first picture, so each is drawn once. */
const samplePosters = new Map<string, Promise<string>>();

async function poster(url: string, duration: number) {
  const draw = async (t: number) => URL.createObjectURL(await jpeg(await load(url, t), 480));
  if (!samples.includes(url)) return draw(duration * 0.1);
  const drawn = samplePosters.get(url) ?? draw(9);
  samplePosters.set(url, drawn);
  return drawn;
}

async function addTrack(caseId: string, channel: Channel, url: string, source: Track['source'], size: { duration: number, width: number, height: number, bytes: number }): Promise<Track> {
  const id = newId();
  media.set(`${caseId}/track/${id}`, url);
  media.set(`${caseId}/poster/${id}`, await poster(url, size.duration));
  return { id, channelId: channel.id, channelName: channel.name, file: `track-${id}.mp4`, playbackFile: null, offset: 0, fps: 30, codec: 'h264', sha256: '0'.repeat(64), source, ...size };
}

const sampleSize = (duration: number) => ({ duration, width: 640, height: 360, bytes: 0 });

async function drawStill(caseId: string, stillId: string, track: Track, t: number) {
  const video = await load(media.get(`${caseId}/track/${track.id}`) ?? '', t - track.offset);
  media.set(`${caseId}/still/${stillId}`, URL.createObjectURL(await jpeg(video, video.videoWidth)));
}

async function takeStills(caseId: string, t: number, trackIds: string[]) {
  const tracks = open(caseId).tracks.filter((track) => trackIds.includes(track.id) && t >= track.offset && t < track.offset + track.duration);
  if (tracks.length === 0) throw new Error('No channel has a picture at this moment.');
  const stills = await Promise.all(tracks.map(async (track) => {
    const id = newId();
    await drawStill(caseId, id, track, t);
    return { id, trackId: track.id, t, file: `still-${id}.jpg`, createdAt: now(), removedAt: null };
  }));
  return change(caseId, 'still.take', (draft) => { draft.stills.push(...stills); });
}

async function offer(files: File[]): Promise<PickResult> {
  const result: PickResult = { files: [], rejected: [] };
  for (const file of files) {
    try {
      // eslint-disable-next-line no-await-in-loop
      const { duration, videoWidth: width, videoHeight: height } = await load(URL.createObjectURL(file), 0);
      const token = newId();
      picked.set(token, { file, duration, width, height });
      result.files.push({ token, name: file.name, bytes: file.size, duration, width, height, codec: '', startedAt: null });
    } catch {
      result.rejected.push({ name: file.name, reason: 'This browser can\'t play it. The installed app may.' });
    }
  }
  return result;
}

function choose() {
  return new Promise<File[]>((resolve) => {
    const input = Object.assign(document.createElement('input'), { type: 'file', accept: 'video/*', multiple: true });
    input.addEventListener('change', () => resolve([...input.files ?? []]));
    input.addEventListener('cancel', () => resolve([]));
    input.click();
  });
}

async function showPreview(channelId: string, video: HTMLVideoElement) {
  const blob = await jpeg(video, 640);
  emit('preview', { channelId, jpeg: new Uint8Array(await blob.arrayBuffer()) });
}

const api: EndoCareApi = {
  getInfo: async () => ({ version: 'demo', operator: saves ? 'Demo, made-up patients only' : 'Browser demo, nothing is saved', ffmpeg: 'ready', freeBytes: (await navigator.storage.estimate()).quota ?? 0, recordingCaseId: recording?.status.caseId ?? null }),
  getSettings: async () => structuredClone(settings),
  saveDepartments: async (departments) => {
    if (recording != null) throw new Error('Stop the recording before changing channels.');
    return inTurn(async () => {
      if (saves) {
        await saveFirst();
        await saveDepartments(departments);
      }
      settings.departments = departments;
      log('settings.departments', null);
      emit('settings', structuredClone(settings));
      return structuredClone(settings);
    });
  },
  chooseStorageRoot: async () => { throw appOnly('Choosing a folder'); },

  listCases: async () => cases.values().map((file) => ({
    id: file.id,
    patient: file.patient,
    departmentId: file.department.id,
    departmentName: file.department.name,
    procedure: file.procedure,
    doctor: file.doctor,
    createdAt: file.createdAt,
    duration: caseDuration(file.tracks),
    trackCount: file.tracks.length,
    stillCount: file.stills.filter((still) => still.removedAt == null).length,
    trashCount: activeCuts(file.cuts).length,
    posterTrackId: file.tracks[0]?.id ?? null,
  })).toArray().toSorted((a, b) => b.createdAt.localeCompare(a.createdAt)),
  createCase: async ({ patient, departmentId, procedure, doctor }) => {
    const { id, name } = find(settings.departments, departmentId);
    const file: CaseFile = { version: 1, id: newId(), patient, department: { id, name }, procedure, doctor, createdAt: now(), tracks: [], cuts: [], stills: [], exports: [], idle: { status: 'unchecked', in: null, out: null, reason: null } };
    return inTurn(() => keep(file, 'case.create'));
  },
  getCase: async (caseId) => structuredClone(open(caseId)),
  updatePatient: async (caseId, details) => change(caseId, 'case.edit', (draft) => { Object.assign(draft, details); }),
  revealCase: async () => { throw appOnly('Showing the folder'); },

  pickVideos: async () => offer(await choose()),
  importVideos: async (caseId, jobId, files) => {
    const { channels } = find(settings.departments, open(caseId).department.id);
    const tracks: Track[] = [];
    for (const [i, { token, channelId }] of files.entries()) {
      const chosen = picked.get(token);
      if (chosen == null) throw new Error('Choose the files again.');
      const { file, ...size } = chosen;
      emit('progress', { jobId, kind: 'import', fraction: i / files.length, label: file.name });
      // eslint-disable-next-line no-await-in-loop
      const track = await addTrack(caseId, find(channels, channelId), URL.createObjectURL(file), 'imported', { ...size, bytes: file.size });
      // eslint-disable-next-line no-await-in-loop
      if (saves) await keepVideo(track.id, file);
      tracks.push(track);
    }
    return change(caseId, 'video.import', (draft) => { draft.tracks.push(...tracks); });
  },
  setTrackOffset: async (caseId, trackId, offset) => change(caseId, 'video.offset', (draft) => { find(draft.tracks, trackId).offset = offset; }),

  addCut: async (caseId, range) => change(caseId, 'cut.add', (draft) => {
    draft.cuts.push({ id: newId(), in: range.in, out: Math.min(range.out, caseDuration(draft.tracks)), by: 'user', acceptedBy: who, createdAt: now(), restoredAt: null });
  }),
  restoreCut: async (caseId, cutId) => change(caseId, 'cut.restore', (draft) => { find(draft.cuts, cutId).restoredAt = now(); }),
  trashCutAgain: async (caseId, cutId) => change(caseId, 'cut.trash', (draft) => { find(draft.cuts, cutId).restoredAt = null; }),
  listTrash: async () => cases.values().flatMap((file) => {
    const shared = { caseId: file.id, patient: file.patient, departmentName: file.department.name, caseCreatedAt: file.createdAt };
    return [
      ...activeCuts(file.cuts).map((cut) => ({ ...shared, item: { kind: 'cut' as const, cut } })),
      ...file.stills.filter((still) => still.removedAt != null).map((still) => ({ ...shared, item: { kind: 'still' as const, still } })),
    ];
  }).toArray(),

  takeStills,
  removeStill: async (caseId, stillId) => change(caseId, 'still.trash', (draft) => { find(draft.stills, stillId).removedAt = now(); }),
  restoreStill: async (caseId, stillId) => change(caseId, 'still.restore', (draft) => { find(draft.stills, stillId).removedAt = null; }),

  // The installed app looks at every frame. Here the answer for the sample recording is the one the app gave.
  findIdleEnd: async (caseId) => change(caseId, 'idle.check', (draft) => {
    const [first] = draft.tracks;
    const isWholeSample = first != null && media.get(`${caseId}/track/${first.id}`) === endoscopy && first.duration === 90;
    draft.idle = isWholeSample ? { status: 'suggested', in: 70, out: 90, reason: 'Endoscopy went blank 25 s before the end' } : { status: 'none', in: null, out: null, reason: null };
  }),
  answerIdle: async (caseId, answer) => change(caseId, `idle.${answer}`, (draft) => {
    const { in: from, out: to } = draft.idle;
    draft.idle.status = answer === 'accept' ? 'accepted' : 'dismissed';
    if (answer === 'accept' && from != null && to != null) draft.cuts.push({ id: newId(), in: from, out: to, by: 'idle', acceptedBy: who, createdAt: now(), restoredAt: null });
  }),

  exportCase: async () => { throw appOnly('Export'); },
  revealExport: async () => { throw appOnly('Showing the folder'); },
  cancelJob: async () => undefined,
  verifyCase: async () => { throw appOnly('Checking the files'); },
  listAudit: async (caseId) => ({ entries: audit.filter((entry) => caseId == null || entry.caseId === caseId), intact: true }),

  listDevices: async () => samples.map((_, i) => ({ id: `simulated:${i + 1}`, name: `Test picture ${i + 1}`, simulated: true })),
  startRecording: async (caseId) => {
    if (recording != null) throw new Error('A recording is already running.');
    const { channels } = find(settings.departments, open(caseId).department.id);
    if (channels.length === 0) throw new Error('Add a channel in Settings first.');
    const playing = await Promise.all(channels.map((_, i) => load(samples[i % samples.length]!, 0)));
    await Promise.all(playing.map((video) => Object.assign(video, { loop: true }).play()));
    const startedAt = performance.now();
    const status: RecordingStatus = { caseId, startedAt: now(), state: 'recording', stillCount: 0, channels: channels.map(({ id, name }) => ({ channelId: id, channelName: name, state: 'recording', seconds: 0, bytes: 0, error: null })) };
    const pictures = setInterval(() => {
      for (const [i, video] of playing.entries()) {
        showPreview(channels[i]!.id, video);
      }
    }, 125);
    const clock = setInterval(() => {
      for (const channel of status.channels) channel.seconds = (performance.now() - startedAt) / 1000;
      emit('recording', structuredClone(status));
    }, 500);
    recording = { status, channels, marks: [], startedAt, stop: () => { clearInterval(pictures); clearInterval(clock); for (const video of playing) video.pause(); } };
    log('record.start', caseId);
    emit('recording', structuredClone(status));
    return structuredClone(status);
  },
  markStill: async () => {
    if (recording == null) throw new Error('Nothing is being recorded.');
    recording.marks.push((performance.now() - recording.startedAt) / 1000);
    recording.status.stillCount = recording.marks.length;
    emit('recording', structuredClone(recording.status));
    return structuredClone(recording.status);
  },
  stopRecording: async () => {
    if (recording == null) throw new Error('Nothing is being recorded.');
    const { status: { caseId }, channels, marks, startedAt, stop } = recording;
    // The samples are 90 s long, so a longer demo recording ends there.
    const duration = Math.min(89.9, (performance.now() - startedAt) / 1000);
    stop();
    recording = null;
    const tracks = await Promise.all(channels.map((channel, i) => addTrack(caseId, channel, samples[i % samples.length]!, 'recorded', sampleSize(duration))));
    await change(caseId, 'record.stop', (draft) => { draft.tracks.push(...tracks); });
    for (const t of marks) await takeStills(caseId, Math.min(t, duration - 0.1), tracks.map(({ id }) => id)); // eslint-disable-line no-await-in-loop
    await wait(300);
    emit('recording', null);
    return structuredClone(open(caseId));
  },
};

/** The same checks the app's main process makes on every call. */
const checked = Object.fromEntries(methods.map((method) => [method, async (...args: unknown[]) => {
  const result = argumentSchemas[method].safeParse(args);
  if (!result.success) throw new Error(result.error.issues[0]?.message ?? 'Check what you entered.');
  return (api[method] as (...values: unknown[]) => Promise<unknown>)(...result.data);
}])) as unknown as EndoCareApi;

export const bridge: EndoCareBridge = {
  ...checked,
  pickDropped: offer,
  on: (event, listener) => {
    const group = listeners.get(event) ?? new Set();
    listeners.set(event, group);
    group.add(listener);
    return () => { group.delete(listener); };
  },
};

function addSampleCase(patient: CaseFile['patient'], procedure: string, doctor: string): CaseFile {
  const [{ id, name }] = settings.departments as [Settings['departments'][number]];
  const file: CaseFile = { version: 1, id: newId(), patient, department: { id, name }, procedure, doctor, createdAt: now(), tracks: [], cuts: [], stills: [], exports: [], idle: { status: 'unchecked', in: null, out: null, reason: null } };
  cases.set(file.id, file);
  log('case.create', file.id);
  return file;
}

async function addSampleCases() {
  addSampleCase({ hospitalNumber: 'DEMO-1002', name: 'Ravi Kumar', age: 61, sex: 'M' }, 'Upper GI endoscopy', 'Dr Iyer');
  const file = addSampleCase({ hospitalNumber: 'DEMO-1001', name: 'Asha Rao', age: 54, sex: 'F' }, 'Colonoscopy', 'Dr Mehta');
  file.tracks = await Promise.all(settings.departments[0]!.channels.map((channel, i) => addTrack(file.id, channel, samples[i]!, 'imported', sampleSize(90))));
  file.cuts.push({ id: newId(), in: 12, out: 20, by: 'user', acceptedBy: who, createdAt: now(), restoredAt: null });
  log('video.import', file.id);
}

/** Puts back the pictures and videos of a saved case. One that can't be shown is left blank, the rest still open. */
async function addMedia(file: CaseFile, sampleOf: Record<string, number>) {
  await Promise.allSettled(file.tracks.map(async (track) => {
    const sample = sampleOf[track.id];
    const video = sample == null ? await findVideo(track.id) : null;
    const url = sample == null ? video && URL.createObjectURL(video) : samples[sample];
    if (url == null) return;
    media.set(`${file.id}/track/${track.id}`, url);
    media.set(`${file.id}/poster/${track.id}`, await poster(url, track.duration));
  }));
  await Promise.allSettled(file.stills.map(async (still) => drawStill(file.id, still.id, find(file.tracks, still.trackId), still.t)));
}

/** What this browser saved before or, on a first visit, the two sample cases. */
export async function start() {
  const workspace = saves ? await loadWorkspace() : null;
  if (workspace == null) {
    await addSampleCases();
    return;
  }
  settings.departments = workspace.departments;
  for (const { case: file } of workspace.cases) cases.set(file.id, file);
  audit.push(...workspace.audit.map((entry) => ({ ...entry, who, detail: '' })));
  await Promise.all(workspace.cases.map(({ case: file, samples: sampleOf }) => addMedia(file, sampleOf)));
}
