// Recording in the browser. Every second of video goes to this computer's disk first, so a crash, a closed tab or a lost
// connection costs at most the last second. What was left behind is finished the next time the app opens.
import type { Action } from '../common/endocare/saved.ts';
import { maxUpload } from '../common/endocare/saved.ts';
import type { CaseFile, Channel, RecordingChannel, RecordingStatus, Still, Track } from '../common/endocare/types.ts';
import { insist, RefusedError } from './call.ts';
import { checksum, upload } from './files.ts';
import { describe, jpeg, pictures, tidy } from './video.ts';

// WebM first: Chrome hands over MP4 only every few seconds, and a crash would lose what it still holds
const formats = ['video/webm;codecs=h264', 'video/webm;codecs=vp9', 'video/webm;codecs=vp8', 'video/webm', 'video/mp4;codecs=avc1.640028', 'video/mp4'];
const bitsPerSecond = 4_000_000;

interface Row {
  channelId: string
  channelName: string
  /** Names its pieces on this disk */
  trackId: string
  startedMs: number | null
  /** The recording's id in the case. New for every try, so a finished copy never meets half of an earlier one. */
  savedId?: string
  /** Broken rows couldn't be read. They are kept on this disk, but not tried again. */
  state?: 'saved' | 'broken'
}

interface Session {
  id: string
  teamId: string
  caseId: string
  startedAt: string
  channels: Row[]
  /** Moments a picture was asked for, in milliseconds on the same clock as startedMs */
  marks: number[]
}

export interface Saver {
  teamId: string
  change: (caseId: string, action: Action, edit: (draft: CaseFile) => void) => Promise<CaseFile>
  getCase: (caseId: string) => Promise<CaseFile>
}

const settle = <T>(request: IDBRequest<T>) => new Promise<T>((resolve, reject) => {
  request.addEventListener('success', () => resolve(request.result));
  request.addEventListener('error', () => reject(request.error ?? new Error('storage failed')));
});

let database: Promise<IDBDatabase> | null = null;
function disk() {
  database ??= (() => {
    const request = indexedDB.open('endocare', 1);
    request.addEventListener('upgradeneeded', () => {
      request.result.createObjectStore('sessions', { keyPath: 'id' });
      request.result.createObjectStore('chunks', { autoIncrement: true }).createIndex('track', 'trackId');
    });
    return settle(request);
  })();
  return database;
}

/** Resolves once it is really on disk */
async function write(store: 'sessions' | 'chunks', work: (store: IDBObjectStore) => void) {
  const transaction = (await disk()).transaction(store, 'readwrite', { durability: 'strict' });
  await new Promise<void>((resolve, reject) => {
    transaction.addEventListener('complete', () => resolve());
    transaction.addEventListener('abort', () => reject(transaction.error ?? new Error('storage failed')));
    work(transaction.objectStore(store));
  });
}

const keep = (session: Session) => write('sessions', (store) => { store.put(session); });

async function chunksOf(trackId: string) {
  const found = await settle((await disk()).transaction('chunks').objectStore('chunks').index('track').getAll(trackId)) as { data: Blob }[];
  return found.map(({ data }) => data);
}

async function forgetChunks(trackId: string) {
  await write('chunks', (store) => {
    const request = store.index('track').openKeyCursor(trackId);
    request.addEventListener('success', () => {
      const cursor = request.result;
      if (cursor == null) return;
      store.delete(cursor.primaryKey);
      cursor.continue();
    });
  });
}

// The first online version wrongly marked good recordings 'unreadable', so any other mark is tried again
const done = ({ state }: Row) => state === 'saved' || state === 'broken';
const waiting = ({ channels }: Session) => !channels.every(done);

/** Turns one channel's pieces into a recording of the case */
async function finishChannel(session: Session, row: Row, first: number, saver: Saver): Promise<'saved' | 'broken'> {
  const { caseId } = session;
  const chunks = await chunksOf(row.trackId);
  if (row.startedMs == null || chunks.length === 0) return 'saved';
  if (row.savedId != null) {
    const { tracks } = await insist(() => saver.getCase(caseId), Infinity);
    if (tracks.some(({ id }) => id === row.savedId)) return 'saved';
  }
  const id = crypto.randomUUID();
  row.savedId = id;
  await keep(session);

  let copy: Awaited<ReturnType<typeof tidy>>;
  try {
    copy = await tidy(new Blob(chunks));
  } catch (error) {
    // The browser's own errors are about space on this computer, not about the recording
    if (error instanceof DOMException) throw new Error('This computer is out of space.');
    // eslint-disable-next-line no-console
    console.error('recording could not be read', error);
    return 'broken';
  }
  const { file, remove } = copy;
  const url = URL.createObjectURL(file);
  try {
    const about = await describe(file);
    if (about == null || about.duration <= 0) return 'broken';
    const offset = (row.startedMs - first) / 1000;
    const { sha256 } = await checksum(file.stream());
    const stills: Still[] = session.marks.map((atMs) => Math.max(0, (atMs - first) / 1000)).filter((t) => t >= offset && t < offset + about.duration).map((t) => {
      const stillId = crypto.randomUUID();
      return { id: stillId, trackId: id, t, file: `still-${stillId}.jpg`, createdAt: new Date().toISOString(), removedAt: null };
    });
    const [poster, ...shots] = await pictures(url, [{ t: about.duration * 0.1, width: 480 }, ...stills.map(({ t }) => ({ t: t - offset, width: null }))]);
    const options = { tries: Infinity };
    await upload({ caseId, kind: 'poster', id, body: poster!, type: 'image/jpeg' }, options);
    // eslint-disable-next-line no-await-in-loop
    for (const [i, body] of shots.entries()) await upload({ caseId, kind: 'still', id: stills[i]!.id, body, type: 'image/jpeg' }, options);
    const { extension, startedAt: _, ...size } = about;
    await upload({ caseId, kind: 'track', id, body: file, type: extension === 'webm' ? 'video/webm' : 'video/mp4' }, options);
    const track: Track = { id, channelId: row.channelId, channelName: row.channelName, file: `recording-${id}.${extension}`, playbackFile: null, offset, ...size, bytes: file.size, sha256, source: 'recorded' };
    await insist(() => saver.change(caseId, 'record.stop', (draft) => {
      // An earlier try may have been saved without its answer arriving
      if (draft.tracks.some((known) => known.id === id)) return;
      draft.tracks.push(track);
      draft.stills.push(...stills);
      draft.idle = { status: 'unchecked', in: null, out: null, reason: null };
    }), Infinity);
    return 'saved';
  } finally {
    URL.revokeObjectURL(url);
    await remove();
  }
}

/** Saves every channel it can. One that fails stays on this disk for the next time, and never holds up the others. */
async function finish(session: Session, saver: Saver): Promise<CaseFile> {
  const first = Math.min(...session.channels.flatMap(({ startedMs }) => startedMs ?? []));
  const trouble: string[] = [];
  for (const row of session.channels.filter((one) => !done(one))) {
    /* eslint-disable no-await-in-loop -- one at a time, because each may be gigabytes */
    try {
      row.state = await finishChannel(session, row, first, saver);
      await keep(session);
      if (row.state === 'saved') await forgetChunks(row.trackId);
      else trouble.push(`${row.channelName} couldn’t be read. It is kept on this computer.`);
    } catch (error) {
      if (error instanceof RefusedError && error.status === 401) throw error;
      trouble.push(`${row.channelName} isn’t saved yet: ${(error as Error).message} It is safe on this computer and is tried again when you next open EndoCare here.`);
    }
    /* eslint-enable no-await-in-loop */
  }
  if (session.channels.every(({ state }) => state === 'saved')) await write('sessions', (store) => { store.delete(session.id); });
  if (trouble.length > 0) throw new Error(trouble.join(' '));
  const saved = await insist(() => saver.getCase(session.caseId), Infinity);
  if (saved.tracks.length === 0) throw new Error('Nothing was recorded.');
  return saved;
}

const sessionsOnDisk = async () => await settle((await disk()).transaction('sessions').objectStore('sessions').getAll()) as Session[];

const cameraTrouble: Record<string, string> = {
  NotAllowedError: 'The browser wasn’t allowed to use it. Allow the camera for this site, then start again.',
  NotReadableError: 'Another app is using it. Close that app, then start again.',
  NotFoundError: 'It isn’t connected to this computer.',
  OverconstrainedError: 'It isn’t connected to this computer.',
};

interface LiveChannel { status: RecordingChannel, trackId: string, recorder: MediaRecorder, video: HTMLVideoElement, stream: MediaStream, writing: Promise<void> }

export function createRecorder(saver: Saver, tell: (status: RecordingStatus | null) => void, showPicture: (channelId: string, jpeg: Uint8Array) => void) {
  let live: { session: Session, status: RecordingStatus, channels: LiveChannel[], release: () => void, timers: ReturnType<typeof setInterval>[] } | null = null;
  let finishing = 0;
  let starting = false;

  const warn = (event: BeforeUnloadEvent) => { if (live != null || finishing > 0) event.preventDefault(); };
  globalThis.addEventListener('beforeunload', warn);

  const publish = () => { if (live != null) tell(structuredClone(live.status)); };

  async function stayAwake() {
    if (live != null && document.visibilityState === 'visible') await navigator.wakeLock?.request('screen').catch(() => undefined);
  }
  document.addEventListener('visibilitychange', stayAwake);

  async function open(channel: Channel, session: Session): Promise<LiveChannel> {
    const stream = await navigator.mediaDevices.getUserMedia({ audio: false, video: { deviceId: { exact: channel.device! }, width: { ideal: 1920 }, height: { ideal: 1080 }, frameRate: { ideal: 30 } } });
    const mimeType = formats.find((type) => MediaRecorder.isTypeSupported(type));
    const recorder = new MediaRecorder(stream, { videoBitsPerSecond: bitsPerSecond, ...(mimeType != null && { mimeType }) });
    const video = Object.assign(document.createElement('video'), { muted: true, playsInline: true, srcObject: stream });
    video.play().catch(() => undefined);
    const row = session.channels.find(({ channelId }) => channelId === channel.id)!;
    const status: RecordingChannel = { channelId: channel.id, channelName: channel.name, state: 'recording', seconds: 0, bytes: 0, error: null };
    const one: LiveChannel = { status, trackId: row.trackId, recorder, video, stream, writing: Promise.resolve() };
    const fail = (error: string) => {
      if (status.state !== 'recording') return;
      Object.assign(status, { state: 'failed', error });
      if (recorder.state !== 'inactive') recorder.stop();
      publish();
    };
    recorder.addEventListener('dataavailable', ({ data }) => {
      if (data.size === 0) return;
      status.bytes += data.size;
      if (status.bytes > maxUpload * 0.95) fail('It reached the largest size that can be saved, 5 GB. What was recorded is kept.');
      one.writing = one.writing.then(() => write('chunks', (store) => { store.add({ trackId: row.trackId, data }); })).catch(() => fail('This computer is out of space.')); // eslint-disable-line promise/prefer-await-to-then
    });
    recorder.addEventListener('error', () => fail('The recording stopped.'));
    stream.getVideoTracks()[0]?.addEventListener('ended', () => fail('The input was disconnected.'));
    return one;
  }

  return {
    get caseId() { return live?.session.caseId ?? null; },

    async start(caseId: string, channels: Channel[]) {
      if (live != null || starting) throw new Error('A recording is already running.');
      if (channels.length === 0) throw new Error('Add a channel in Settings first.');
      starting = true;
      try {
        if ((await sessionsOnDisk()).some((session) => session.caseId === caseId && waiting(session))) throw new Error('An earlier recording of this case is still being saved. Wait a moment, then open the case again.');
        const session: Session = { id: crypto.randomUUID(), teamId: saver.teamId, caseId, startedAt: new Date().toISOString(), channels: channels.map(({ id, name }) => ({ channelId: id, channelName: name, trackId: crypto.randomUUID(), startedMs: null })), marks: [] };
        const failed: RecordingChannel[] = [];
        const opened: LiveChannel[] = [];
        for (const channel of channels) {
          try {
            // One at a time: some capture cards refuse to open two inputs at once
            // eslint-disable-next-line no-await-in-loop
            opened.push(await open(channel, session));
          } catch (error) {
            failed.push({ channelId: channel.id, channelName: channel.name, state: 'failed', seconds: 0, bytes: 0, error: cameraTrouble[(error as Error).name] ?? 'It could not be opened.' });
          }
        }
        if (opened.length === 0) throw new Error(`${failed[0]!.channelName} did not start. ${failed[0]!.error}`);
        try {
          await keep(session);
          await navigator.storage.persist?.();
        } catch {
          for (const { stream } of opened) for (const track of stream.getTracks()) track.stop();
          throw new Error('This browser has no room to record safely. Free some space, then start again.');
        }
        // Held while this tab records, so another tab doesn't take it for one that was left behind
        let release: () => void = () => undefined;
        navigator.locks.request(`recording-${session.id}`, () => new Promise<void>((resolve) => { release = resolve; }));
        const order = new Map(channels.map(({ id }, i) => [id, i]));
        const status: RecordingStatus = { caseId, startedAt: session.startedAt, state: 'recording', stillCount: 0, channels: [...opened.map((one) => one.status), ...failed].toSorted((a, b) => order.get(a.channelId)! - order.get(b.channelId)!) };
        live = { session, status, channels: opened, release: () => release(), timers: [] };
        for (const { recorder, trackId } of opened) {
          recorder.addEventListener('start', () => {
            session.channels.find((row) => row.trackId === trackId)!.startedMs = performance.now();
            keep(session).catch(() => undefined);
          }, { once: true });
          session.channels.find((row) => row.trackId === trackId)!.startedMs = performance.now();
          recorder.start(1000);
        }
        live.timers.push(setInterval(() => {
          for (const one of opened) {
            const startedMs = session.channels.find((row) => row.trackId === one.trackId)!.startedMs;
            if (one.status.state === 'recording' && startedMs != null) one.status.seconds = (performance.now() - startedMs) / 1000;
          }
          publish();
        }, 500), setInterval(async () => {
          for (const { video, status: { channelId, state } } of opened) {
            // eslint-disable-next-line no-await-in-loop
            if (state === 'recording' && video.videoWidth > 0 && document.visibilityState === 'visible') showPicture(channelId, new Uint8Array(await (await jpeg(video, 640, 0.8)).arrayBuffer()));
          }
        }, 125));
        stayAwake();
        publish();
        return structuredClone(status);
      } finally {
        starting = false;
      }
    },

    async mark() {
      if (live == null) throw new Error('Nothing is being recorded.');
      live.session.marks.push(performance.now());
      live.status.stillCount = live.session.marks.length;
      await keep(live.session);
      publish();
      return structuredClone(live.status);
    },

    async stop() {
      if (live == null) throw new Error('Nothing is being recorded.');
      const { session, status, channels, release, timers } = live;
      for (const timer of timers) clearInterval(timer);
      status.state = 'finishing';
      publish();
      finishing += 1;
      try {
        await Promise.all(channels.map(async (one) => {
          if (one.recorder.state !== 'inactive') {
            const stopped = new Promise((resolve) => { one.recorder.addEventListener('stop', resolve, { once: true }); });
            one.recorder.stop();
            await stopped;
          }
          for (const track of one.stream.getTracks()) track.stop();
          one.video.srcObject = null;
          await one.writing;
        }));
        // The next patient can be recorded while this one is still being sent
        live = null;
        tell(null);
        return await finish(session, saver);
      } catch (error) {
        if (error instanceof RefusedError && error.status === 401) throw new Error('You were signed out. The recording is safe on this computer and is saved when you sign in here again.');
        throw error;
      } finally {
        finishing -= 1;
        release();
      }
    },

    /** Finishes what an earlier visit left behind. */
    async recover() {
      let saved = 0;
      const trouble: string[] = [];
      for (const { id } of (await sessionsOnDisk()).filter((session) => session.teamId === saver.teamId && waiting(session))) {
        /* eslint-disable no-await-in-loop -- one at a time, because each may be gigabytes */
        await navigator.locks.request(`recording-${id}`, { ifAvailable: true }, async (lock) => {
          // Read again: another tab may have finished it while this one was busy
          const session = (await sessionsOnDisk()).find((one) => one.id === id);
          if (lock == null || session == null || !waiting(session)) return;
          finishing += 1;
          try {
            await finish(session, saver);
            saved += 1;
          } catch (error) {
            trouble.push((error as Error).message);
          } finally {
            finishing -= 1;
          }
        });
        /* eslint-enable no-await-in-loop */
      }
      if (trouble.length > 0) throw new Error(trouble.join(' '));
      return saved;
    },
  };
}

