// Pure timeline arithmetic, shared by the review screen (skip the cuts) and the exporter (leave them out).
import type { CaseFile, Cut, Track } from './types.ts';

export interface Range { in: number, out: number }

export const caseDuration = (tracks: Pick<Track, 'offset' | 'duration'>[]) => (
  tracks.reduce((end, track) => Math.max(end, track.offset + track.duration), 0)
);

export const activeCuts = (cuts: Cut[]) => cuts.filter((cut) => cut.restoredAt == null);

/** Sorted, clipped to the case, with overlapping and touching ranges joined. */
export function mergeRanges(ranges: Range[], duration: number): Range[] {
  const sorted = ranges
    .map((range) => ({ in: Math.max(0, range.in), out: Math.min(duration, range.out) }))
    .filter((range) => range.out > range.in)
    .toSorted((a, b) => a.in - b.in);
  const merged: Range[] = [];
  for (const range of sorted) {
    const last = merged.at(-1);
    if (last != null && range.in <= last.out) last.out = Math.max(last.out, range.out);
    else merged.push({ ...range });
  }
  return merged;
}

/** What is left of 0..duration once the ranges are taken out. */
export function keptRanges(removed: Range[], duration: number): Range[] {
  const kept: Range[] = [];
  let from = 0;
  for (const range of mergeRanges(removed, duration)) {
    if (range.in > from) kept.push({ in: from, out: range.in });
    from = range.out;
  }
  if (from < duration) kept.push({ in: from, out: duration });
  return kept;
}

export const removedRanges = ({ cuts, tracks }: Pick<CaseFile, 'cuts' | 'tracks'>) => mergeRanges(activeCuts(cuts), caseDuration(tracks));

/** Where playback should be: t itself, or the end of the removed range t falls in. */
export const skipRemoved = (t: number, removed: Range[]) => removed.find((range) => t >= range.in && t < range.out)?.out ?? t;
