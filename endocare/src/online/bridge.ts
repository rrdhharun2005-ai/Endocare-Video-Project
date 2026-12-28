// window.endocare for the online app. The screens are the installed app's own; this file does what its main process does.
import { channelsFor } from '../common/endocare/channels.ts';
import type { Measured } from '../common/endocare/idle.ts';
import { judge } from '../common/endocare/idle.ts';
import type { Action, Links, Me, SavedCase } from '../common/endocare/saved.ts';
import { argumentSchemas } from '../common/endocare/schemas.ts';
import { caseDuration, keptRanges, removedRanges } from '../common/endocare/timeline.ts';
import type { CaseFile, EndoCareApi, EndoCareBridge, EndoCareEvents, ExportRecord, Integrity, JobKind, PickResult, Settings, Track } from '../common/endocare/types.ts';
import { methods } from '../common/endocare/types.ts';
import { media } from '../web/types.ts';
import { call, insist, RefusedError } from './call.ts';
import { checksum, chooseVideos, saveToDisk, upload } from './files.ts';
import { createRecorder } from './record.ts';
import type { About } from './video.ts';
import { closeVideo, describe, exportParts, loadVideo, lookBack, pictures } from './video.ts';

const inputsKey = 'endocare.inputs';
/** Addresses work for 6 hours. A new one makes a playing video start again, so the old one stays while it can. */
const linkLife = 4 * 3_600_000;
/** Recorders that started this close together, in seconds, were filming the same thing */
const sameSession = 4 * 3600;

const now = () => new Date().toISOString();
const newId = () => crypto.randomUUID();
const slug = (name: string) => name.normalize('NFKD').replaceAll(/\p{M}/gu, '').toLowerCase().replaceAll(/[^a-z0-9]+/gu, '-').slice(0, 40).replaceAll(/^-+|-+$/gu, '') || 'channel';
const installedOnly = () => new Error('That works only in the installed app.');

function find<T extends { id: string }>(items: T[], id: string) {
  const item = items.find((candidate) => candidate.id === id);
  if (item == null) throw new Error('That is no longer here.');
  return item;
}

/** Which camera belongs to which channel differs per computer, so it is remembered here and not on the server. */
function readInputs(): Record<string, string> {
  try {
    return JSON.parse(localStorage.getItem(inputsKey) ?? '{}') as Record<string, string>;
  } catch {
    return {};
  }
}

export function createBridge(first: Me, onSignedOut: () => void) {
  let me = first;
  const cases = new Map<string, SavedCase>();
  const linkedAt = new Map<string, number>();
  const queues = new Map<string, Promise<unknown>>();
  const picked = new Map<string, { file: File, about: About }>();
  const exported = new Map<string, { file: File, name: string }[]>();
  const jobs = new Map<string, AbortController>();
  const listeners = new Map<string, Set<(payload: never) => void>>();
  let askedForCamera = false;

  function emit<K extends keyof EndoCareEvents>(event: K, payload: EndoCareEvents[K]) {
    const group = listeners.get(event) ?? [];
    for (const listener of group) (listener as (value: EndoCareEvents[K]) => void)(payload);
  }

  function useLinks(links: Links) {
    for (const [key, url] of Object.entries(links)) {
      if (Date.now() - (linkedAt.get(key) ?? 0) < linkLife) continue;
      media.set(key, url);
      linkedAt.set(key, Date.now());
    }
  }

  function take(saved: SavedCase) {
    useLinks(saved.links);
    cases.set(saved.case.id, saved);
    return structuredClone(saved.case);
  }

  const getCase = async (id: string) => take(await call('getCase', { id }));

  /** One change to a case at a time. If a colleague changed it meanwhile, the edit is made again on theirs. */
  function change(caseId: string, action: Action, edit: (draft: CaseFile) => void): Promise<CaseFile> {
    async function save() {
      for (let attempt = 1; ; attempt += 1) {
        // eslint-disable-next-line no-await-in-loop
        if (!cases.has(caseId)) await getCase(caseId);
        const { revision, case: file } = cases.get(caseId)!;
        const draft = structuredClone(file);
        edit(draft);
        try {
          // eslint-disable-next-line no-await-in-loop
          return take(await call('saveCase', { revision, case: draft, action }));
        } catch (error) {
          cases.delete(caseId);
          if (!(error instanceof RefusedError) || error.status !== 409 || attempt >= 4) throw error;
        }
      }
    }
    const next = (queues.get(caseId) ?? Promise.resolve()).catch(() => undefined).then(save); // eslint-disable-line promise/prefer-await-to-then
    queues.set(caseId, next);
    const clear = () => { if (queues.get(caseId) === next) queues.delete(caseId); };
    next.then(clear, clear); // eslint-disable-line promise/prefer-await-to-then
    return next;
  }

  function settings(): Settings {
    const inputs = readInputs();
    return {
      storageRoot: '',
      departments: me.departments.map((department) => ({ ...department, channels: department.channels.map((channel) => ({ ...channel, device: inputs[channel.id] ?? null })) })),
      idle: { minSeconds: 20, marginSeconds: 5 },
    };
  }

  async function refreshMe() {
    const answer = await call('me', {});
    if (answer == null || 'newcomer' in answer) throw new RefusedError(401, 'You are signed out. Sign in again.');
    me = answer;
  }

  /** Runs long work that can be cancelled and reports how far it is. */
  async function job<T>(jobId: string, kind: JobKind, work: (signal: AbortSignal, progress: (fraction: number, label: string) => void) => Promise<T>) {
    const controller = new AbortController();
    jobs.set(jobId, controller);
    try {
      return await work(controller.signal, (fraction, label) => emit('progress', { jobId, kind, fraction, label }));
    } catch (error) {
      if (controller.signal.aborted) throw new Error('Cancelled.');
      throw error;
    } finally {
      jobs.delete(jobId);
    }
  }

  const linkTo = (caseId: string, kind: string, id: string) => media.get(`${caseId}/${kind}/${id}`) ?? '';

  const recorder = createRecorder(
    { teamId: first.team.id, change, getCase },
    (status) => emit('recording', status),
    (channelId, picture) => emit('preview', { channelId, jpeg: picture }),
  );

  async function offer(files: File[]): Promise<PickResult> {
    const result: PickResult = { files: [], rejected: [] };
    for (const file of files) {
      /* eslint-disable no-await-in-loop */
      const about = await describe(file);
      const url = URL.createObjectURL(file);
      const plays = about != null && await loadVideo(url).then((video) => { closeVideo(video); return true; }, () => false); // eslint-disable-line promise/prefer-await-to-then
      URL.revokeObjectURL(url);
      /* eslint-enable no-await-in-loop */
      if (about == null) result.rejected.push({ name: file.name, reason: 'This isn’t a video EndoCare can read.' });
      else if (!plays) result.rejected.push({ name: file.name, reason: 'This browser can’t play it. Convert it to MP4 (H.264) and add it again.' });
      else {
        const token = newId();
        picked.set(token, { file, about });
        const { duration, width, height, codec, startedAt } = about;
        result.files.push({ token, name: file.name, bytes: file.size, duration, width, height, codec, startedAt: startedAt ?? new Date(file.lastModified - duration * 1000).toISOString() });
      }
    }
    return result;
  }

  const api: EndoCareApi = {
    getInfo: async () => ({ version: 'online', operator: me.staff.name, ffmpeg: 'ready', freeBytes: (await navigator.storage.estimate()).quota ?? 0, recordingCaseId: recorder.caseId }),
    getSettings: async () => settings(),
    saveDepartments: async (departments) => {
      if (recorder.caseId != null) throw new Error('Stop the recording before changing channels.');
      const inputs = Object.fromEntries(departments.flatMap(({ channels }) => channels.flatMap(({ id, device }) => (device == null ? [] : [[id, device]]))));
      localStorage.setItem(inputsKey, JSON.stringify(inputs));
      const shared = departments.map((department) => ({ ...department, channels: department.channels.map((channel) => ({ ...channel, device: null })) }));
      const before = me.departments.map((department) => ({ ...department, channels: department.channels.map((channel) => ({ ...channel, device: null })) }));
      // Choosing a camera changes nothing for anyone else
      if (JSON.stringify(shared) !== JSON.stringify(before)) {
        try {
          await call('saveDepartments', { revision: me.revision, departments: shared });
        } finally {
          await refreshMe();
        }
      }
      emit('settings', settings());
      return settings();
    },
    chooseStorageRoot: async () => { throw installedOnly(); },

    listCases: async () => {
      const { cases: found, links } = await call('listCases', {});
      useLinks(links);
      return found;
    },
    createCase: async ({ patient, departmentId, procedure, doctor }) => {
      const { id, name } = find(me.departments, departmentId);
      const file: CaseFile = { version: 1, id: newId(), patient, department: { id, name }, procedure, doctor, createdAt: now(), tracks: [], cuts: [], stills: [], exports: [], idle: { status: 'unchecked', in: null, out: null, reason: null } };
      return take(await call('saveCase', { revision: 0, case: file, action: 'case.create' }));
    },
    getCase,
    updatePatient: (caseId, details) => change(caseId, 'case.edit', (draft) => { Object.assign(draft, details); }),
    revealCase: async () => { throw installedOnly(); },

    pickVideos: async () => offer(await chooseVideos()),
    importVideos: (caseId, jobId, files) => job(jobId, 'import', async (signal, progress) => {
      const { channels } = find(me.departments, (await getCase(caseId)).department.id);
      const chosen = files.map(({ token, channelId }) => {
        const pick = picked.get(token);
        if (pick == null) throw new Error('Choose the files again.');
        return { ...pick, channel: find(channels, channelId) };
      });
      for (const { token } of files) picked.delete(token);
      // Only the recorders' own start times place channels against each other: a file's time changes when it is copied.
      const starts = chosen.map(({ about }) => (about.startedAt == null ? NaN : Date.parse(about.startedAt) / 1000));
      const earliest = Math.min(...starts);
      const together = starts.length > 1 && Math.max(...starts) - earliest <= sameSession;
      const total = chosen.reduce((sum, { file }) => sum + file.size, 0);
      const tracks: Track[] = [];
      let sent = 0;
      for (const [i, { file, about, channel }] of chosen.entries()) {
        /* eslint-disable no-await-in-loop -- one at a time, because each may be gigabytes */
        const id = newId();
        const { extension, startedAt: _, ...size } = about;
        // Reading for the checksum counts for a tenth, sending for the rest
        const report = (fraction: number) => progress((sent + file.size * fraction) / total, file.name);
        const { sha256 } = await checksum(file.stream(), signal, (bytes) => report(bytes / file.size / 10));
        const url = URL.createObjectURL(file);
        const [poster] = await pictures(url, [{ t: about.duration * 0.1, width: 480 }]).finally(() => URL.revokeObjectURL(url));
        await upload({ caseId, kind: 'poster', id, body: poster!, type: 'image/jpeg' }, { signal });
        await upload({ caseId, kind: 'track', id, body: file, type: file.type.startsWith('video/') ? file.type : 'video/mp4' }, { signal, onFraction: (fraction) => report(0.1 + fraction * 0.9) });
        sent += file.size;
        tracks.push({ id, channelId: channel.id, channelName: channel.name, file: `video-${id}.${extension}`, playbackFile: null, offset: together ? starts[i]! - earliest : 0, ...size, bytes: file.size, sha256, source: 'imported' });
        /* eslint-enable no-await-in-loop */
      }
      // Tried again, because a dropped connection here would throw all that uploading away
      return insist(() => change(caseId, 'video.import', (draft) => {
        if (draft.tracks.some(({ id }) => id === tracks[0]!.id)) return;
        draft.tracks.push(...tracks);
        draft.idle = { status: 'unchecked', in: null, out: null, reason: null };
      }), 5, signal);
    }),
    setTrackOffset: (caseId, trackId, offset) => change(caseId, 'video.offset', (draft) => { find(draft.tracks, trackId).offset = offset; }),

    addCut: (caseId, range) => {
      const id = newId();
      return change(caseId, 'cut.add', (draft) => {
        draft.cuts.push({ id, in: range.in, out: Math.min(range.out, caseDuration(draft.tracks)), by: 'user', acceptedBy: me.staff.name, createdAt: now(), restoredAt: null });
      });
    },
    restoreCut: (caseId, cutId) => change(caseId, 'cut.restore', (draft) => { find(draft.cuts, cutId).restoredAt = now(); }),
    trashCutAgain: (caseId, cutId) => change(caseId, 'cut.trash', (draft) => { find(draft.cuts, cutId).restoredAt = null; }),
    listTrash: async () => {
      const { entries, links } = await call('listTrash', {});
      useLinks(links);
      return entries;
    },

    takeStills: async (caseId, t, trackIds) => {
      const file = cases.get(caseId)?.case ?? await getCase(caseId);
      const tracks = file.tracks.filter((track) => trackIds.includes(track.id) && t >= track.offset && t < track.offset + track.duration);
      if (tracks.length === 0) throw new Error('No channel has a picture at this moment.');
      const stills = await Promise.all(tracks.map(async (track) => {
        const id = newId();
        const [picture] = await pictures(linkTo(caseId, 'track', track.id), [{ t: t - track.offset, width: null }]);
        await upload({ caseId, kind: 'still', id, body: picture!, type: 'image/jpeg' });
        return { id, trackId: track.id, t, file: `still-${id}.jpg`, createdAt: now(), removedAt: null };
      }));
      return change(caseId, 'still.take', (draft) => { draft.stills.push(...stills); });
    },
    removeStill: (caseId, stillId) => change(caseId, 'still.trash', (draft) => { find(draft.stills, stillId).removedAt = now(); }),
    restoreStill: (caseId, stillId) => change(caseId, 'still.restore', (draft) => { find(draft.stills, stillId).removedAt = null; }),

    findIdleEnd: (caseId, jobId) => job(jobId, 'idle', async (signal, progress) => {
      const { tracks } = await getCase(caseId);
      const measured: Measured[] = [];
      let unreadable: string | null = null;
      for (const [i, track] of tracks.entries()) {
        progress(i / tracks.length, `Checking ${track.channelName}`);
        // eslint-disable-next-line no-await-in-loop
        const samples = await lookBack(linkTo(caseId, 'track', track.id), track.duration, signal);
        if (samples == null) { unreadable = track.channelName; break; }
        measured.push({ track, samples });
      }
      const idle = unreadable == null ? judge(measured, caseDuration(tracks), settings().idle) : { status: 'none' as const, in: null, out: null, reason: `${unreadable} could not be read, so nothing is suggested` };
      return change(caseId, 'idle.check', (draft) => { draft.idle = idle; });
    }),
    answerIdle: (caseId, answer) => {
      const id = newId();
      return change(caseId, `idle.${answer}`, (draft) => {
        const { in: from, out: to } = draft.idle;
        draft.idle.status = answer === 'accept' ? 'accepted' : 'dismissed';
        if (answer === 'accept' && from != null && to != null) draft.cuts.push({ id, in: from, out: to, by: 'idle', acceptedBy: me.staff.name, createdAt: now(), restoredAt: null });
      });
    },

    exportCase: (caseId, jobId, { trackIds }) => job(jobId, 'export', async (signal, progress) => {
      // A cut that is still being saved must not end up in the export
      await queues.get(caseId);
      const file = await getCase(caseId);
      const kept = keptRanges(removedRanges(file), caseDuration(file.tracks));
      const chosen = file.tracks.filter(({ id }) => trackIds.includes(id)).map((track) => ({
        track,
        ranges: kept.map((range) => ({ in: Math.max(0, range.in - track.offset), out: Math.min(track.duration, range.out - track.offset) })).filter((range) => range.out - range.in > 0.04),
      })).filter(({ ranges }) => ranges.length > 0);
      if (chosen.length === 0) throw new Error('Nothing is left to export. Restore a part from the trash, or choose another channel.');
      const length = ({ ranges }: typeof chosen[number]) => ranges.reduce((sum, range) => sum + range.out - range.in, 0);
      const total = chosen.reduce((sum, one) => sum + length(one), 0);
      const record: ExportRecord = { id: newId(), mode: 'exact', createdAt: now(), files: [] };
      const written: { file: File, name: string }[] = [];
      let done = 0;
      for (const one of chosen) {
        const before = done;
        // eslint-disable-next-line no-await-in-loop
        const { file: result } = await exportParts(linkTo(caseId, 'track', one.track.id), one.ranges, signal, (seconds) => progress(Math.min(0.99, (before + seconds) / total), `Exporting ${one.track.channelName}`));
        written.push({ file: result, name: `${record.createdAt.slice(0, 10)}-${slug(one.track.channelName)}-${newId().slice(0, 8)}.mp4` });
        done += length(one);
      }
      record.files = written.map(({ name }) => name);
      // Recorded before anything leaves, so there is never a copy the activity list doesn't know about
      const saved = await insist(() => change(caseId, 'case.export', (draft) => { if (!draft.exports.some(({ id }) => id === record.id)) draft.exports.push(record); }), 5, signal);
      exported.set(record.id, written);
      for (const { file: result, name } of written) saveToDisk(result, name);
      return saved;
    }),
    revealExport: async (_, exportId) => {
      const files = exported.get(exportId);
      if (files == null) throw new Error('Export again to get the files.');
      for (const { file, name } of files) saveToDisk(file, name);
    },
    cancelJob: async (jobId) => { jobs.get(jobId)?.abort(); },
    verifyCase: (caseId, jobId) => job(jobId, 'verify', async (signal, progress) => {
      const { tracks } = await getCase(caseId);
      const total = tracks.reduce((sum, { bytes }) => sum + bytes, 0);
      const results: Integrity[] = [];
      let before = 0;
      for (const track of tracks) {
        /* eslint-disable no-await-in-loop -- one at a time, because each may be gigabytes */
        const response = await fetch(linkTo(caseId, 'track', track.id), { signal, cache: 'no-store' });
        if (response.status >= 500) throw new Error('The file storage can’t be reached. Try again in a moment.');
        const found = response.ok && response.body != null ? await checksum(response.body, signal, (bytes) => progress((before + bytes) / total, `Checking ${track.channelName}`)) : null;
        const reason = found == null ? `${track.channelName} is missing.` : `${track.channelName} is not the file that was saved.`;
        const ok = found?.sha256 === track.sha256;
        results.push({ trackId: track.id, ok, reason: ok ? null : reason });
        before += track.bytes;
        /* eslint-enable no-await-in-loop */
      }
      await call('noteCheck', { id: caseId });
      return results;
    }),
    listAudit: async (id) => ({ entries: (await call('listAudit', { id })), intact: true }),

    listDevices: async () => {
      if (navigator.mediaDevices == null) return [];
      const cameras = async () => (await navigator.mediaDevices.enumerateDevices()).filter(({ kind }) => kind === 'videoinput');
      let found = await cameras();
      // Browsers hide the names, and tell one camera from another, only once the person has allowed cameras
      if (!askedForCamera && found.some(({ label }) => label === '')) {
        askedForCamera = true;
        const stream = await navigator.mediaDevices.getUserMedia({ video: true }).catch(() => null);
        for (const track of stream?.getTracks() ?? []) track.stop();
        found = await cameras();
      }
      return found.filter(({ deviceId }) => deviceId !== '').map(({ deviceId, label }, i) => ({ id: deviceId, name: label || `Camera ${i + 1}`, simulated: false }));
    },
    startRecording: async (caseId) => {
      const { department, procedure } = await getCase(caseId);
      return recorder.start(caseId, channelsFor(find(settings().departments, department.id), procedure));
    },
    markStill: () => recorder.mark(),
    stopRecording: () => recorder.stop(),
  };

  /** The same checks the installed app's main process makes on every call. */
  const checked = Object.fromEntries(methods.map((method) => [method, async (...args: unknown[]) => {
    const result = argumentSchemas[method].safeParse(args);
    if (!result.success) throw new Error(result.error.issues[0]?.message ?? 'Check what you entered.');
    try {
      return await (api[method] as (...values: unknown[]) => Promise<unknown>)(...result.data);
    } catch (error) {
      if (error instanceof RefusedError && error.status === 401 && recorder.caseId == null) onSignedOut();
      throw error;
    }
  }])) as unknown as EndoCareApi;

  const bridge: EndoCareBridge = {
    ...checked,
    online: {
      me: first.staff,
      teamName: first.team.name,
      listStaff: () => call('listStaff', {}),
      addStaff: async (person) => { await call('addStaff', person); },
      removeStaff: async (id) => { await call('removeStaff', { id }); },
      signOut: async () => { await call('signOut', {}); onSignedOut(); },
    },
    pickDropped: offer,
    on: (event, listener) => {
      const group = listeners.get(event) ?? new Set();
      listeners.set(event, group);
      group.add(listener);
      return () => { group.delete(listener); };
    },
  };
  return { bridge, recover: recorder.recover };
}
