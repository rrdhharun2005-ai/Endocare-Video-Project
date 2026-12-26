// The app owns case time. No video is the master: each one is held to `t - offset`.
import type { Range } from '../../../common/endocare/timeline.ts';
import { skipRemoved } from '../../../common/endocare/timeline.ts';
import type { Track } from '../../../common/endocare/types.ts';
import { getPreviewRateFactor } from '../../src/util/previewSync.ts';

export const rates = [0.5, 1, 2, 4] as const;
export type Rate = typeof rates[number];

type Timed = Pick<Track, 'offset' | 'duration' | 'fps'>;

const fpsOf = (fps: number) => (fps > 0 ? fps : 25);
const frameNumber = (t: number, fps: number) => Math.floor(t * fpsOf(fps) + 1e-6);

/** The middle of the frame shown at `fileTime`, so rounding never shows the one before. */
export function seekTarget(fileTime: number, { duration, fps }: Pick<Timed, 'duration' | 'fps'>) {
  const last = Math.max(0, frameNumber(duration - 0.5 / fpsOf(fps), fps));
  return (Math.min(last, Math.max(0, frameNumber(fileTime, fps))) + 0.5) / fpsOf(fps);
}

/** Start of the frame `direction` frames away from the one shown at t. */
export const stepFrame = (t: number, fps: number, direction: number, duration: number) => (
  Math.min(duration, Math.max(0, (frameNumber(t, fps) + direction) / fpsOf(fps)))
);

/** Case time at which the frame of `track` shown at t begins: what a picture or a mark refers to. */
export const frameStart = (t: number, track: Pick<Timed, 'offset' | 'fps'>) => (
  Math.max(0, track.offset + frameNumber(t - track.offset, track.fps) / fpsOf(track.fps))
);

// Channels recorded together start and stop a few frames apart. That is not a missing picture.
const slack = 0.25;

const covers = (t: number, { offset, duration }: Pick<Timed, 'offset' | 'duration'>) => t >= offset && t < offset + duration;

/** Just outside its first or last frame, a track still shows that frame. */
export const hasPicture = (t: number, { offset, duration }: Pick<Timed, 'offset' | 'duration'>) => t >= offset - slack && t <= offset + duration + slack;

/** What a channel shows at t: the recording that covers it, or else one that only just misses. */
export function shownAt<T extends Pick<Timed, 'offset' | 'duration'>>(t: number, tracks: T[]) {
  return tracks.find((track) => covers(t, track)) ?? tracks.find((track) => hasPicture(t, track));
}

/** A picture is only taken from inside a recording, so move the moment by the little that takes. */
export function stillMoment<T extends Pick<Timed, 'offset' | 'duration'>>(t: number, shown: T[]) {
  const from = Math.max(...shown.map((track) => track.offset));
  const to = Math.min(...shown.map((track) => track.offset + track.duration)) - 1e-3;
  const moment = Math.min(to, Math.max(from, t));
  return { t: moment, tracks: shown.filter((track) => covers(moment, track)) };
}

export const rangeAt = (t: number, ranges: Range[]) => ranges.find((range) => t >= range.in && t < range.out) ?? null;

/** Playback moves `step` seconds, jumping over removed parts except the one being looked at. */
export function advance(t: number, step: number, removed: Range[], duration: number, viewing: Range | null): { t: number, ended: boolean } {
  let next = t + step;
  const looking = viewing != null && next >= viewing.in && next < viewing.out;
  const cut = looking ? null : rangeAt(next, removed);
  // A removed ending: stop on the last moment that is kept.
  if (cut != null && cut.out >= duration - 1e-3) return { t: Math.max(0, cut.in - 1e-3), ended: true };
  if (cut != null) next = cut.out;
  return next >= duration ? { t: duration, ended: true } : { t: next, ended: false };
}

/** Where Play starts from: here, past a cut, or back at the beginning when nothing is left ahead. */
export function playFrom(t: number, removed: Range[], duration: number, viewing: Range | null) {
  if (viewing != null && rangeAt(t, [viewing]) != null) return t;
  const over = skipRemoved(t + 0.05, removed) >= duration - 1e-3;
  return skipRemoved(over ? 0 : t, removed);
}

export interface Player { el: HTMLVideoElement, track: Timed }
export interface ClockView { t: number, playing: boolean }

export function createClock() {
  let t = 0;
  let playing = false;
  let rate: Rate = 1;
  let duration = 0;
  let removed: Range[] = [];
  let viewing: Range | null = null;
  let frame = 0;
  let watchdog: ReturnType<typeof setTimeout> | undefined;
  let last = 0;
  let resumeAfterScrub = false;
  const players = new Map<string, Player>();
  const pending = new Map<HTMLVideoElement, number>();
  const factors = new Map<HTMLVideoElement, number>();
  const listeners = new Set<(view: ClockView) => void>();

  const emit = () => { for (const listener of listeners) listener({ t, playing }); };

  /** At most one seek in flight per video, always ending on the last position asked for. */
  function seekVideo(el: HTMLVideoElement, time: number) {
    const video = el;
    if (video.seeking) pending.set(video, time);
    else if (Math.abs(video.currentTime - time) > 1e-4) video.currentTime = time;
  }

  function settle(player: Player) {
    const { el: video, track } = player;
    video.pause();
    video.playbackRate = rate;
    seekVideo(video, seekTarget(t - track.offset, track));
  }

  const settleAll = () => { for (const player of players.values()) settle(player); };

  const active = () => players.values().filter(({ el, track }) => el.error == null && hasPicture(t, track)).toArray();

  const isWaiting = ({ el, track }: Player) => (
    el.seeking || (el.readyState < 3 && !el.ended && t - track.offset < track.duration - 0.2)
  );

  function follow(player: Player) {
    const { el: video, track } = player;
    const target = t - track.offset;
    // Held on the first or last frame, just outside the recording.
    if (target < 0 || target >= track.duration - 0.05) {
      video.pause();
      return;
    }
    const diff = target - video.currentTime;
    if (Math.abs(diff) > 1) {
      video.currentTime = Math.max(0, target);
      return;
    }
    const factor = getPreviewRateFactor(diff, factors.get(video) ?? 1, rate);
    factors.set(video, factor);
    if (video.playbackRate !== rate * factor) video.playbackRate = rate * factor;
    if (video.paused) video.play().catch(() => undefined);
  }

  function pause() {
    if (!playing) return;
    playing = false;
    cancelAnimationFrame(frame);
    clearTimeout(watchdog);
    settleAll();
    emit();
  }

  /** Frames stop coming when the window is covered or busy. The videos must not run on by themselves. */
  function guard() {
    clearTimeout(watchdog);
    watchdog = setTimeout(settleAll, 150);
  }

  function tick(now: number) {
    guard();
    // A long gap (a hidden window) is not playback.
    const elapsed = Math.min(0.25, Math.max(0, (now - last) / 1000));
    last = now;
    const visible = active();
    if (visible.some((player) => isWaiting(player))) {
      for (const { el } of visible) el.pause();
    } else {
      const next = advance(t, elapsed * rate, removed, duration, viewing);
      t = next.t;
      if (viewing != null && rangeAt(t, [viewing]) == null) viewing = null;
      if (next.ended) {
        pause();
        return;
      }
      for (const player of players.values()) {
        if (hasPicture(t, player.track)) follow(player);
        else if (!player.el.paused) player.el.pause();
      }
      emit();
    }
    frame = requestAnimationFrame(tick);
  }

  function play() {
    if (playing || duration <= 0) return;
    t = playFrom(t, removed, duration, viewing);
    settleAll();
    playing = true;
    last = performance.now();
    guard();
    frame = requestAnimationFrame(tick);
    emit();
  }

  /** A move made by hand. Landing in a removed part shows it. */
  function seek(time: number) {
    t = Math.min(duration, Math.max(0, time));
    viewing = rangeAt(t, removed);
    if (playing) {
      for (const { el, track } of players.values()) seekVideo(el, Math.max(0, seekTarget(t - track.offset, track)));
    } else settleAll();
    emit();
  }

  return {
    get t() { return t; },
    get playing() { return playing; },
    get rate() { return rate; },
    play,
    pause,
    seek,
    toggle: () => (playing ? pause() : play()),
    setRate(value: Rate) { rate = value; factors.clear(); for (const { el } of players.values()) el.playbackRate = value; },
    setTimeline(nextRemoved: Range[], nextDuration: number) {
      const changed = JSON.stringify(nextRemoved) !== JSON.stringify(removed);
      const first = duration === 0;
      removed = nextRemoved;
      duration = nextDuration;
      if (changed) viewing = null;
      if (first) t = skipRemoved(0, removed);
      t = Math.min(t, duration);
      if (!playing) settleAll();
      emit();
    },
    attach(id: string, player: Player) {
      const { el } = player;
      const video = el;
      players.set(id, player);
      const onSeeked = () => {
        const next = pending.get(el);
        pending.delete(el);
        if (next != null) seekVideo(el, next);
      };
      const onLoaded = () => { if (!playing) settle(player); };
      el.addEventListener('seeked', onSeeked);
      el.addEventListener('loadedmetadata', onLoaded);
      video.playbackRate = rate;
      if (!playing) settle(player);
      return () => {
        el.removeEventListener('seeked', onSeeked);
        el.removeEventListener('loadedmetadata', onLoaded);
        el.pause();
        pending.delete(el);
        factors.delete(el);
        if (players.get(id) === player) players.delete(id);
      };
    },
    /** Dragging: hold still while the hand moves, carry on afterwards. */
    beginScrub() { resumeAfterScrub = playing; pause(); },
    endScrub() { if (resumeAfterScrub) play(); resumeAfterScrub = false; },
    subscribe(listener: (view: ClockView) => void) {
      listeners.add(listener);
      listener({ t, playing });
      return () => { listeners.delete(listener); };
    },
  };
}

export type Clock = ReturnType<typeof createClock>;
