// Finding the idle end of a case: FFmpeg reads the frames, and common/endocare/idle.ts judges every channel at once.
import { join } from 'node:path';

import type { Measured, Sample } from '../../../common/endocare/idle.ts';
import { FPS, HEIGHT, judge, sampler, WIDTH } from '../../../common/endocare/idle.ts';
import { caseDuration } from '../../../common/endocare/timeline.ts';
import type { IdleState, Settings, Track } from '../../../common/endocare/types.ts';
import { inputArgs, runTool } from '../run.ts';
import type { CaseFolders, JobContext } from '../services.ts';
import { UserError } from '../services.ts';

export { judge } from '../../../common/endocare/idle.ts';

const PIXELS = WIDTH * HEIGHT;

/** Raw video arrives in pieces of any size. */
function frameReader() {
  const { samples, push } = sampler();
  let pending = Buffer.alloc(0);
  return {
    samples,
    push(chunk: Buffer) {
      pending = Buffer.concat([pending, chunk]);
      let at = 0;
      for (; at + PIXELS <= pending.length; at += PIXELS) push(new Uint8Array(pending.subarray(at, at + PIXELS)));
      pending = pending.subarray(at);
    },
  };
}

/** null when the video can't be read cleanly from end to end. */
async function measure(path: string, duration: number, ffmpegDir: string | undefined, signal: AbortSignal): Promise<Sample[] | null> {
  const { samples, push } = frameReader();
  try {
    const { stderr } = await runTool('ffmpeg', [
      '-v', 'error', ...inputArgs(path), '-map', '0:v:0',
      '-vf', `fps=${FPS},scale=${WIDTH}:${HEIGHT}:flags=area,format=gray`, '-f', 'rawvideo', '-',
    ], { ffmpegDir, signal, onStdout: push, timeoutMs: 600_000 + duration * 1000 });
    if (stderr.trim() !== '') return null;
  } catch (error) {
    signal.throwIfAborted();
    if (error instanceof UserError) throw error;
    return null;
  }
  return Math.abs(samples.length / FPS - duration) > 2 ? null : samples;
}

export async function findIdleEnd(folders: CaseFolders, tracks: Track[], options: Settings['idle'], job: JobContext, ffmpegDir: string | undefined): Promise<IdleState> {
  const channels: Measured[] = [];
  for (const [index, track] of tracks.entries()) {
    job.progress(index / tracks.length, `Checking ${track.channelName}`);
    const samples = await measure(join(folders.recordings, track.file), track.duration, ffmpegDir, job.signal);
    if (samples == null) return { status: 'none', in: null, out: null, reason: `${track.channelName} could not be read cleanly, so nothing is suggested` };
    channels.push({ track, samples });
  }
  job.progress(1, 'Checked');
  return judge(channels, caseDuration(tracks), options);
}
