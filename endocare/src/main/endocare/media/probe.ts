// What FFprobe says about a file, and hashing of file contents.
import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { z } from 'zod';

import { inputArgs, runTool } from '../run.ts';

// FFprobe writes "N/A" for what it doesn't know.
const number = z.preprocess((value) => (Number.isFinite(Number(value)) ? Number(value) : undefined), z.number().optional());
const tags = z.object({ creation_time: z.string().optional() }).optional();
const probeSchema = z.object({
  streams: z.array(z.object({
    codec_type: z.string().optional(),
    codec_name: z.string().optional(),
    width: number,
    height: number,
    pix_fmt: z.string().optional(),
    avg_frame_rate: z.string().optional(),
    r_frame_rate: z.string().optional(),
    duration: number,
    disposition: z.object({ attached_pic: z.number().optional() }).optional(),
    tags,
  })).optional(),
  format: z.object({ format_name: z.string(), duration: number, start_time: number, tags }),
});

export interface Probe {
  /** FFmpeg's demuxer names, such as "mov,mp4,m4a,3gp,3g2,mj2" */
  format: string
  codec: string
  pixelFormat: string
  width: number
  height: number
  fps: number
  duration: number
  /** Timestamp of the first packet. FFmpeg's -ss counts from here. */
  startTime: number
  /** When the recorder says it started, as an ISO time */
  createdAt: string | null
}

function rate(text: string | undefined) {
  const [top, bottom = 1] = (text ?? '').split('/').map(Number);
  const value = (top ?? 0) / bottom;
  return Number.isFinite(value) && value > 0 && value <= 1000 ? value : 0;
}

function isoTime(text: string | undefined) {
  const time = Date.parse(text ?? '');
  // Cameras with no clock set write 1904 or 1970.
  return Number.isFinite(time) && time > Date.UTC(2000, 0) ? new Date(time).toISOString() : null;
}

/** null when the file has no video FFmpeg can read with a known length. */
export async function probe(path: string, ffmpegDir?: string, signal?: AbortSignal): Promise<Probe | null> {
  const { stdout } = await runTool('ffprobe', [
    '-v', 'error', '-of', 'json',
    '-show_entries', 'format=format_name,duration,start_time:format_tags=creation_time:stream=codec_type,codec_name,width,height,pix_fmt,avg_frame_rate,r_frame_rate,duration:stream_disposition=attached_pic:stream_tags=creation_time',
    ...inputArgs(path),
  ], { ffmpegDir, signal, timeoutMs: 60_000 });
  const { format, streams = [] } = probeSchema.parse(JSON.parse(stdout));
  const video = streams.find((stream) => stream.codec_type === 'video' && stream.disposition?.attached_pic !== 1);
  const duration = video?.duration ?? format.duration;
  if (video?.width == null || video.height == null || video.width <= 0 || video.height <= 0 || duration == null || !Number.isFinite(duration) || duration <= 0) return null;
  return {
    format: format.format_name,
    codec: (video.codec_name ?? 'unknown').slice(0, 40),
    pixelFormat: video.pix_fmt ?? '',
    width: video.width,
    height: video.height,
    fps: rate(video.avg_frame_rate) || rate(video.r_frame_rate),
    duration,
    startTime: format.start_time ?? 0,
    createdAt: isoTime(format.tags?.creation_time ?? video.tags?.creation_time),
  };
}

export async function sha256(path: string, signal?: AbortSignal, onBytes?: (bytes: number) => void): Promise<string> {
  const hash = createHash('sha256');
  const stream = createReadStream(path, { highWaterMark: 4 * 1024 * 1024, ...(signal != null && { signal }) });
  for await (const chunk of stream) {
    hash.update(chunk as Buffer);
    onBytes?.((chunk as Buffer).length);
  }
  return hash.digest('hex');
}
