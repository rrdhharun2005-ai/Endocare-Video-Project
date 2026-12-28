// Everything done to a video in the browser: reading what it is, taking pictures, tidying a recording, exporting.
import type { InputAudioTrack, InputVideoTrack, OutputFormat } from 'mediabunny';
import { ALL_FORMATS, AudioSampleSink, AudioSampleSource, BlobSource, CanvasSink, Conversion, getFirstEncodableAudioCodec, getFirstEncodableVideoCodec, Input, Mp4OutputFormat, Output, QUALITY_HIGH, StreamTarget, UrlSource, VideoSampleSink, VideoSampleSource, WebMOutputFormat } from 'mediabunny';

import type { Sample } from '../common/endocare/idle.ts';
import { FPS, HEIGHT, sampler, WIDTH } from '../common/endocare/idle.ts';
import type { Range } from '../common/endocare/timeline.ts';
import { newScratchFile } from './files.ts';

export async function loadVideo(url: string, t = 0) {
  const video = document.createElement('video');
  // Without this a picture taken from a stored recording can't be read back
  if (url.startsWith('https:')) video.crossOrigin = 'anonymous';
  Object.assign(video, { muted: true, preload: 'auto', src: url });
  await new Promise((resolve, reject) => {
    video.addEventListener('loadeddata', resolve, { once: true });
    video.addEventListener('error', () => reject(new Error('This browser can’t play that recording.')), { once: true });
  });
  if (t > 0) {
    video.currentTime = Math.min(t, Math.max(0, video.duration - 0.05));
    await new Promise((resolve) => { video.addEventListener('seeked', resolve, { once: true }); });
  }
  return video;
}

export function closeVideo(video: HTMLVideoElement) {
  video.removeAttribute('src');
  video.load();
}

export function jpeg(video: HTMLVideoElement, width: number, quality = 0.92) {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = Math.round(width * (video.videoHeight / video.videoWidth));
  canvas.getContext('2d')?.drawImage(video, 0, 0, canvas.width, canvas.height);
  return new Promise<Blob>((resolve, reject) => {
    canvas.toBlob((blob) => { if (blob == null) reject(new Error('No picture could be taken.')); else resolve(blob); }, 'image/jpeg', quality);
  });
}

/** Pictures of a video at these seconds. A width of null keeps the full size. */
export async function pictures(url: string, wanted: { t: number, width: number | null }[]) {
  const video = await loadVideo(url);
  try {
    const taken: Blob[] = [];
    for (const { t, width } of wanted) {
      const target = Math.min(Math.max(0, t), Math.max(0, video.duration - 0.05));
      if (Math.abs(video.currentTime - target) > 0.001) {
        video.currentTime = target;
        // eslint-disable-next-line no-await-in-loop
        await new Promise((resolve) => { video.addEventListener('seeked', resolve, { once: true }); });
      }
      // eslint-disable-next-line no-await-in-loop
      taken.push(await jpeg(video, width ?? video.videoWidth));
    }
    return taken;
  } finally {
    closeVideo(video);
  }
}

export interface About { duration: number, width: number, height: number, fps: number, codec: string, extension: string, startedAt: string | null }

const extensions: Record<string, string> = { 'video/quicktime': 'mov', 'video/webm': 'webm', 'video/x-matroska': 'mkv', 'video/mp2t': 'ts' };

/** null if it isn't a video that can be read. */
export async function describe(body: Blob): Promise<About | null> {
  using input = new Input({ source: new BlobSource(body), formats: ALL_FORMATS });
  try {
    const track = await input.getPrimaryVideoTrack();
    if (track == null) return null;
    const [end, width, height, codec, { averagePacketRate }, tags, format] = await Promise.all([input.computeDuration(), track.getDisplayWidth(), track.getDisplayHeight(), track.getCodec(), track.computePacketStats(200), input.getMetadataTags(), input.getFormat()]);
    const date = tags.date?.getTime() ?? NaN;
    return {
      duration: end,
      width: Math.round(width),
      height: Math.round(height),
      fps: Math.min(1000, Math.round(averagePacketRate * 1000) / 1000),
      codec: codec === 'avc' ? 'h264' : codec ?? '',
      extension: extensions[format.mimeType] ?? 'mp4',
      startedAt: Number.isFinite(date) && date > 0 ? new Date(date).toISOString() : null,
    };
  } catch {
    return null;
  }
}

async function writeOutput(format: OutputFormat, work: (output: Output) => Promise<void>) {
  const { handle, remove } = await newScratchFile();
  const writable = await handle.createWritable();
  const output = new Output({ format, target: new StreamTarget(writable, { chunked: true }) });
  try {
    await work(output);
    return { file: await handle.getFile(), remove };
  } catch (error) {
    if (output.state !== 'finalized') await output.cancel().catch(() => undefined);
    await writable.abort().catch(() => undefined);
    await remove();
    throw error;
  }
}

/** A browser writes recordings without an index, so they can't be searched. This adds one and leaves the pictures alone. */
export async function tidy(body: Blob) {
  using input = new Input({ source: new BlobSource(body), formats: ALL_FORMATS });
  const track = await input.getPrimaryVideoTrack();
  const format = track != null && await track.getCodec() === 'vp8' ? new WebMOutputFormat() : new Mp4OutputFormat({ fastStart: false });
  // Awaited here, because the input closes when this function ends
  return await writeOutput(format, async (output) => {
    const conversion = await Conversion.init({ input, output, showWarnings: false });
    if (!conversion.isValid) throw new Error('unreadable recording');
    await conversion.execute();
  });
}

const grey = () => {
  const context = new OffscreenCanvas(WIDTH, HEIGHT).getContext('2d', { willReadFrequently: true })!;
  context.imageSmoothingQuality = 'high';
  return (picture: CanvasImageSource) => {
    context.drawImage(picture, 0, 0, WIDTH, HEIGHT);
    const { data } = context.getImageData(0, 0, WIDTH, HEIGHT);
    return Uint8Array.from({ length: WIDTH * HEIGHT }, (_, i) => Math.round(0.299 * data[i * 4]! + 0.587 * data[i * 4 + 1]! + 0.114 * data[i * 4 + 2]!));
  };
};

const moving: Sample = { still: false, blank: false };

/** Looks back from the end only as far as it is quiet, because the recording has to be downloaded to look. null if it can't be read. */
export async function lookBack(url: string, duration: number, signal: AbortSignal): Promise<Sample[] | null> {
  using input = new Input({ source: new UrlSource(url), formats: ALL_FORMATS });
  try {
    const track = await input.getPrimaryVideoTrack();
    if (track == null || !await track.canDecode()) return null;
    const sink = new CanvasSink(track, { width: 256, height: 144, fit: 'fill', poolSize: 1 });
    const first = await track.getFirstTimestamp();
    const total = Math.floor(duration * FPS);
    for (let length = Math.min(total, 60 * FPS); ; length = Math.min(total, length * 4)) {
      const from = total - length;
      const { samples, push } = sampler();
      const shrink = grey();
      const times = Array.from({ length }, (_, i) => first + (from + i) / FPS);
      // eslint-disable-next-line no-await-in-loop
      for await (const picture of sink.canvasesAtTimestamps(times)) {
        signal.throwIfAborted();
        if (picture == null) return null;
        push(shrink(picture.canvas));
      }
      // Quiet all the way back means it began earlier. The first sample has nothing before it to compare with.
      const quiet = samples.slice(1).every(({ still }) => still) || samples.every(({ blank }) => blank);
      if (from === 0 || !quiet) return [...Array.from({ length: from }, () => moving), ...samples];
    }
  } catch {
    signal.throwIfAborted();
    return null;
  }
}

/** A frame that started before a kept part is left out, unless it was still showing well into it. */
const lingers = 0.2;

async function copyPictures(track: InputVideoTrack, source: VideoSampleSource, ranges: Range[], signal: AbortSignal, onSeconds: (seconds: number) => void) {
  const sink = new VideoSampleSink(track);
  const first = await track.getFirstTimestamp();
  let done = 0;
  for (const range of ranges) {
    let fresh = true;
    // eslint-disable-next-line no-await-in-loop
    for await (const sample of sink.samples(first + range.in, first + range.out)) {
      using picture = sample;
      signal.throwIfAborted();
      const from = picture.timestamp - first;
      if (from < range.in - 1e-6 && from + picture.duration - range.in < lingers) continue;
      const start = fresh ? range.in : from;
      fresh = false;
      picture.setTimestamp(done + start - range.in);
      picture.setDuration(Math.max(0.001, Math.min(from + picture.duration, range.out) - start));
      await source.add(picture);
      onSeconds(done + start - range.in);
    }
    done += range.out - range.in;
  }
  source.close();
}

async function copySound(track: InputAudioTrack, source: AudioSampleSource, first: number, ranges: Range[], signal: AbortSignal) {
  const sink = new AudioSampleSink(track);
  let done = 0;
  for (const range of ranges) {
    // eslint-disable-next-line no-await-in-loop
    for await (const sample of sink.samples(first + range.in, first + range.out)) {
      using sound = sample;
      signal.throwIfAborted();
      const from = sound.timestamp - first;
      // Nothing from a removed part, not even the last few hundredths of a second
      if (from < range.in || from + sound.duration > range.out) continue;
      sound.setTimestamp(done + from - range.in);
      await source.add(sound);
    }
    done += range.out - range.in;
  }
  source.close();
}

/** Writes the kept parts to a new MP4, encoded again so that nothing removed is left inside. */
export async function exportParts(url: string, ranges: Range[], signal: AbortSignal, onSeconds: (seconds: number) => void) {
  using input = new Input({ source: new UrlSource(url), formats: ALL_FORMATS });
  const track = await input.getPrimaryVideoTrack();
  if (track == null || !await track.canDecode()) throw new Error('This browser can’t export that recording. Try the latest Chrome or Edge.');
  const width = Math.floor(await track.getDisplayWidth() / 2) * 2;
  const height = Math.floor(await track.getDisplayHeight() / 2) * 2;
  const codec = await getFirstEncodableVideoCodec(['avc', 'vp9', 'av1'], { width, height });
  if (codec == null) throw new Error('This browser can’t write video files. Try the latest Chrome or Edge.');
  const sound = await input.getPrimaryAudioTrack();
  const soundCodec = sound != null && await sound.canDecode() ? await getFirstEncodableAudioCodec(['aac', 'opus'], { numberOfChannels: await sound.getNumberOfChannels(), sampleRate: await sound.getSampleRate() }) : null;
  const first = await track.getFirstTimestamp();
  // Awaited here, because the input closes when this function ends
  return await writeOutput(new Mp4OutputFormat({ fastStart: false }), async (output) => {
    const picture = new VideoSampleSource({ codec, bitrate: QUALITY_HIGH, transform: { width, height, fit: 'fill' } });
    output.addVideoTrack(picture);
    const heard = sound != null && soundCodec != null ? new AudioSampleSource({ codec: soundCodec, bitrate: QUALITY_HIGH }) : null;
    if (heard != null) output.addAudioTrack(heard);
    await output.start();
    await Promise.all([copyPictures(track, picture, ranges, signal, onSeconds), ...(heard != null ? [copySound(sound!, heard, first, ranges, signal)] : [])]);
    await output.finalize();
  });
}
