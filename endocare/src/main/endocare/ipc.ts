// Every call from the window lands here: right window, known method, arguments that fit the schema, then the work.
import { randomUUID } from 'node:crypto';
import { statfs } from 'node:fs/promises';
import { userInfo } from 'node:os';
import { join } from 'node:path';
import type { BrowserWindow, IpcMainInvokeEvent } from 'electron';
import { app, dialog, ipcMain, shell } from 'electron';
import { z } from 'zod';

import { argumentSchemas, droppedPathsSchema } from '../../common/endocare/schemas.ts';
import { activeCuts, caseDuration } from '../../common/endocare/timeline.ts';
import type { EndoCareApi, JobKind, Still, Track } from '../../common/endocare/types.ts';
import { methods, pageUrl } from '../../common/endocare/types.ts';
import { ffmpegPath } from './files.ts';
import type { MediaKind } from './protocol.ts';
import type { Emit, JobContext, Media, NewStill, Recorder, Store } from './services.ts';
import { UserError } from './services.ts';

interface Parts { window: () => BrowserWindow | null, store: Store, media: Media, recorder: Recorder, emit: Emit, reportError: (error: unknown) => void }

const now = () => new Date().toISOString();

function find<T extends { id: string }>(items: T[], id: string, what: string): T {
  const item = items.find((candidate) => candidate.id === id);
  if (item == null) throw new UserError(`That ${what} is no longer here.`);
  return item;
}

export function createApi({ window, store, media, recorder, emit, reportError }: Parts): EndoCareApi {
  const jobs = new Map<string, AbortController>();

  async function runJob<T>(jobId: string, kind: JobKind, work: (job: JobContext) => Promise<T>): Promise<T> {
    if (jobs.has(jobId)) throw new UserError('That is already running.');
    const controller = new AbortController();
    jobs.set(jobId, controller);
    try {
      return await work({ signal: controller.signal, progress: (fraction, label) => emit('progress', { jobId, kind, fraction, label }) });
    } catch (error) {
      if (controller.signal.aborted) throw new UserError('Stopped. Nothing was changed.');
      throw error;
    } finally {
      jobs.delete(jobId);
    }
  }

  async function saveStills(caseId: string, wanted: NewStill[], detail: string) {
    const [file, folders] = await Promise.all([store.get(caseId), store.folders(caseId)]);
    const take = async ({ trackId, t }: NewStill): Promise<Still> => {
      const track = find(file.tracks, trackId, 'recording');
      const id = randomUUID();
      const name = `still-${id}.jpg`;
      await media.still(join(folders.recordings, track.file), t - track.offset, join(folders.stills, name));
      return { id, trackId, t, file: name, createdAt: now(), removedAt: null };
    };
    // Each picture is an FFmpeg of its own, so a long recording with many marks takes them a few at a time.
    const stills: Still[] = [];
    const failures: unknown[] = [];
    for (let i = 0; i < wanted.length; i += 4) {
      const results = await Promise.allSettled(wanted.slice(i, i + 4).map((still) => take(still)));
      for (const result of results) {
        if (result.status === 'fulfilled') stills.push(result.value);
        else failures.push(result.reason);
      }
    }
    // Keep the pictures that worked. Only when none did is there nothing to show for it.
    if (stills.length === 0 && failures.length > 0) throw failures[0];
    for (const failure of failures) reportError(failure);
    return store.update(caseId, { action: 'still.take', detail }, (draft) => { draft.stills.push(...stills); });
  }

  const hasPictureAt = (track: Track, t: number) => t >= track.offset && t < track.offset + track.duration;

  function notWhileRecording(caseId: string) {
    if (recorder.status()?.caseId === caseId) throw new UserError('Stop the recording first.');
  }

  const setCutRestored = (caseId: string, cutId: string, restoredAt: string | null) => (
    store.update(caseId, { action: restoredAt == null ? 'cut.trash' : 'cut.restore', detail: cutId }, (draft) => {
      find(draft.cuts, cutId, 'part').restoredAt = restoredAt;
    })
  );
  const setStillRemoved = (caseId: string, stillId: string, removedAt: string | null) => (
    store.update(caseId, { action: removedAt == null ? 'still.restore' : 'still.trash', detail: stillId }, (draft) => {
      find(draft.stills, stillId, 'picture').removedAt = removedAt;
    })
  );

  return {
    getInfo: async () => {
      const disk = await statfs(store.settings().storageRoot);
      return {
        version: app.getVersion(),
        operator: userInfo().username,
        ffmpeg: ffmpegPath('ffmpeg') != null && ffmpegPath('ffprobe') != null ? 'ready' : null,
        freeBytes: disk.bavail * disk.bsize,
        recordingCaseId: recorder.status()?.caseId ?? null,
      };
    },
    getSettings: async () => store.settings(),
    saveDepartments: async (departments) => {
      if (recorder.status() != null) throw new UserError('Stop the recording before changing channels.');
      const settings = await store.saveDepartments(departments);
      emit('settings', settings);
      return settings;
    },
    chooseStorageRoot: async () => {
      if (recorder.status() != null) throw new UserError('Stop the recording before moving the storage folder.');
      const parent = window();
      if (parent == null) return store.settings();
      const { canceled, filePaths } = await dialog.showOpenDialog(parent, { title: 'Where should recordings be kept?', properties: ['openDirectory', 'createDirectory'] });
      const path = filePaths[0];
      if (canceled || path == null) return store.settings();
      const settings = await store.setStorageRoot(path);
      emit('settings', settings);
      return settings;
    },

    listCases: () => store.list(),
    createCase: (input) => store.create(input),
    getCase: (caseId) => store.get(caseId),
    updatePatient: (caseId, { patient, procedure, doctor }) => store.update(caseId, { action: 'case.edit', detail: 'patient details' }, (draft) => {
      // The hospital number names the folder, so it is fixed once the case exists.
      if (patient.hospitalNumber !== draft.patient.hospitalNumber) throw new UserError('The hospital number can\'t change once recordings are filed under it.');
      Object.assign(draft, { patient, procedure, doctor });
    }),
    revealCase: async (caseId) => {
      const { root } = await store.folders(caseId);
      shell.showItemInFolder(join(root, 'case.json'));
    },

    pickVideos: async () => {
      const parent = window();
      if (parent == null) return { files: [], rejected: [] };
      const { canceled, filePaths } = await dialog.showOpenDialog(parent, {
        title: 'Choose recordings',
        properties: ['openFile', 'multiSelections'],
        filters: [{ name: 'Video', extensions: ['mp4', 'mov', 'm4v', 'mkv', 'avi', 'wmv', 'mpg', 'mpeg', 'ts'] }],
      });
      return canceled || filePaths.length === 0 ? { files: [], rejected: [] } : media.offer(filePaths);
    },
    importVideos: (caseId, jobId, files) => runJob(jobId, 'import', async (job) => {
      notWhileRecording(caseId);
      const [file, folders] = await Promise.all([store.get(caseId), store.folders(caseId)]);
      const channels = store.settings().departments.find((department) => department.id === file.department.id)?.channels ?? [];
      const named = files.map(({ token, channelId }) => ({ token, channelId, channelName: find(channels, channelId, 'channel').name }));
      const tracks = await media.importFiles(folders.recordings, named, job);
      return store.update(caseId, { action: 'video.import', detail: `${tracks.length} files` }, (draft) => {
        draft.tracks.push(...tracks);
        draft.idle = { status: 'unchecked', in: null, out: null, reason: null };
      });
    }),
    setTrackOffset: (caseId, trackId, offset) => store.update(caseId, { action: 'video.offset', detail: `${trackId} ${offset.toFixed(3)}` }, (draft) => {
      find(draft.tracks, trackId, 'recording').offset = offset;
    }),

    addCut: (caseId, range) => store.update(caseId, { action: 'cut.add', detail: `${range.in.toFixed(3)}-${range.out.toFixed(3)}` }, (draft) => {
      const duration = caseDuration(draft.tracks);
      if (range.in >= duration) throw new UserError('That part is past the end of the recording.');
      draft.cuts.push({ id: randomUUID(), in: range.in, out: Math.min(range.out, duration), by: 'user', acceptedBy: userInfo().username, createdAt: now(), restoredAt: null });
    }),
    restoreCut: (caseId, cutId) => setCutRestored(caseId, cutId, now()),
    trashCutAgain: (caseId, cutId) => setCutRestored(caseId, cutId, null),
    listTrash: () => store.trash(),

    takeStills: async (caseId, t, trackIds) => {
      const file = await store.get(caseId);
      const wanted = [...new Set(trackIds)].map((trackId) => find(file.tracks, trackId, 'recording')).filter((track) => hasPictureAt(track, t));
      if (wanted.length === 0) throw new UserError('No channel has a picture at this moment.');
      return saveStills(caseId, wanted.map((track) => ({ trackId: track.id, t })), `${wanted.length} at ${t.toFixed(3)}`);
    },
    removeStill: (caseId, stillId) => setStillRemoved(caseId, stillId, now()),
    restoreStill: (caseId, stillId) => setStillRemoved(caseId, stillId, null),

    findIdleEnd: (caseId, jobId) => runJob(jobId, 'idle', async (job) => {
      notWhileRecording(caseId);
      const [file, folders] = await Promise.all([store.get(caseId), store.folders(caseId)]);
      const idle = await media.findIdleEnd(folders, file.tracks, store.settings().idle, job);
      return store.update(caseId, { action: 'idle.check', detail: idle.status }, (draft) => { draft.idle = idle; });
    }),
    answerIdle: (caseId, answer) => store.update(caseId, { action: `idle.${answer}`, detail: '' }, (draft) => {
      const { status, in: from, out: to } = draft.idle;
      if (status !== 'suggested' || from == null || to == null) throw new UserError('There is no suggestion to answer.');
      draft.idle.status = answer === 'accept' ? 'accepted' : 'dismissed';
      if (answer === 'accept') draft.cuts.push({ id: randomUUID(), in: from, out: to, by: 'idle', acceptedBy: userInfo().username, createdAt: now(), restoredAt: null });
    }),

    exportCase: (caseId, jobId, options) => runJob(jobId, 'export', async (job) => {
      notWhileRecording(caseId);
      const [file, folders] = await Promise.all([store.get(caseId), store.folders(caseId)]);
      for (const trackId of options.trackIds) find(file.tracks, trackId, 'recording');
      const record = await media.exportCase(folders, file, { ...options, trackIds: [...new Set(options.trackIds)] }, job);
      return store.update(caseId, { action: 'export', detail: `${options.mode}, ${record.files.length} files, ${activeCuts(file.cuts).length} cuts` }, (draft) => { draft.exports.push(record); });
    }),
    revealExport: async (caseId, exportId) => {
      const [file, folders] = await Promise.all([store.get(caseId), store.folders(caseId)]);
      const [name] = find(file.exports, exportId, 'export').files;
      if (name != null) shell.showItemInFolder(join(folders.exports, name));
    },
    cancelJob: async (jobId) => jobs.get(jobId)?.abort(),
    verifyCase: (caseId, jobId) => runJob(jobId, 'verify', async (job) => {
      const [file, folders] = await Promise.all([store.get(caseId), store.folders(caseId)]);
      const results = await media.verify(folders, file.tracks, job);
      await store.log({ action: 'case.verify', caseId, detail: `${results.filter((result) => result.ok).length} of ${results.length} unchanged` });
      return results;
    }),
    listAudit: (caseId) => store.audit(caseId),

    listDevices: () => recorder.devices(),
    startRecording: async (caseId) => {
      const [file, folders] = await Promise.all([store.get(caseId), store.folders(caseId)]);
      if (file.tracks.length > 0) throw new UserError('This case already has recordings. Start a new case to record again.');
      const department = find(store.settings().departments, file.department.id, 'department');
      const status = await recorder.start(caseId, folders.recordings, department);
      await store.log({ action: 'record.start', caseId, detail: `${status.channels.length} channels` });
      return status;
    },
    markStill: async () => recorder.mark(),
    stopRecording: async () => {
      const { caseId, tracks, marks } = await recorder.stop();
      const file = await store.update(caseId, { action: 'record.stop', detail: `${tracks.length} channels` }, (draft) => { draft.tracks.push(...tracks); });
      const wanted = marks.flatMap((t) => tracks.filter((track) => hasPictureAt(track, t)).map((track) => ({ trackId: track.id, t })));
      return wanted.length === 0 ? file : saveStills(caseId, wanted, `${marks.length} marked while recording`);
    },
  };
}

/** After a crash or power cut: finish recordings that never made it into their case. */
export async function recoverRecordings({ store, recorder, reportError }: Pick<Parts, 'store' | 'recorder' | 'reportError'>) {
  const cases = await store.list();
  for (const { id, trackCount } of cases) {
    if (trackCount > 0) continue;
    try {
      const [file, folders] = await Promise.all([store.get(id), store.folders(id)]);
      const channels = store.settings().departments.find((department) => department.id === file.department.id)?.channels ?? [];
      const tracks = await recorder.recover(folders.recordings, { channels });
      if (tracks.length > 0) await store.update(id, { action: 'record.recover', detail: `${tracks.length} channels` }, (draft) => { draft.tracks.push(...tracks); });
    } catch (error) {
      // One case that can't be opened must not keep the others from being recovered.
      reportError(error);
    }
  }
}

/** Turns the id in a media address into a file, or null. */
export async function findMedia({ store, media }: Pick<Parts, 'store' | 'media'>, caseId: string, kind: MediaKind, itemId: string) {
  const [file, folders] = await Promise.all([store.get(caseId), store.folders(caseId)]);
  if (kind === 'still') {
    const still = file.stills.find(({ id }) => id === itemId);
    return still == null ? null : join(folders.stills, still.file);
  }
  const track = file.tracks.find(({ id }) => id === itemId);
  if (track == null) return null;
  const path = join(folders.recordings, track.playbackFile ?? track.file);
  return kind === 'track' ? path : media.poster(path, track.id);
}

export function registerIpc(parts: Parts) {
  type Answer = { ok: true, value: unknown } | { ok: false, message: string };
  const api = createApi(parts);

  function fromOurPage(event: IpcMainInvokeEvent) {
    const window = parts.window();
    return window != null && event.sender === window.webContents && event.senderFrame === window.webContents.mainFrame && event.senderFrame.url.split('#', 1)[0] === pageUrl;
  }

  const guard = (work: (args: unknown[]) => Promise<unknown>) => async (event: IpcMainInvokeEvent, ...args: unknown[]): Promise<Answer> => {
    if (!fromOurPage(event)) return { ok: false, message: 'Not allowed.' };
    try {
      return { ok: true, value: await work(args) };
    } catch (error) {
      if (error instanceof UserError) return { ok: false, message: error.message };
      if (error instanceof z.ZodError) return { ok: false, message: error.issues[0]?.message ?? 'Check what you entered.' };
      parts.reportError(error);
      return { ok: false, message: 'Something went wrong. Your recordings are safe; try again.' };
    }
  };

  for (const method of methods) {
    ipcMain.handle(`endocare:${method}`, guard(async (args) => {
      const checked = argumentSchemas[method].parse(args);
      return (api[method] as (...values: unknown[]) => Promise<unknown>)(...checked);
    }));
  }
  ipcMain.handle('endocare:pickDropped', guard(async ([paths]) => parts.media.offer(droppedPathsSchema.parse(paths))));
}
