// Bringing files in: tokens for what the person picked, a checked copy, and a playable copy where needed.
import { createHash, randomUUID } from 'node:crypto';
import { chmod, lstat, open, readdir, rename, rm, stat, statfs } from 'node:fs/promises';
import { basename, isAbsolute, join, parse } from 'node:path';

import type { PickedFile, PickResult, Track } from '../../../common/endocare/types.ts';
import { fileArg, inputArgs, runTool, ToolError, toolPath } from '../run.ts';
import type { JobContext } from '../services.ts';
import { UserError } from '../services.ts';
import { h264Args } from './encode.ts';
import { shortId, slug } from './names.ts';
import type { Probe } from './probe.ts';
import { probe, sha256 } from './probe.ts';

const MAX_BYTES = 200 * 1024 ** 3;
const SPARE_BYTES = 1024 ** 3;
const TOKEN_LIFE = 60 * 60 * 1000;
const MAX_TOKENS = 200;
const SAME_SESSION = 6 * 3600;
// What a case file can hold. Checked here, so nothing is copied that couldn't then be filed.
const MAX_SIDE = 16_384;
const MAX_SECONDS = 7 * 24 * 3600;

interface Offer { path: string, bytes: number, mtimeMs: number, expires: number, info: Probe }

export interface ImportRequest { token: string, channelId: string, channelName: string }

type Progress = (bytes: number) => void;

/** The file name alone, safe to show back to the person who picked it. */
const shownName = (path: string) => basename(path).slice(0, 120);

async function check(path: string, ffmpegDir: string | undefined): Promise<Omit<Offer, 'expires'> | { reason: string }> {
  // Two leading slashes is a network share or a device such as \\.\PhysicalDrive0.
  if (!isAbsolute(path) || /^[\\/]{2}/u.test(path)) return { reason: 'Copy it to this computer first, then choose it again.' };
  const stats = await lstat(path).catch(() => null);
  if (stats == null) return { reason: 'This file could not be opened.' };
  if (!stats.isFile()) return { reason: 'This is a link or a folder. Choose the video file itself.' };
  if (stats.size === 0) return { reason: 'This file is empty.' };
  if (stats.size > MAX_BYTES) return { reason: 'This file is larger than 200 GB.' };
  const info = await probe(path, ffmpegDir).catch((error: unknown) => {
    if (error instanceof UserError) throw error;
    return null;
  });
  if (info == null) return { reason: 'This isn\'t a video EndoCare can read.' };
  if (Math.max(info.width, info.height) > MAX_SIDE) return { reason: 'This picture is too large for EndoCare.' };
  if (info.duration > MAX_SECONDS) return { reason: 'This recording is longer than a week.' };
  return { path, bytes: stats.size, mtimeMs: stats.mtimeMs, info };
}

function pickedFile(token: string, { path, bytes, mtimeMs, info }: Offer): PickedFile {
  return {
    token,
    name: shownName(path),
    bytes,
    duration: info.duration,
    width: info.width,
    height: info.height,
    codec: info.codec,
    startedAt: info.createdAt ?? new Date(mtimeMs - info.duration * 1000).toISOString(),
  };
}

/** Only the recorder's own start times place channels against each other: a file's time changes when it is copied. */
function offsets(offers: Offer[]): number[] {
  const starts = offers.map(({ info }) => (info.createdAt == null ? NaN : Date.parse(info.createdAt) / 1000));
  const first = Math.min(...starts);
  const together = starts.length > 1 && Math.max(...starts) - first <= SAME_SESSION;
  return starts.map((start) => (together ? start - first : 0));
}

/** The extension that matches what is really inside, whatever the file was called. */
function extension(format: string, path: string) {
  const given = parse(path).ext.slice(1).toLowerCase();
  if (format.includes('mov')) return ['mp4', 'm4v', 'mov'].includes(given) ? given : 'mp4';
  if (format.includes('matroska')) return given === 'webm' ? 'webm' : 'mkv';
  if (format === 'asf') return 'wmv';
  if (format === 'mpeg') return 'mpg';
  return format === 'mpegts' ? 'ts' : 'avi';
}

const chromiumCodec = ({ codec, pixelFormat }: Probe) => codec === 'vp9' || codec === 'av1' || (codec === 'h264' && ['yuv420p', 'yuvj420p'].includes(pixelFormat));

const playable = (info: Probe, ext: string) => ['mp4', 'm4v', 'mov'].includes(ext) && chromiumCodec(info);

export async function removeFile(path: string) {
  await chmod(path, 0o666).catch(() => undefined);
  await rm(path, { force: true });
}

async function copyHashed(from: string, to: string, signal: AbortSignal, onBytes: Progress) {
  const hash = createHash('sha256');
  const source = await open(from, 'r');
  try {
    const target = await open(to, 'wx');
    try {
      const buffer = Buffer.allocUnsafe(4 * 1024 * 1024);
      for (;;) {
        signal.throwIfAborted();
        const { bytesRead } = await source.read(buffer, 0, buffer.length);
        if (bytesRead === 0) break;
        hash.update(buffer.subarray(0, bytesRead));
        await target.writeFile(buffer.subarray(0, bytesRead));
        onBytes(bytesRead);
      }
      await target.sync();
    } finally {
      await target.close();
    }
  } finally {
    await source.close();
  }
  return hash.digest('hex');
}

async function unchanged({ path, bytes, mtimeMs }: Offer) {
  const stats = await lstat(path).catch(() => null);
  return stats != null && stats.isFile() && stats.size === bytes && stats.mtimeMs === mtimeMs;
}

/** An MP4 Chromium can play. Repackaged when only the container is wrong, otherwise encoded. */
async function makePlayable(input: string, output: string, info: Probe, ffmpegDir: string | undefined, job: Pick<JobContext, 'signal'>, onSeconds: (seconds: number) => void) {
  const part = `${output}.part`;
  const run = (video: string[]) => runTool('ffmpeg', [
    '-v', 'error', '-y', '-fflags', '+genpts', ...inputArgs(input),
    '-map', '0:v:0', '-map', '0:a:0?', ...video, '-c:a', 'aac',
    '-map_metadata', '-1', '-map_chapters', '-1', '-movflags', '+faststart', '-f', 'mp4', fileArg(part),
  ], { ffmpegDir, signal: job.signal, onProgress: onSeconds, timeoutMs: 600_000 + info.duration * 10_000 });
  const encode = async () => run([...await h264Args(ffmpegDir), '-vf', 'scale=trunc(iw/2)*2:trunc(ih/2)*2,format=yuv420p', '-force_key_frames', 'expr:gte(t,n_forced)']);
  try {
    // A remux that fails, for want of timestamps say, is worth encoding.
    const remux = () => run(['-c:v', 'copy']).catch((error: unknown) => {
      if (!(error instanceof ToolError)) throw error;
      return encode();
    });
    await (chromiumCodec(info) ? remux() : encode());
    await rename(part, output);
    await chmod(output, 0o444);
  } catch (error) {
    await removeFile(part);
    throw error;
  }
}

async function nextNumber(folder: string) {
  const numbers = (await readdir(folder)).map((name) => Number(/^(\d+)-/u.exec(name)?.[1] ?? 0));
  return Math.max(0, ...numbers) + 1;
}

interface Copy { offer: Offer, request: ImportRequest, offset: number, number: number }

interface Reports { copying: Progress, preparing: Progress }

async function copyIn(folder: string, { offer: source, request, offset, number }: Copy, ffmpegDir: string | undefined, job: JobContext, created: string[], { copying, preparing }: Reports): Promise<Track> {
  if (!await unchanged(source)) throw new UserError('A file changed after you chose it. Choose the files again.');
  const id = randomUUID();
  const ext = extension(source.info.format, source.path);
  const stem = `${String(number).padStart(2, '0')}-${slug(request.channelName)}-${shortId(id)}`;
  const file = `${stem}.${ext}`;
  const target = join(folder, file);
  const part = `${target}.part`;
  created.push(part);
  const hash = await copyHashed(source.path, part, job.signal, copying);
  if (!await unchanged(source)) throw new UserError('A file changed while it was being copied. Check nothing is still writing to it.');
  if (await sha256(part, job.signal, copying) !== hash) throw new UserError('The copy did not match the original. Check the disk, then try again.');
  await rename(part, target);
  created.push(target);
  await chmod(target, 0o444);

  let playbackFile: string | null = null;
  if (!playable(source.info, ext)) {
    playbackFile = `${stem}-play.mp4`;
    const output = join(folder, playbackFile);
    created.push(output);
    // Counted as one more pass over the file, so the bar keeps moving through a long conversion.
    let reached = 0;
    await makePlayable(target, output, source.info, ffmpegDir, job, (seconds) => {
      const at = Math.min(1, seconds / source.info.duration) * source.bytes;
      preparing(at - reached);
      reached = at;
    });
  }

  const { info, bytes } = source;
  job.signal.throwIfAborted();
  return {
    id,
    channelId: request.channelId,
    channelName: request.channelName,
    file,
    playbackFile,
    offset,
    duration: info.duration,
    width: info.width,
    height: info.height,
    fps: info.fps,
    codec: info.codec,
    bytes,
    sha256: hash,
    source: 'imported',
  };
}

export function createImporter(ffmpegDir: string | undefined) {
  const tokens = new Map<string, Offer>();

  function remember(checked: Omit<Offer, 'expires'>) {
    const token = randomUUID();
    tokens.set(token, { ...checked, expires: Date.now() + TOKEN_LIFE });
    for (const oldest of tokens.keys()) {
      if (tokens.size <= MAX_TOKENS) break;
      tokens.delete(oldest);
    }
    return token;
  }

  async function offer(paths: string[]): Promise<PickResult> {
    await toolPath('ffprobe', ffmpegDir);
    const result: PickResult = { files: [], rejected: [] };
    for (const path of paths) {
      const checked = await check(path, ffmpegDir);
      if ('reason' in checked) result.rejected.push({ name: shownName(path), reason: checked.reason });
      else result.files.push(pickedFile(remember(checked), { ...checked, expires: 0 }));
    }
    return result;
  }

  async function importFiles(folder: string, requests: ImportRequest[], job: JobContext): Promise<Track[]> {
    const offers = requests.map(({ token }) => {
      const found = tokens.get(token);
      if (found == null || found.expires < Date.now()) throw new UserError('Choose the files again.');
      return found;
    });
    if (new Set(requests.map(({ token }) => token)).size !== requests.length) throw new UserError('Choose each file only once.');

    // Claimed before anything is awaited, so a second call can't use the same files.
    for (const { token } of requests) tokens.delete(token);
    const totalBytes = offers.reduce((sum, { bytes }) => sum + bytes, 0);
    const disk = await statfs(folder);
    if (disk.bavail * disk.bsize < totalBytes + SPARE_BYTES) {
      // Nothing was copied, so the same choice still works once there is room.
      for (const [index, { token }] of requests.entries()) tokens.set(token, offers[index]!);
      throw new UserError('There isn\'t enough free space. Free some up, then try again.');
    }

    const starts = offsets(offers);
    const created: string[] = [];
    const tracks: Track[] = [];
    // Each file is read twice, to copy it and to check the copy, and once more if it has to be converted.
    const work = offers.reduce((sum, { bytes, info, path }) => sum + bytes * (playable(info, extension(info.format, path)) ? 2 : 3), 0);
    let done = 0;
    const counter = (label: string) => (bytes: number) => {
      done += bytes;
      job.progress(Math.min(0.99, done / work), label);
    };
    try {
      let number = await nextNumber(folder);
      for (const [index, request] of requests.entries()) {
        const place = `${index + 1} of ${requests.length}`;
        const reports = { copying: counter(`Copying ${place}`), preparing: counter(`Making a copy that plays here, ${place}`) };
        tracks.push(await copyIn(folder, { offer: offers[index]!, request, offset: starts[index]!, number }, ffmpegDir, job, created, reports));
        number += 1;
      }
    } catch (error) {
      await Promise.all(created.map((path) => removeFile(path)));
      job.signal.throwIfAborted();
      if (error instanceof UserError) throw error;
      // The original error names the chosen file, which may carry a patient's name.
      throw new UserError('Couldn\'t copy the recordings. Check the files and free space, then try again.');
    }
    job.progress(1, 'Copied');
    return tracks;
  }

  async function describe(folder: string, file: string, channel: { id: string, name: string }, offset: number, source: Track['source']): Promise<Track> {
    const path = join(folder, file);
    const [info, stats] = await Promise.all([probe(path, ffmpegDir), stat(path)]);
    if (info == null) throw new UserError('A recording has no readable picture. It is kept in the case folder.');
    const hash = await sha256(path);
    await chmod(path, 0o444);
    return {
      id: randomUUID(),
      channelId: channel.id,
      channelName: channel.name,
      file,
      playbackFile: null,
      offset: Math.max(0, offset),
      duration: info.duration,
      width: info.width,
      height: info.height,
      fps: info.fps,
      codec: info.codec,
      bytes: stats.size,
      sha256: hash,
      source,
    };
  }

  return { offer, importFiles, describe };
}
