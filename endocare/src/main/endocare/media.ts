// Everything that reads or writes video: import, stills, posters, idle detection, export and verification.
import { randomUUID } from 'node:crypto';
import { lstat, mkdir, rename, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { z } from 'zod';

import type { Integrity, Track } from '../../common/endocare/types.ts';
import { exportCase } from './media/export.ts';
import { findIdleEnd } from './media/idle.ts';
import { createImporter } from './media/import.ts';
import { probe, sha256 } from './media/probe.ts';
import { fileArg, inputArgs, runTool, ToolError } from './run.ts';
import type { CaseFolders, JobContext, Media } from './services.ts';
import { UserError } from './services.ts';

const exists = async (path: string) => (await lstat(path).catch(() => null))?.isFile() === true;

/** Writes one JPEG frame under a temporary name, then renames it. False when there is no frame at that time. */
async function writeFrame(recording: string, seconds: number, output: string, width: number | null, ffmpegDir: string | undefined) {
  const temp = `${output}.${randomUUID()}.part`;
  const scale = width == null ? '' : `${width}:-2:`;
  try {
    await runTool('ffmpeg', [
      '-v', 'error', '-ss', seconds.toFixed(6), ...inputArgs(recording), '-map', '0:v:0', '-frames:v', '1',
      '-vf', `scale=${scale}out_range=full,format=yuvj420p`, '-q:v', '2', '-c:v', 'mjpeg', '-f', 'image2', '-update', '1', fileArg(temp),
    ], { ffmpegDir, timeoutMs: 120_000 });
    if (!await exists(temp)) return false;
    await rename(temp, output);
    return true;
  } catch (error) {
    if (error instanceof ToolError) return false;
    throw error;
  } finally {
    await rm(temp, { force: true });
  }
}

async function readable(recording: string, ffmpegDir: string | undefined) {
  const info = await probe(recording, ffmpegDir).catch((error: unknown) => {
    if (error instanceof UserError) throw error;
    return null;
  });
  if (info == null) throw new UserError('This recording can\'t be read. Check that the case folder is complete.');
  return info;
}

async function still(recording: string, fileTime: number, output: string, ffmpegDir: string | undefined) {
  const { duration, fps } = await readable(recording, ffmpegDir);
  const lastFrame = Math.max(0, duration - 1 / (fps || 25));
  const wanted = Math.min(Math.max(0, fileTime), lastFrame);
  // The last moments can be shorter than the container claims, so step back before giving up.
  const tries = wanted >= lastFrame - 0.5 ? [wanted, wanted - 0.25, wanted - 1] : [wanted];
  for (const seconds of tries) {
    if (await writeFrame(recording, Math.max(0, seconds), output, null, ffmpegDir)) return;
  }
  throw new UserError('Couldn\'t take a picture at this moment. Try a moment earlier.');
}

async function verifyTrack(folders: CaseFolders, track: Track, signal: AbortSignal): Promise<Integrity> {
  const path = join(folders.recordings, track.file);
  const result = (reason: string | null) => ({ trackId: track.id, ok: reason == null, reason });
  if (!await exists(path)) return result(`The ${track.channelName} recording is missing.`);
  try {
    return result(await sha256(path, signal) === track.sha256 ? null : `The ${track.channelName} recording has changed since it was saved.`);
  } catch {
    signal.throwIfAborted();
    return result(`The ${track.channelName} recording could not be read.`);
  }
}

async function verify(folders: CaseFolders, tracks: Track[], job: JobContext) {
  const results: Integrity[] = [];
  for (const [index, track] of tracks.entries()) {
    job.progress(index / tracks.length, `Checking ${track.channelName}`);
    results.push(await verifyTrack(folders, track, job.signal));
  }
  job.progress(1, 'Checked');
  return results;
}

export function createMedia({ cacheDir, ffmpegDir }: { cacheDir: string, ffmpegDir?: string | undefined }): Media {
  const posters = new Map<string, Promise<string>>();

  async function makePoster(recording: string, output: string) {
    if (await exists(output)) return output;
    await mkdir(cacheDir, { recursive: true });
    const { duration } = await readable(recording, ffmpegDir);
    if (await writeFrame(recording, duration * 0.1, output, 480, ffmpegDir) || await writeFrame(recording, 0, output, 480, ffmpegDir)) return output;
    throw new UserError('Couldn\'t make a preview picture for this recording.');
  }

  function poster(recording: string, cacheKey: string) {
    const key = z.uuid().parse(cacheKey);
    let made = posters.get(key);
    if (made == null) {
      made = makePoster(recording, join(cacheDir, `${key}.jpg`)).finally(() => posters.delete(key));
      posters.set(key, made);
    }
    return made;
  }

  return {
    ...createImporter(ffmpegDir),
    still: (recording, fileTime, output) => still(recording, fileTime, output, ffmpegDir),
    poster: async (recording, cacheKey) => poster(recording, cacheKey),
    findIdleEnd: (folders, tracks, options, job) => findIdleEnd(folders, tracks, options, job, ffmpegDir),
    exportCase: (folders, file, options, job) => exportCase(folders, file, options, job, ffmpegDir),
    verify,
  };
}
