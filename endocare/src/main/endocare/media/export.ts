// Writing the kept parts of a case to new MP4 files. Fast copies the stream; exact re-encodes to the frame.
import { randomUUID } from 'node:crypto';
import { mkdir, rename, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

import type { Range } from '../../../common/endocare/timeline.ts';
import { caseDuration, keptRanges, removedRanges } from '../../../common/endocare/timeline.ts';
import type { CaseFile, ExportMode, ExportRecord, Track } from '../../../common/endocare/types.ts';
import { fileArg, inputArgs, runTool, ToolError } from '../run.ts';
import type { CaseFolders, JobContext } from '../services.ts';
import { UserError } from '../services.ts';
import { h264Args } from './encode.ts';
import { shortId, slug } from './names.ts';
import { probe } from './probe.ts';

const anonymous = ['-map_metadata', '-1', '-map_chapters', '-1'];
const EPSILON = 1e-6;

interface Task {
  source: string
  /** File time */
  ranges: Range[]
  fps: number
  output: string
  /** Scratch folder of this channel */
  scratch: string
  ffmpegDir: string | undefined
  signal: AbortSignal
  onSeconds: (seconds: number) => void
}

const total = (ranges: Range[]) => ranges.reduce((sum, range) => sum + range.out - range.in, 0);

const fileRanges = (kept: Range[], track: Track) => kept
  .map((range) => ({ in: Math.max(0, range.in - track.offset), out: Math.min(track.duration, range.out - track.offset) }))
  .filter((range) => range.out - range.in > 0.04);

const run = (task: Task, args: string[], onProgress = task.onSeconds) => runTool('ffmpeg', ['-v', 'error', ...args], {
  ffmpegDir: task.ffmpegDir, signal: task.signal, onProgress, timeoutMs: 600_000 + total(task.ranges) * 10_000,
});

/** Times of the keyframes, counted as -ss counts them. */
async function keyframes(task: Task, startTime: number) {
  const times: number[] = [];
  let pending = '';
  await runTool('ffprobe', ['-v', 'error', '-select_streams', 'v:0', '-show_entries', 'packet=pts_time,flags', '-of', 'csv=p=0', ...inputArgs(task.source)], {
    ffmpegDir: task.ffmpegDir,
    signal: task.signal,
    onStdout: (chunk) => {
      const lines = (pending + chunk.toString()).split('\n');
      pending = lines.pop() ?? '';
      for (const line of lines) {
        const [pts, flags] = line.split(',', 2);
        if (flags?.startsWith('K')) times.push(Number(pts) - startTime);
      }
    },
  });
  return times.toSorted((a, b) => a - b);
}

// A copy can only start on a keyframe, so each range starts at the one before it. Ranges that then meet are joined,
// which keeps every wanted frame once and lets through less than one keyframe interval of removed video.
export function snapToKeyframes(ranges: Range[], keys: number[]): Range[] {
  const snapped: Range[] = [];
  for (const range of ranges) {
    const start = Math.max(0, keys.findLast((key) => key <= range.in + 0.001) ?? 0);
    const last = snapped.at(-1);
    if (last != null && start <= last.out) last.out = range.out;
    else snapped.push({ in: start, out: range.out });
  }
  return snapped;
}

async function copyRanges(task: Task) {
  const info = await probe(task.source, task.ffmpegDir, task.signal);
  if (info == null) throw new ToolError('unreadable recording', '');
  const ranges = snapToKeyframes(task.ranges, await keyframes(task, info.startTime));
  const parts: string[] = [];
  const from = (done: number) => (seconds: number) => task.onSeconds(done + seconds);
  let done = 0;
  for (const [index, range] of ranges.entries()) {
    const name = `part${index}.mp4`;
    // No -avoid_negative_ts make_zero: it lengthens every part by its B-frame delay, and channels drift apart.
    // Seeking a hair past the keyframe makes sure it is found and not the one before. The length stops a hair
    // short, so that the first frame of the removed part is not taken.
    await run(task, [
      '-ss', (range.in + 0.001).toFixed(6), '-t', (range.out - range.in - 0.002).toFixed(6), ...inputArgs(task.source),
      '-map', '0:v:0', '-map', '0:a:0?', '-c', 'copy', '-output_ts_offset', '0.001', ...anonymous, '-f', 'mp4', fileArg(join(task.scratch, name)),
    ], from(done));
    parts.push(name);
    done += range.out - range.in;
  }
  const list = join(task.scratch, 'parts.txt');
  // Only names made above, so nothing needs escaping.
  await writeFile(list, parts.map((name) => `file '${name}'\n`).join(''), { flag: 'wx' });
  await run(task, [
    '-f', 'concat', '-safe', '0', ...inputArgs(list, 'concat,mov'),
    '-map', '0', '-c', 'copy', ...anonymous, '-movflags', '+faststart', '-f', 'mp4', fileArg(task.output),
  ]);
}

export interface FrameRange { start: number, end: number }

// Frame numbers for each range. The total follows the running length, so channels stay within a frame of each other
// however many cuts there are, and no range ever reaches a removed frame.
export function frameRanges(ranges: Range[], fps: number): FrameRange[] {
  let wanted = 0;
  let written = 0;
  return ranges.flatMap((range) => {
    wanted += (range.out - range.in) * fps;
    const start = Math.ceil(range.in * fps - EPSILON);
    const count = Math.min(Math.round(wanted) - written, Math.ceil(range.out * fps - EPSILON) - start);
    if (count <= 0) return [];
    written += count;
    return [{ start, end: start + count }];
  });
}

export function filterGraph(frames: FrameRange[], fps: number, audio: boolean) {
  const chains = frames.flatMap(({ start, end }, index) => [
    `[s${index}]trim=start_frame=${start}:end_frame=${end},setpts=PTS-STARTPTS[v${index}]`,
    ...(audio ? [`[0:a:0]atrim=start=${(start / fps).toFixed(6)}:end=${(end / fps).toFixed(6)},asetpts=PTS-STARTPTS[a${index}]`] : []),
  ]);
  const split = `[0:v:0]fps=fps=${fps}:start_time=0:round=up,scale=trunc(iw/2)*2:trunc(ih/2)*2,split=${frames.length}${frames.map((_, index) => `[s${index}]`).join('')}`;
  const pads = frames.map((_, index) => `[v${index}]${audio ? `[a${index}]` : ''}`).join('');
  return [split, ...chains, `${pads}concat=n=${frames.length}:v=1:a=${audio ? 1 : 0}[v]${audio ? '[a]' : ''}`].join(';\n');
}

async function hasAudio(task: Task) {
  const { stdout } = await runTool('ffprobe', ['-v', 'error', '-select_streams', 'a:0', '-show_entries', 'stream=codec_type', '-of', 'csv=p=0', ...inputArgs(task.source)], { ffmpegDir: task.ffmpegDir, signal: task.signal });
  return stdout.trim() !== '';
}

async function encodeRanges(task: Task) {
  const fps = task.fps > 0 && task.fps <= 120 ? task.fps : 30;
  const audio = await hasAudio(task);
  const graph = join(task.scratch, 'filter.txt');
  // A file, because many cuts would not fit on a Windows command line.
  await writeFile(graph, filterGraph(frameRanges(task.ranges, fps), fps, audio), { flag: 'wx' });
  await run(task, [
    ...inputArgs(task.source), '-/filter_complex', graph,
    '-map', '[v]', ...(audio ? ['-map', '[a]', '-c:a', 'aac'] : []), ...await h264Args(task.ffmpegDir),
    ...anonymous, '-movflags', '+faststart', '-f', 'mp4', fileArg(task.output),
  ]);
}

export async function exportCase(folders: CaseFolders, file: CaseFile, { mode, trackIds }: { mode: ExportMode, trackIds: string[] }, job: JobContext, ffmpegDir: string | undefined): Promise<ExportRecord> {
  const kept = keptRanges(removedRanges(file), caseDuration(file.tracks));
  const chosen = file.tracks
    .filter((track) => trackIds.includes(track.id))
    .map((track) => ({ track, ranges: fileRanges(kept, track) }))
    .filter(({ ranges }) => ranges.length > 0);
  if (chosen.length === 0) throw new UserError('Nothing is left to export. Restore a part from the trash, or choose another channel.');

  const id = randomUUID();
  const createdAt = new Date().toISOString();
  const scratch = join(folders.exports, `.tmp-${id}`);
  const seconds = chosen.reduce((sum, { ranges }) => sum + total(ranges), 0);
  const written: { temp: string, name: string }[] = [];
  const published: string[] = [];
  let done = 0;
  const report = (track: Track, length: number) => {
    const before = done;
    return (position: number) => job.progress(Math.min(0.99, (before + Math.min(position, length)) / seconds), `Exporting ${track.channelName}`);
  };
  try {
    await mkdir(scratch, { recursive: true });
    for (const [index, { track, ranges }] of chosen.entries()) {
      const name = `${createdAt.slice(0, 10)}-${slug(track.channelName)}-${mode}-${shortId(randomUUID())}.mp4`;
      const folder = join(scratch, String(index));
      await mkdir(folder);
      const task: Task = {
        // A fast copy of an AVI or WMV starts from its MP4 copy; an exact one always reads the original.
        source: join(folders.recordings, mode === 'fast' ? track.playbackFile ?? track.file : track.file),
        ranges,
        fps: track.fps,
        output: join(folder, name),
        scratch: folder,
        ffmpegDir,
        signal: job.signal,
        onSeconds: report(track, total(ranges)),
      };
      await (mode === 'fast' ? copyRanges(task) : encodeRanges(task));
      done += total(ranges);
      written.push({ temp: task.output, name });
    }
    job.signal.throwIfAborted();
    for (const { temp, name } of written) {
      const path = join(folders.exports, name);
      await rename(temp, path);
      published.push(path);
    }
  } catch (error) {
    await Promise.all(published.map((path) => rm(path, { force: true })));
    job.signal.throwIfAborted();
    if (error instanceof ToolError) throw new UserError('The export didn\'t finish. Check free space, then try again. Your recordings are unchanged.');
    throw error;
  } finally {
    await rm(scratch, { recursive: true, force: true });
  }
  job.progress(1, 'Exported');
  return { id, mode, createdAt, files: written.map(({ name }) => name) };
}
