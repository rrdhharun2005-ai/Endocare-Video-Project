// Pure geometry: which channels share a row, where the pictures go, and where the ruler ticks fall.
import type { Track } from '../../../common/endocare/types.ts';

export interface Lane { id: string, name: string, tracks: Track[] }

/** One lane per channel. A second recording of a channel that overlaps the first gets its own lane. */
export function channelLanes(tracks: Track[]): Lane[] {
  const lanes: (Lane & { channelId: string })[] = [];
  for (const track of tracks) {
    const lane = lanes.find((candidate) => candidate.channelId === track.channelId && candidate.tracks.every((other) => (
      track.offset >= other.offset + other.duration || other.offset >= track.offset + track.duration
    )));
    if (lane == null) lanes.push({ id: track.id, channelId: track.channelId, name: track.channelName, tracks: [track] });
    else lane.tracks.push(track);
  }
  return lanes.map(({ id, name, tracks: own }) => ({ id, name, tracks: own }));
}

export interface Box { x: number, y: number, width: number, height: number }
interface Area { width: number, height: number }

export const gap = 8;

function fit({ width, height }: Area, aspect: number): Area {
  const fitted = Math.max(0, Math.min(width, height * aspect));
  return { width: fitted, height: fitted / aspect };
}

/** Equal pictures, with whichever column count makes them largest, centred. */
export function gridBoxes(count: number, area: Area, aspect: number): Box[] {
  let best = { columns: 1, width: 0, height: 0 };
  for (let columns = 1; columns <= count; columns += 1) {
    const rows = Math.ceil(count / columns);
    const size = fit({ width: (area.width - gap * (columns - 1)) / columns, height: (area.height - gap * (rows - 1)) / rows }, aspect);
    if (size.width > best.width) best = { columns, ...size };
  }
  const { columns, width, height } = best;
  const rows = Math.ceil(count / columns);
  const top = (area.height - rows * height - (rows - 1) * gap) / 2;
  return Array.from({ length: count }, (_, i) => {
    const row = Math.floor(i / columns);
    const inRow = Math.min(columns, count - row * columns);
    const left = (area.width - inRow * width - (inRow - 1) * gap) / 2;
    return { x: left + (i % columns) * (width + gap), y: top + row * (height + gap), width, height };
  });
}

/** One large picture with the others in a strip below or beside it, whichever leaves the large one larger. */
export function focusBoxes(count: number, focus: number, area: Area, aspect: number): Box[] {
  const others = count - 1;
  if (others === 0) return gridBoxes(1, area, aspect);
  const thickness = (length: number) => Math.min(160, Math.max(64, length * 0.18));
  const slot = (length: number) => (length - gap * (others - 1)) / others;

  const belowHeight = thickness(area.height);
  const below = fit({ width: area.width, height: area.height - belowHeight - gap }, aspect);
  const besideWidth = thickness(area.width);
  const beside = fit({ width: area.width - besideWidth - gap, height: area.height }, aspect);
  const under = below.width >= beside.width;

  const main = under ? below : beside;
  const small = fit(under ? { width: slot(area.width), height: belowHeight } : { width: besideWidth, height: slot(area.height) }, aspect);
  const strip = others * (under ? small.width : small.height) + (others - 1) * gap;
  const total = under ? main.height + gap + small.height : main.width + gap + small.width;
  const start = ((under ? area.height : area.width) - total) / 2;
  const mainBox = under
    ? { x: (area.width - main.width) / 2, y: start, ...main }
    : { x: start, y: (area.height - main.height) / 2, ...main };

  let placed = 0;
  return Array.from({ length: count }, (_, i) => {
    if (i === focus) return mainBox;
    const n = placed;
    placed += 1;
    return under
      ? { x: (area.width - strip) / 2 + n * (small.width + gap), y: start + main.height + gap, ...small }
      : { x: start + main.width + gap, y: (area.height - strip) / 2 + n * (small.height + gap), ...small };
  });
}

const steps = [0.1, 0.5, 1, 2, 5, 10, 15, 30, 60, 120, 300, 600, 900, 1800, 3600, 7200];

/** Seconds between labels, so that they are at least `apart` pixels from each other. */
export const tickStep = (pixelsPerSecond: number, apart = 72) => steps.find((step) => step * pixelsPerSecond >= apart) ?? steps.at(-1)!;

/** Labelled times between two moments, both ends widened to whole steps. */
export function ticks(from: number, to: number, step: number) {
  const first = Math.max(0, Math.floor(from / step));
  return Array.from({ length: Math.max(0, Math.floor(to / step) - first + 1) }, (_, i) => (first + i) * step);
}
