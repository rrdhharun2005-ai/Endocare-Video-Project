// Deciding whether a case ends in an idle stretch, from small grey frames of every channel. A port of prototype/idle_trim.py.
// The installed app reads the frames with FFmpeg and the online app in the browser; both decide here.
import type { IdleState, Settings, Track } from './types.ts';

export const WIDTH = 64;
export const HEIGHT = 36;
const PIXELS = WIDTH * HEIGHT;
export const FPS = 2;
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
export function sampler() {
  const samples: Sample[] = [];
  let previous: Uint8Array | undefined;
  let anchor: Uint8Array | undefined;
  return {
    samples,
    push(frame: Uint8Array) {
      const still = previous != null && anchor != null && changed(frame, previous) <= MAX_CHANGED && changed(frame, anchor) <= MAX_CHANGED;
      if (!still) anchor = frame;
      samples.push({ still, blank: isBlank(frame) });
      previous = frame;
    },
  };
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
