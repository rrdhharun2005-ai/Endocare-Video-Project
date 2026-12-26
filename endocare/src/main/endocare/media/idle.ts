// Finding the idle end of a case. A port of prototype/idle_trim.py, judged across every channel at once.
import { join } from 'node:path';

import { caseDuration } from '../../../common/endocare/timeline.ts';
import type { IdleState, Settings, Track } from '../../../common/endocare/types.ts';
import { inputArgs, runTool } from '../run.ts';
import type { CaseFolders, JobContext } from '../services.ts';
import { UserError } from '../services.ts';

const WIDTH = 64;
const HEIGHT = 36;
const PIXELS = WIDTH * HEIGHT;
const FPS = 2;
/** A cell changed if its grey level moved more than this (of 255) */
const LEVELS = 6;
const MAX_CHANGED = 0.001;
const MIN_KEPT = 10;

export interface Sample { still: boolean, blank: boolean }

function changed(a: Uint8Array, b: Uint8Array) {
  let cells = 0;
  for (let index = 0; index < PIXELS; index += 1) if (Math.abs(a[index]! - b[index]!) > LEVELS) cells += 1;
  return cells / PIXELS;
}

/** Nearly one level everywhere: black, blue, or a plain "no signal" card */
function isBlank(frame: Uint8Array) {
  const middle = frame.toSorted()[PIXELS / 2]!;
  let near = 0;
  for (const level of frame) if (Math.abs(level - middle) <= 8) near += 1;
  return near / PIXELS >= 0.95;
}

/** A still run is measured against its first frame as well as the previous one, so a slow drift cannot pass as stillness. */
function sampler() {
  const samples: Sample[] = [];
  let previous: Uint8Array | undefined;
  let anchor: Uint8Array | undefined;
  let pending = Buffer.alloc(0);
  return {
    samples,
    push(chunk: Buffer) {
      pending = Buffer.concat([pending, chunk]);
      let at = 0;
      for (; at + PIXELS <= pending.length; at += PIXELS) {
        const frame = new Uint8Array(pending.subarray(at, at + PIXELS));
        const still = previous != null && anchor != null && changed(frame, previous) <= MAX_CHANGED && changed(frame, anchor) <= MAX_CHANGED;
        if (!still) anchor = frame;
        samples.push({ still, blank: isBlank(frame) });
        previous = frame;
      }
      pending = pending.subarray(at);
    },
  };
}

/** null when the video can't be read cleanly from end to end. */
async function measure(path: string, duration: number, ffmpegDir: string | undefined, signal: AbortSignal): Promise<Sample[] | null> {
  const { samples, push } = sampler();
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

/** Index where the unbroken run at the end begins, or the length if there is none. */
function tailStart(samples: Sample[], holds: (sample: Sample) => boolean) {
  let index = samples.length;
  while (index > 0 && holds(samples[index - 1]!)) index -= 1;
  return index;
}

export interface Measured { track: Pick<Track, 'channelName' | 'offset' | 'duration'>, samples: Sample[] }

/** Case time from which this channel is either still or over. */
function quietFrom({ track, samples }: Measured) {
  const first = tailStart(samples, (sample) => sample.still);
  if (first === samples.length) return track.offset + track.duration;
  // The first still sample matches the one before it, so idle began there.
  const start = Math.max(first - 1, 0);
  // Quiet from its first frame: before that it had no picture, so it never stands in the way.
  return start === 0 ? 0 : track.offset + start / FPS;
}

const none = (reason: string): IdleState => ({ status: 'none', in: null, out: null, reason });

function suggestion(from: number, end: number, margin: number, reason: string): IdleState {
  const cutIn = from + margin;
  if (from < MIN_KEPT) return none('Almost the whole case is idle. Please look through it yourself.');
  if (cutIn >= end - 1) return none('The idle part at the end is too short to remove.');
  return { status: 'suggested', in: cutIn, out: end, reason };
}

export function judge(channels: Measured[], end: number, { minSeconds, marginSeconds }: Settings['idle']): IdleState {
  const [first] = channels;
  if (first == null) return none('There is no recording to check.');
  const seconds = (from: number) => `${Math.round(end - from)} s`;

  const quiet = Math.max(...channels.map((channel) => quietFrom(channel)));
  if (end - quiet >= minSeconds) {
    const blank = channels.every(({ samples }) => samples.at(-1)?.blank);
    return suggestion(quiet, end, marginSeconds, blank ? `Every channel went blank ${seconds(quiet)} before the end` : `Nothing moved on any channel for the last ${seconds(quiet)}`);
  }

  const { track, samples } = first;
  const index = tailStart(samples, (sample) => sample.blank);
  const from = track.offset + index / FPS;
  if (index < samples.length && (samples.length - index) / FPS >= minSeconds) {
    return suggestion(from, end, marginSeconds, `${track.channelName} went blank ${seconds(from)} before the end`);
  }
  return none(`No idle stretch of ${minSeconds} s or more at the end`);
}

export async function findIdleEnd(folders: CaseFolders, tracks: Track[], options: Settings['idle'], job: JobContext, ffmpegDir: string | undefined): Promise<IdleState> {
  const channels: Measured[] = [];
  for (const [index, track] of tracks.entries()) {
    job.progress(index / tracks.length, `Checking ${track.channelName}`);
    const samples = await measure(join(folders.recordings, track.file), track.duration, ffmpegDir, job.signal);
    if (samples == null) return none(`${track.channelName} could not be read cleanly, so nothing is suggested`);
    channels.push({ track, samples });
  }
  job.progress(1, 'Checked');
  return judge(channels, caseDuration(tracks), options);
}
