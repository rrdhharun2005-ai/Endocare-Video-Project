// Live capture: one FFmpeg per channel, writing Matroska (survives a power cut) and a small preview, remuxed to MP4 at the end.
/* oxlint-disable no-param-reassign -- a capture is one live record, updated in place as its process talks */
import type { ChildProcess } from 'node:child_process';
import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdir, readdir, rename, stat, statfs, unlink } from 'node:fs/promises';
import { join } from 'node:path';
import type { Readable } from 'node:stream';

import type { CaptureDevice, Channel, Department, RecordingChannel, RecordingStatus, Track } from '../../common/endocare/types.ts';
import { fileArg, runTool, ToolError, toolPath } from './run.ts';
import type { Emit, Media, Recorder } from './services.ts';
import { UserError } from './services.ts';

const gigabyte = 1024 ** 3;
const minimumFree = 5 * gigabyte;
const firstFrameTimeout = 15_000;
const stallTimeout = 10_000;
const stopTimeout = 8000;
const disposeTimeout = 10_000;
const debounce = 300;
const previewsPerSecond = 8;
const durationTolerance = 0.5;
const emptyFileBytes = 4096;

const clockFont = process.platform === 'win32' ? String.raw`fontfile='C\:/Windows/Fonts/consola.ttf':` : '';
const clock = String.raw`drawtext=${clockFont}text='%{pts\:hms}':x=24:y=h-th-24:fontsize=30:fontcolor=white:box=1:boxcolor=black@0.45:boxborderw=8`;

// An ECG-like beat every 320 px: height of the trace at column x.
const beat = (x: string) => `(380-230*exp(-pow((mod(${x},320)-150)/7,2))+60*exp(-pow((mod(${x},320)-172)/9,2))-45*exp(-pow((mod(${x},320)-240)/24,2)))`;
const trace = `between(Y,min(${beat('X')},${beat('X+1')})-2,max(${beat('X')},${beat('X+1')})+2)`;

const scanAngle = 'atan2(X-160,Y+12)';
const fan = `lt(abs(${scanAngle}),0.7)*between(hypot(X-160,Y+12),28,185)`;
const speckle = '40+55*mod(abs(sin(X*12.9898+Y*78.233))*43758.5453,1)+22*sin(hypot(X-160,Y+12)/13)+60*exp(-pow((atan2(X-160,Y+12)-0.65*sin(T*0.8))*14,2))';

const testPictures: { name: string, graph: string }[] = [
  { name: 'Test picture 1 (warm light)', graph: 'gradients=s=1280x720:r=30:c0=0xf0b088:c1=0x6a2418:x0=640:y0=360:x1=1180:y1=660:nb_colors=2:type=radial:speed=0.004' },
  { name: 'Test picture 2 (grey scan)', graph: `color=c=black:s=320x180:r=30,format=gray,geq=lum='if(${fan},${speckle},6)',scale=1280:720` },
  { name: 'Test picture 3 (monitor trace)', graph: `color=c=black:s=1280x720:r=30,trim=end_frame=1,format=gbrp,geq=r='0':g='if(${trace},230,if(lt(mod(X,80),1)+lt(mod(Y,80),1),45,0))':b='0',loop=loop=-1:size=1,setpts=N/30/TB,scroll=h=0.002,format=yuv420p` },
  { name: 'Test picture 4 (pale room)', graph: 'color=c=0xdde5e3:s=1280x720:r=30,drawbox=x=0:y=500:w=1280:h=220:color=0xb9c4c1:t=fill,drawbox=x=180:y=390:w=620:h=110:color=0x8fa8b5:t=fill,drawbox=x=210:y=500:w=24:h=130:color=0x6d7a80:t=fill,drawbox=x=750:y=500:w=24:h=130:color=0x6d7a80:t=fill,drawbox=x=900:y=170:w=250:h=170:color=0x39474d:t=fill,drawbox=x=1015:y=340:w=20:h=260:color=0x6d7a80:t=fill' },
];

const simulatedDevices: CaptureDevice[] = testPictures.map(({ name }, index) => ({ id: `simulated:${index + 1}`, name, simulated: true }));

/** Video devices out of `ffmpeg -list_devices`. The id is the device path, since identical cards share a name. */
export function parseDevices(listing: string): CaptureDevice[] {
  const found: CaptureDevice[] = [];
  let pending: string | null = null;
  for (const line of listing.split(/\r?\n/u)) {
    const alternative = /Alternative name\s+"(.+)"\s*$/u.exec(line)?.[1];
    if (alternative != null) {
      if (pending != null) found.push({ id: alternative, name: pending, simulated: false });
      pending = null;
    } else {
      const named = /\]\s+"(.+)"\s+\((.+)\)\s*$/u.exec(line);
      if (named != null) pending = named[2] === 'audio' ? null : named[1] ?? null;
    }
  }
  return found;
}

const startOfImage = Buffer.from([0xFF, 0xD8]);
const endOfImage = Buffer.from([0xFF, 0xD9]);

/** Cuts a stream of concatenated JPEGs into pictures, whatever the chunk boundaries. Junk and oversized pictures are dropped. */
export function createJpegSplitter(limit = 2 * 1024 * 1024) {
  let buffer: Buffer = Buffer.alloc(0);
  let searched = 0;

  return (chunk: Buffer): Buffer[] => {
    buffer = Buffer.concat([buffer, chunk]);
    const pictures: Buffer[] = [];
    for (;;) {
      const start = buffer.indexOf(startOfImage);
      if (start === -1) {
        // The last byte may be the first half of a marker.
        buffer = buffer.at(-1) === 0xFF ? Buffer.from([0xFF]) : Buffer.alloc(0);
        searched = 0;
        break;
      }
      if (start > 0) {
        buffer = buffer.subarray(start);
        searched = 0;
      }
      const end = buffer.indexOf(endOfImage, Math.max(2, searched));
      if (end === -1) {
        searched = Math.max(0, buffer.length - 1);
        if (buffer.length > limit) {
          buffer = Buffer.alloc(0);
          searched = 0;
        }
        break;
      }
      if (end + 2 <= limit) pictures.push(Buffer.from(buffer.subarray(0, end + 2)));
      buffer = buffer.subarray(end + 2);
      searched = 0;
    }
    return pictures;
  };
}

const slug = (name: string) => name.toLowerCase().normalize('NFKD').replaceAll(/[^a-z0-9]+/gu, '-').slice(0, 40).replaceAll(/^-|-$/gu, '') || 'channel';
const baseName = (index: number, name: string) => `${String(index + 1).padStart(2, '0')}-${slug(name)}`;
const recordingSuffix = '.recording.mkv';

const encoders: { name: string, args: string[] }[] = [
  { name: 'h264_qsv', args: ['-preset', 'veryfast', '-global_quality', '23', '-async_depth', '1', '-bf', '0'] },
  { name: 'h264_nvenc', args: ['-preset', 'p4', '-tune', 'll', '-cq', '23', '-b:v', '0', '-bf', '0'] },
  { name: 'h264_amf', args: ['-quality', 'speed', '-b:v', '6M', '-bf', '0'] },
  { name: 'h264_mf', args: ['-b:v', '6M'] },
  { name: 'libx264', args: ['-preset', 'veryfast', '-tune', 'zerolatency', '-crf', '21'] },
];
const encoderArgs = ({ name, args }: (typeof encoders)[number]) => ['-c:v', name, ...args, '-g', '30'];

function inputArgs(device: string): string[] {
  const picture = testPictures[simulatedDevices.findIndex(({ id }) => id === device)];
  if (picture != null) return ['-re', '-f', 'lavfi', '-i', `${picture.graph},${clock}`];
  return ['-f', 'dshow', '-rtbufsize', '256M', '-thread_queue_size', '1024', '-use_wallclock_as_timestamps', '1', '-i', `video=${device}`];
}

function captureArgs(device: string, encoder: (typeof encoders)[number], output: string): string[] {
  return [
    '-hide_banner', '-loglevel', 'error', '-nostats', '-progress', 'pipe:3', '-y',
    ...inputArgs(device),
    '-filter_complex', '[0:v]fps=30,scale=trunc(iw/2)*2:trunc(ih/2)*2,format=yuv420p,split=2[v][s];[s]fps=8,scale=640:-2:out_range=full,format=yuvj420p[p]',
    '-map', '[v]', ...encoderArgs(encoder), '-force_key_frames', 'expr:gte(t,n_forced)', '-flush_packets', '1', '-cluster_time_limit', '1000', '-f', 'matroska', fileArg(output),
    '-map', '[p]', '-c:v', 'mjpeg', '-q:v', '6', '-flush_packets', '1', '-f', 'image2pipe', 'pipe:1',
  ];
}

interface Capture {
  channel: Channel
  base: string
  state: RecordingChannel['state']
  seconds: number
  bytes: number
  error: string | null
  child: ChildProcess
  /** Settles when the process has gone and its pipes are drained */
  closed: Promise<void>
  stopping: boolean
  /** Wall clock ms of the first frame */
  startedAt: number | null
  lastFrameAt: number
  previewTimes: number[]
}

interface Session {
  caseId: string
  folder: string
  startedAt: string
  state: RecordingStatus['state']
  captures: Capture[]
  marks: number[]
  timer: NodeJS.Timeout
}

const within = async (promise: Promise<unknown>, ms: number) => {
  let timer: NodeJS.Timeout | undefined;
  const late = new Promise<false>((resolve) => { timer = setTimeout(() => resolve(false), ms); });
  const done = await Promise.race([promise.then(() => true), late]);
  clearTimeout(timer);
  return done;
};

const fileSize = async (path: string) => (await stat(path).catch(() => null))?.size ?? null;

export interface RecorderOptions { emit: Emit, media: Pick<Media, 'describe'>, ffmpegDir?: string }

export function createRecorder({ emit, media, ffmpegDir }: RecorderOptions) {
  type Stopped = Awaited<ReturnType<Recorder['stop']>>;
  const children = new Set<ChildProcess>();
  let session: Session | null = null;
  let starting = false;
  let disposed = false;
  let stopPromise: Promise<Stopped> | null = null;
  let chosenEncoder: Promise<(typeof encoders)[number]> | null = null;
  /** Ends the short jobs still running when the app quits */
  const quitting = new AbortController();

  const killAll = () => { for (const child of children) child.kill('SIGKILL'); };
  process.on('exit', killAll);

  function track(child: ChildProcess) {
    children.add(child);
    return new Promise<void>((resolve) => {
      const gone = () => {
        children.delete(child);
        resolve();
      };
      child.once('close', gone);
      child.once('error', gone);
    });
  }

  const run = (args: string[], timeoutMs: number, onProgress?: (seconds: number) => void) => (
    runTool('ffmpeg', args, { ffmpegDir, timeoutMs, onProgress, signal: quitting.signal })
  );

  async function devices(): Promise<CaptureDevice[]> {
    if (process.platform !== 'win32') return simulatedDevices;
    try {
      await run(['-hide_banner', '-list_devices', 'true', '-f', 'dshow', '-i', 'dummy'], 15_000);
      return simulatedDevices;
    } catch (error) {
      // FFmpeg always fails here: the list is in what it prints on the way out.
      return error instanceof ToolError ? [...simulatedDevices, ...parseDevices(error.stderr)] : simulatedDevices;
    }
  }

  async function probeEncoder() {
    for (const encoder of encoders) {
      try {
        await run(['-hide_banner', '-loglevel', 'error', '-f', 'lavfi', '-i', 'color=size=1280x720:rate=30', '-frames:v', '5', '-pix_fmt', 'yuv420p', ...encoderArgs(encoder), '-f', 'null', '-'], 15_000);
        return encoder;
      } catch (error) {
        if (!(error instanceof ToolError)) throw error;
      }
    }
    throw new UserError('This computer could not start a video encoder. Restart it and try again.');
  }

  function pickEncoder() {
    chosenEncoder ??= probeEncoder().catch((error: unknown) => {
      chosenEncoder = null;
      throw error;
    });
    return chosenEncoder;
  }

  // Reads every packet, so it also works on a file cut off by a power cut. A file FFmpeg can't read holds nothing.
  // A run that was cut short throws instead: less than the file holds must never pass for a check.
  async function videoSeconds(path: string) {
    let seconds = 0;
    try {
      await run(['-hide_banner', '-loglevel', 'error', '-i', fileArg(path), '-map', '0:v:0', '-c', 'copy', '-f', 'null', '-'], 600_000, (value) => { seconds = value; });
    } catch (error) {
      if (quitting.signal.aborted || !(error instanceof ToolError)) throw error;
      return 0;
    }
    return seconds;
  }

  function status(): RecordingStatus | null {
    if (session == null) return null;
    const { caseId, startedAt, state, captures, marks } = session;
    return {
      caseId,
      startedAt,
      state,
      stillCount: marks.length,
      channels: captures.map(({ channel, state: channelState, seconds, bytes, error }) => ({ channelId: channel.id, channelName: channel.name, state: channelState, seconds, bytes, error })),
    };
  }

  const publish = () => emit('recording', status());

  function fail(capture: Capture, message: string) {
    if (capture.stopping || capture.state === 'failed') return;
    capture.state = 'failed';
    capture.error = message;
    capture.child.kill('SIGKILL');
    publish();
  }

  function sawFrame(capture: Capture, at: number) {
    capture.lastFrameAt = Date.now();
    capture.startedAt ??= at;
    if (capture.state !== 'starting') return;
    capture.state = 'recording';
    publish();
  }

  function preview(capture: Capture, picture: Buffer) {
    const now = Date.now();
    const times = capture.previewTimes;
    if (times.length >= previewsPerSecond && now - (times[0] ?? 0) < 1000) return;
    times.push(now);
    if (times.length > previewsPerSecond) times.shift();
    emit('preview', { channelId: capture.channel.id, jpeg: new Uint8Array(picture) });
  }

  function readProgress(capture: Capture, stream: Readable) {
    let rest = '';
    stream.setEncoding('utf8').on('data', (text: string) => {
      const lines = (rest + text).split('\n');
      rest = lines.pop() ?? '';
      for (const line of lines) {
        const [key, value] = line.trim().split('=', 2);
        const number = Number(value);
        if (!Number.isFinite(number) || number <= 0) continue;
        if (key === 'total_size') capture.bytes = number;
        else if (key === 'out_time_us') capture.seconds = number / 1_000_000;
      }
    });
  }

  async function reportDeath(capture: Capture) {
    await capture.closed;
    fail(capture, capture.startedAt == null
      ? 'This channel did not start. Check that its device is plugged in and not used by another program.'
      : 'This channel stopped unexpectedly. What it recorded is kept.');
  }

  function launch(ffmpeg: string, channel: Channel, base: string, folder: string, encoder: (typeof encoders)[number]): Capture {
    const child = spawn(ffmpeg, captureArgs(channel.device ?? '', encoder, join(folder, base + recordingSuffix)), { windowsHide: true, stdio: ['pipe', 'pipe', 'pipe', 'pipe'] });
    const capture: Capture = {
      channel, base, state: 'starting', seconds: 0, bytes: 0, error: null, child, closed: track(child), stopping: false, startedAt: null, lastFrameAt: Date.now(), previewTimes: [],
    };
    const split = createJpegSplitter();
    child.stdout!.on('data', (chunk: Buffer) => {
      const pictures = split(chunk);
      const newest = pictures.at(-1);
      if (newest == null) return;
      sawFrame(capture, Date.now());
      preview(capture, newest);
    });
    readProgress(capture, child.stdio[3] as Readable);
    // Drained so FFmpeg never blocks on it. Its text is not shown: it can contain file paths.
    child.stderr!.resume();
    // Writing q to a process that has just died must not crash the app.
    child.stdin!.on('error', () => { /* the close handler reports the death */ });
    reportDeath(capture);
    return capture;
  }

  function watch() {
    if (session?.state !== 'recording') return;
    const now = Date.now();
    for (const capture of session.captures) {
      if (capture.state === 'starting' && now - capture.lastFrameAt > firstFrameTimeout) fail(capture, 'This channel sent no picture. Check the cable and the source.');
      if (capture.state === 'recording' && now - capture.lastFrameAt > stallTimeout) fail(capture, 'This channel stopped sending pictures. What it recorded is kept.');
    }
    publish();
  }

  async function chooseDevices({ channels }: Department) {
    if (channels.length === 0) throw new UserError('This department has no channels. Add one in Settings.');
    const known = new Set((await devices()).map(({ id }) => id));
    const used = new Map<string, string>();
    for (const { name, device } of channels) {
      if (device == null) throw new UserError(`Choose a device for ${name} in Settings.`);
      if (!known.has(device)) throw new UserError(`The device for ${name} is not connected. Plug it in or choose another.`);
      const other = used.get(device);
      if (other != null) throw new UserError(`${other} and ${name} use the same device. Give each channel its own.`);
      used.set(device, name);
    }
  }

  async function prepare(folder: string, department: Department) {
    await chooseDevices(department);
    await mkdir(folder, { recursive: true });
    const disk = await statfs(folder);
    if (disk.bavail * disk.bsize < minimumFree) throw new UserError('Less than 5 GB is free. Free some space before recording.');
    const bases = department.channels.map(({ name }, index) => baseName(index, name));
    const sizes = await Promise.all(bases.flatMap((base) => [base + recordingSuffix, `${base}.mp4`, `${base}.mkv`]).map((file) => fileSize(join(folder, file))));
    if (sizes.some((size) => size != null && size > emptyFileBytes)) throw new UserError('This case already has recording files. Start a new case to record again.');
    return { bases, encoder: await pickEncoder(), ffmpeg: await toolPath('ffmpeg', ffmpegDir) };
  }

  async function start(caseId: string, folder: string, department: Department): Promise<RecordingStatus> {
    if (session != null || starting) throw new UserError('A recording is already running. Stop it first.');
    starting = true;
    try {
      const { bases, encoder, ffmpeg } = await prepare(folder, department);
      if (disposed) throw new UserError('EndoCare is closing.');
      session = {
        caseId,
        folder,
        startedAt: new Date().toISOString(),
        state: 'recording',
        captures: department.channels.map((channel, index) => launch(ffmpeg, channel, bases[index]!, folder, encoder)),
        marks: [],
        timer: setInterval(watch, 1000),
      };
      stopPromise = null;
      publish();
      return status()!;
    } finally {
      starting = false;
    }
  }

  function mark(): RecordingStatus {
    if (session?.state !== 'recording') throw new UserError('Nothing is being recorded.');
    const now = Date.now();
    const last = session.marks.at(-1);
    if (last == null || now - last >= debounce) {
      session.marks.push(now);
      publish();
    }
    return status()!;
  }

  async function end(capture: Capture) {
    capture.stopping = true;
    capture.child.stdin!.write('q');
    if (await within(capture.closed, stopTimeout)) return;
    capture.child.kill('SIGKILL');
    await capture.closed;
  }

  /** Turns a .recording.mkv into the finished file. Returns its name, or null when it holds no video. */
  async function remux(folder: string, base: string) {
    const source = join(folder, base + recordingSuffix);
    if (await fileSize(source) == null) return null;
    const seconds = await videoSeconds(source);
    if (seconds <= 0) return null;
    const file = `${base}.mp4`;
    const output = join(folder, file);
    const matches = async () => Math.abs(await videoSeconds(output) - seconds) <= durationTolerance;
    // An MP4 that already matches was finished just before a crash; anything else there is half written.
    let good = await fileSize(output) != null && await matches();
    if (!good) {
      try {
        await run(['-hide_banner', '-loglevel', 'error', '-y', '-i', fileArg(source), '-map', '0:v:0', '-c', 'copy', '-movflags', '+faststart', fileArg(output)], 600_000);
        good = await matches();
      } catch (error) {
        // Cut off by quitting is not a bad copy: the recording stays as it is, for recovery.
        if (quitting.signal.aborted || !(error instanceof ToolError)) throw error;
      }
    }
    if (good) {
      await unlink(source);
      return { file, problem: null };
    }
    const kept = `${base}.mkv`;
    await rename(source, join(folder, kept));
    return { file: kept, problem: 'The MP4 copy did not check out, so the original recording was kept as it is.' };
  }

  async function finish(current: Session): Promise<Stopped> {
    await Promise.all(current.captures.map((capture) => end(capture)));
    const starts = current.captures.flatMap(({ startedAt }) => startedAt ?? []);
    const zero = starts.length > 0 ? Math.min(...starts) : Date.parse(current.startedAt);
    const tracks: Track[] = [];
    for (const capture of current.captures) {
      try {
        const finished = await remux(current.folder, capture.base);
        if (finished == null) {
          capture.state = 'failed';
          capture.error ??= 'This channel recorded nothing.';
          continue;
        }
        capture.error = finished.problem ?? capture.error;
        const offset = ((capture.startedAt ?? zero) - zero) / 1000;
        tracks.push(await media.describe(current.folder, finished.file, capture.channel, offset, 'recorded'));
        if (capture.state !== 'failed') capture.state = 'stopped';
      } catch {
        capture.state = 'failed';
        capture.error = 'This channel could not be finished. Its recording is still in the case folder.';
      }
      publish();
    }
    if (tracks.length === 0) throw new UserError('Nothing was recorded. Check the devices and try again.');
    const length = Math.max(...tracks.map(({ offset, duration }) => offset + duration));
    // Kept just inside the end, so there is still a frame to take.
    const marks = current.marks.map((at) => Math.max(0, Math.min((at - zero) / 1000, length - 0.05)));
    return { caseId: current.caseId, tracks, marks };
  }

  function stop(): Promise<Stopped> {
    if (session?.state === 'finishing' && stopPromise != null) return stopPromise;
    const current = session;
    if (current == null) return Promise.reject(new UserError('Nothing is being recorded.'));
    current.state = 'finishing';
    clearInterval(current.timer);
    publish();
    stopPromise = finish(current).finally(() => {
      session = null;
      publish();
    });
    return stopPromise;
  }

  async function recover(folder: string, department: { channels: { id: string, name: string }[] }): Promise<Track[]> {
    const files = await readdir(folder).catch(() => []);
    const left = files.filter((file) => file.endsWith(recordingSuffix)).toSorted();
    if (session?.folder === folder || left.length === 0) return [];
    // A crash loses the measured start times; the moment each file was created is the next best thing.
    const born = await Promise.all(left.map(async (file) => (await stat(join(folder, file))).birthtimeMs));
    const zero = Math.min(...born);
    const tracks: Track[] = [];
    for (const [index, name] of left.entries()) {
      const base = name.slice(0, -recordingSuffix.length);
      const channel = department.channels.find((candidate, position) => baseName(position, candidate.name) === base)
        ?? department.channels.find((candidate) => slug(candidate.name) === base.replace(/^\d+-/u, ''))
        ?? { id: randomUUID(), name: base.replace(/^\d+-/u, '') };
      try {
        const finished = await remux(folder, base);
        const apart = (born[index]! - zero) / 1000;
        // Starts more than a minute apart mean the files were copied since, so the times say nothing.
        if (finished != null) tracks.push(await media.describe(folder, finished.file, channel, apart < 60 ? apart : 0, 'recorded'));
      } catch {
        // One damaged file must not keep the others from being recovered; it stays where it is.
      }
    }
    return tracks;
  }

  async function dispose() {
    const current = session;
    const work = async () => {
      if (current == null) return;
      if (current.state === 'finishing') {
        await stopPromise?.catch(() => { /* whoever asked to stop hears why */ });
        return;
      }
      clearInterval(current.timer);
      await Promise.all(current.captures.map((capture) => end(capture)));
    };
    try {
      await within(work(), disposeTimeout - 500);
    } catch {
      // Quitting goes on: every file is already on disk.
    } finally {
      disposed = true;
      quitting.abort();
      killAll();
      process.off('exit', killAll);
      session = null;
    }
  }

  return {
    devices,
    status,
    start,
    mark,
    stop,
    recover,
    dispose,
    /** Process ids of every FFmpeg still running, so tests can check none is left behind. */
    pids: () => [...children].flatMap((child) => child.pid ?? []),
  } satisfies Recorder & { pids: () => number[] };
}
