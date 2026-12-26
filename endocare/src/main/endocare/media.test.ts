import { execFileSync } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { chmod, copyFile, mkdir, mkdtemp, open, readdir, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { caseSchema } from '../../common/endocare/schemas.ts';
import type { CaseFile, Cut, Track } from '../../common/endocare/types.ts';
import { createMedia } from './media.ts';
import { filterGraph, frameRanges, snapToKeyframes } from './media/export.ts';
import { judge } from './media/idle.ts';
import type { CaseFolders, JobContext, Media } from './services.ts';

const ffmpegDir = process.env['ENDOCARE_FFMPEG_DIR'] ?? join(process.env['LOCALAPPDATA'] ?? '', 'Microsoft/WinGet/Packages/Gyan.FFmpeg_Microsoft.Winget.Source_8wekyb3d8bbwe/ffmpeg-9.0.2-full_build/bin');
const sample = join(import.meta.dirname, '../../../../samples/01-endoscopy.mp4');

const ffmpeg = (...args: string[]) => execFileSync(join(ffmpegDir, 'ffmpeg'), ['-v', 'error', ...args], { maxBuffer: 64 * 1024 * 1024 });
const ffprobe = (path: string, entries: string) => execFileSync(join(ffmpegDir, 'ffprobe'), ['-v', 'error', '-show_entries', entries, '-of', 'json', `file:${path}`]).toString();
const durationOf = (path: string) => Number(JSON.parse(ffprobe(path, 'format=duration')).format.duration);
const fileHash = (path: string) => createHash('sha256').update(readFileSync(path)).digest('hex');

// Each second is one flat grey, so a decoded frame says which second it came from.
const secondsOfFrames = (path: string) => {
  const raw = ffmpeg('-i', `file:${path}`, '-map', '0:v:0', '-vf', 'scale=1:1:flags=area:out_range=tv,format=yuv420p,extractplanes=y', '-fps_mode', 'passthrough', '-f', 'rawvideo', '-');
  return [...raw].map((value) => Math.round((value - 20) / 18));
};

let root: string;
let media: Media;
let folders: CaseFolders;
const made: Record<string, string> = {};

const job = (signal = new AbortController().signal, progress: JobContext['progress'] = () => undefined): JobContext => ({ signal, progress });

function clip(name: string, args: string[]) {
  const path = join(root, name);
  ffmpeg(...args, `file:${path}`);
  made[name] = path;
  return path;
}

const steps = (seconds: number, fps: number) => ['-f', 'lavfi', '-i', `color=black:s=128x72:r=${fps}:d=${seconds},format=yuv420p,geq=lum='20+floor(T)*18':cb=128:cr=128`];
const x264 = ['-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p'];

beforeAll(async () => {
  root = await mkdtemp(join(tmpdir(), 'endocare-media-'));
  folders = { root, recordings: join(root, 'recordings'), stills: join(root, 'stills'), exports: join(root, 'exports') };
  await Promise.all([folders.recordings, folders.stills, folders.exports].map((folder) => mkdir(folder)));
  media = createMedia({ cacheDir: join(root, 'cache'), ffmpegDir });
  clip('steps.mp4', [...steps(12, 10), ...x264, '-g', '20', '-keyint_min', '20', '-sc_threshold', '0', '-metadata', 'title=Jane Doe']);
}, 60_000);

afterAll(async () => {
  for (const folder of [folders.recordings, root]) {
    const names = await readdir(folder).catch(() => []);
    for (const name of names) await chmod(join(folder, name), 0o666).catch(() => undefined);
  }
  await rm(root, { recursive: true, force: true });
});

async function importOne(path: string, channelName = 'Endoscopy'): Promise<Track> {
  const { files } = await media.offer([path]);
  const [track] = await media.importFiles(folders.recordings, [{ token: files[0]!.token, channelId: randomUUID(), channelName }], job());
  return track!;
}

const cut = (from: number, to: number): Cut => ({ id: randomUUID(), in: from, out: to, by: 'user', acceptedBy: 'tester', createdAt: new Date().toISOString(), restoredAt: null });

const caseOf = (tracks: Track[], cuts: Cut[]): CaseFile => ({
  version: 1,
  id: randomUUID(),
  patient: { hospitalNumber: 'T1', name: 'Test', age: null, sex: null },
  department: { id: randomUUID(), name: 'Theatre' },
  procedure: '',
  doctor: '',
  createdAt: new Date().toISOString(),
  tracks,
  cuts,
  stills: [],
  exports: [],
  idle: { status: 'unchecked', in: null, out: null, reason: null },
});

describe('offer', () => {
  it('rejects what is not a plain local video', async () => {
    const at = (name: string) => join(root, name);
    await writeFile(at('text.mp4'), 'just some words\n'.repeat(100));
    await writeFile(at('empty.mp4'), '');
    await writeFile(at('local.mp4'), `#EXTM3U\n#EXT-X-TARGETDURATION:12\n#EXTINF:12,\n${made['steps.mp4']}\n#EXT-X-ENDLIST\n`);
    await writeFile(at('remote.mp4'), '#EXTM3U\n#EXT-X-TARGETDURATION:12\n#EXTINF:12,\nhttp://127.0.0.1:9/a.ts\n#EXT-X-ENDLIST\n');
    await writeFile(at('list.mp4'), `ffconcat version 1.0\nfile '${made['steps.mp4']}'\n`);
    const bad = [at('text.mp4'), at('empty.mp4'), at('local.mp4'), at('remote.mp4'), at('list.mp4'), String.raw`\\server\share\a.mp4`, String.raw`\\.\PhysicalDrive0`, '//server/share/a.mp4', 'steps.mp4', root];
    // Making a symlink needs a privilege Windows may not grant.
    const link = at('link.mp4');
    if (await symlink(made['steps.mp4']!, link).then(() => true).catch(() => false)) bad.push(link);
    const { files, rejected } = await media.offer(bad);
    expect(files).toStrictEqual([]);
    expect(rejected).toHaveLength(bad.length);
    expect(rejected[0]).toStrictEqual({ name: 'text.mp4', reason: expect.stringMatching(/video/u) });
  }, 30_000);

  it('accepts names that look like options or patterns', async () => {
    for (const name of ['-i.mp4', 'a\'b%d.mp4']) {
      const path = join(root, name);
      await copyFile(made['steps.mp4']!, path);
      const track = await importOne(path);
      await media.still(join(folders.recordings, track.file), 3.5, join(folders.stills, `${track.id}.jpg`));
      expect(secondsOfFrames(join(folders.stills, `${track.id}.jpg`))).toStrictEqual([3]);
    }
  }, 30_000);
});

describe('import', () => {
  it('copies, hashes, protects and verifies', async () => {
    const track = await importOne(made['steps.mp4']!, 'Scope / Überblick');
    const path = join(folders.recordings, track.file);
    expect(track).toMatchObject({ playbackFile: null, offset: 0, codec: 'h264', width: 128, fps: 10, source: 'imported' });
    expect(track.file).toMatch(/^\d\d-scope-uberblick-[0-9a-f]{8}\.mp4$/u);
    expect(track.sha256).toBe(fileHash(made['steps.mp4']!));
    await expect(open(path, 'r+')).rejects.toThrow('EPERM');
    expect(() => caseSchema.parse(caseOf([track], []))).not.toThrow();
    const results = await media.verify(folders, [track, { ...track, sha256: '0'.repeat(64) }, { ...track, file: 'gone.mp4' }], job());
    expect(results.map((result) => result.ok)).toStrictEqual([true, false, false]);
  }, 30_000);

  it('uses each token once and notices a changed file', async () => {
    const path = join(root, 'once.mp4');
    await copyFile(made['steps.mp4']!, path);
    const { files } = await media.offer([path]);
    const request = [{ token: files[0]!.token, channelId: randomUUID(), channelName: 'A' }];
    await writeFile(path, Buffer.concat([readFileSync(path), Buffer.from('x')]));
    await expect(media.importFiles(folders.recordings, request, job())).rejects.toThrow(/changed/u);
    await expect(media.importFiles(folders.recordings, request, job())).rejects.toThrow(/Choose the files again/u);
  }, 30_000);

  it('leaves nothing behind when stopped', async () => {
    const before = await readdir(folders.recordings);
    const { files } = await media.offer([made['steps.mp4']!, made['steps.mp4']!]);
    const controller = new AbortController();
    const requests = files.map(({ token }) => ({ token, channelId: randomUUID(), channelName: 'A' }));
    let calls = 0;
    const stopping = job(controller.signal, () => {
      calls += 1;
      if (calls === 3) controller.abort();
    });
    await expect(media.importFiles(folders.recordings, requests, stopping)).rejects.toThrow(/abort/iu);
    await expect(readdir(folders.recordings)).resolves.toStrictEqual(before);
  }, 30_000);

  it('makes a playable copy only where needed, and places channels by recorder time', async () => {
    const at = (time: string) => ['-metadata', `creation_time=${time}`];
    const avi = clip('old.avi', [...steps(3, 10), '-c:v', 'mpeg4']);
    const mkv = clip('wrapped.mkv', ['-i', made['steps.mp4']!, '-c', 'copy']);
    const early = clip('early.mp4', [...steps(3, 10), ...x264, ...at('2026-01-01T10:00:00Z')]);
    const late = clip('late.mp4', [...steps(3, 10), ...x264, ...at('2026-01-01T10:00:05Z')]);
    const encoded = await importOne(avi);
    const remuxed = await importOne(mkv);
    expect(encoded.playbackFile).toMatch(/-play\.mp4$/u);
    expect(JSON.parse(ffprobe(join(folders.recordings, encoded.playbackFile!), 'stream=codec_name,pix_fmt')).streams[0]).toStrictEqual({ codec_name: 'h264', pix_fmt: 'yuv420p' });
    expect(secondsOfFrames(join(folders.recordings, remuxed.playbackFile!))).toStrictEqual(secondsOfFrames(made['steps.mp4']!));

    const { files } = await media.offer([late, early]);
    const tracks = await media.importFiles(folders.recordings, files.map(({ token }) => ({ token, channelId: randomUUID(), channelName: 'A' })), job());
    expect(tracks.map((track) => track.offset)).toStrictEqual([5, 0]);
    const described = await media.describe(folders.recordings, tracks[0]!.file, { id: randomUUID(), name: 'B' }, -2, 'recorded');
    expect(described).toMatchObject({ offset: 0, source: 'recorded', sha256: tracks[0]!.sha256 });
  }, 60_000);
});

describe('pictures', () => {
  it('takes the last frame at the very end and fails clearly past nothing', async () => {
    const output = join(folders.stills, 'end.jpg');
    await media.still(made['steps.mp4']!, 12, output);
    expect(secondsOfFrames(output)).toStrictEqual([11]);
    const broken = join(root, 'broken.mp4');
    await writeFile(broken, 'no');
    await expect(media.still(broken, 1, join(folders.stills, 'no.jpg'))).rejects.toThrow(/can't be read/u);
    expect((await readdir(folders.stills)).filter((name) => name.startsWith('no') || name.endsWith('.part'))).toStrictEqual([]);
  }, 30_000);

  it('makes one poster', async () => {
    const key = randomUUID();
    const [a, b] = await Promise.all([media.poster(made['steps.mp4']!, key), media.poster(made['steps.mp4']!, key)]);
    expect(a).toBe(b);
    expect(JSON.parse(ffprobe(a, 'stream=width')).streams[0].width).toBe(480);
    await expect(readdir(join(root, 'cache'))).resolves.toStrictEqual([`${key}.jpg`]);
    await expect(media.poster(made['steps.mp4']!, '../x')).rejects.toThrow(/uuid/iu);
  }, 30_000);
});

describe('export', () => {
  it('plans whole frames that never reach a removed one', () => {
    const ranges = [{ in: 0, out: 1.05 }, { in: 2.02, out: 3.07 }, { in: 4.01, out: 5.06 }];
    const planned = frameRanges(ranges, 10);
    expect(planned.reduce((sum, { start, end }) => sum + end - start, 0)).toBe(31);
    for (const [index, { start, end }] of planned.entries()) {
      expect(start / 10).toBeGreaterThanOrEqual(ranges[index]!.in);
      expect((end - 1) / 10).toBeLessThan(ranges[index]!.out);
    }
    expect(filterGraph(planned, 10, true)).toContain('concat=n=3:v=1:a=1[v][a]');
  });

  it('starts fast ranges on a keyframe and joins those that then meet', () => {
    expect(snapToKeyframes([{ in: 0, out: 3 }, { in: 5, out: 8 }, { in: 8.5, out: 10 }], [0, 2, 4, 8])).toStrictEqual([{ in: 0, out: 3 }, { in: 4, out: 10 }]);
  });

  it('leaves out every frame of a cut, to the same length on each channel', async () => {
    const first = await importOne(made['steps.mp4']!, 'One');
    const fast = clip('faster.mp4', [...steps(12, 25), '-f', 'lavfi', '-i', 'sine=d=12', ...x264, '-c:a', 'aac']);
    const second = await importOne(fast, 'Two');
    const file = caseOf([first, second], [cut(2, 5), cut(7, 8)]);
    const record = await media.exportCase(folders, file, { mode: 'exact', trackIds: [first.id, second.id] }, job());
    const paths = record.files.map((name) => join(folders.exports, name));
    const kept = [0, 1, 5, 6, 8, 9, 10, 11];
    for (const [index, path] of paths.entries()) {
      const fps = [10, 25][index]!;
      expect(secondsOfFrames(path)).toStrictEqual(kept.flatMap((second_) => Array.from({ length: fps }, () => second_)));
      expect(ffprobe(path, 'format_tags')).not.toContain('Jane');
    }
    expect(Math.abs(durationOf(paths[0]!) - durationOf(paths[1]!))).toBeLessThanOrEqual(0.1);
    expect(record.files[0]).toMatch(/^\d{4}-\d\d-\d\d-one-exact-[0-9a-f]{8}\.mp4$/u);
  }, 60_000);

  it('copies fast without losing kept video or leaking more than a keyframe interval', async () => {
    const track = await importOne(made['steps.mp4']!);
    // Keyframes every 2 s: 0, 2, 4...
    const record = await media.exportCase(folders, caseOf([track], [cut(3, 7)]), { mode: 'fast', trackIds: [track.id] }, job());
    const path = join(folders.exports, record.files[0]!);
    const seconds = secondsOfFrames(path);
    const count = (second_: number) => seconds.filter((value) => value === second_).length;
    for (const kept of [0, 1, 2, 7, 8, 9, 10, 11]) expect(count(kept)).toBe(10);
    expect([3, 4, 5].map((second_) => count(second_))).toStrictEqual([0, 0, 0]);
    expect(count(6)).toBe(10);
    expect(Number(JSON.parse(ffprobe(path, 'format=start_time')).format.start_time)).toBeLessThanOrEqual(0.21);
    expect(ffprobe(path, 'format_tags')).not.toContain('Jane');
    expect(durationOf(path)).toBeCloseTo(9, 0);
  }, 60_000);

  it('keeps every wanted frame of a camera-like recording when copying', async () => {
    const source = clip('camera.mp4', [...steps(12, 25), '-f', 'lavfi', '-i', 'sine=d=12', '-c:v', 'libx264', '-preset', 'veryfast', '-pix_fmt', 'yuv420p', '-g', '25', '-sc_threshold', '0', '-c:a', 'aac']);
    const track = await importOne(source);
    const record = await media.exportCase(folders, caseOf([track], [cut(2.5, 6), cut(8, 10)]), { mode: 'fast', trackIds: [track.id] }, job());
    const path = join(folders.exports, record.files[0]!);
    const seconds = secondsOfFrames(path);
    const count = (second_: number) => seconds.filter((value) => value === second_).length;
    expect([0, 1, 6, 7, 10, 11].map((second_) => count(second_))).toStrictEqual([25, 25, 25, 25, 25, 25]);
    expect(count(2)).toBeGreaterThanOrEqual(13);
    expect([3, 4, 5, 8, 9].map((second_) => count(second_) <= 3)).toStrictEqual([true, true, true, true, true]);
    expect(Number(JSON.parse(ffprobe(path, 'format=start_time')).format.start_time)).toBeLessThanOrEqual(0.1);
    // With B-frames each join may carry a couple of extra frames, and no more.
    expect(durationOf(path)).toBeGreaterThanOrEqual(6.45);
    expect(durationOf(path)).toBeLessThan(6.75);
  }, 60_000);

  it('removes its temporary files when stopped', async () => {
    const track = await importOne(made['steps.mp4']!);
    const before = await readdir(folders.exports);
    for (const mode of ['fast', 'exact'] as const) {
      const controller = new AbortController();
      const stopping = job(controller.signal, () => controller.abort());
      await expect(media.exportCase(folders, caseOf([track], [cut(1, 2)]), { mode, trackIds: [track.id] }, stopping)).rejects.toThrow(/abort/iu);
    }
    await expect(readdir(folders.exports)).resolves.toStrictEqual(before);
  }, 30_000);
});

describe('idle', () => {
  const options = { minSeconds: 20, marginSeconds: 5 };
  const samples = (moving: number, still: number, blank = false) => [
    ...Array.from({ length: moving * 2 }, () => ({ still: false, blank: false })),
    ...Array.from({ length: still * 2 }, () => ({ still: true, blank })),
  ];
  const channel = (channelName: string, moving: number, still: number, blank = false) => ({ track: { channelName, offset: 0, duration: moving + still }, samples: samples(moving, still, blank) });

  it('needs every channel to be still or over, unless the first one goes blank', () => {
    expect(judge([channel('Scope', 60, 30), channel('Room', 90, 0)], 90, options).status).toBe('none');
    expect(judge([channel('Scope', 60, 30), channel('Short', 40, 0)], 90, options)).toMatchObject({ status: 'suggested', out: 90, in: 64.5 });
    expect(judge([channel('Scope', 60, 30, true), channel('Room', 90, 0)], 90, options)).toMatchObject({ status: 'suggested', in: 65, reason: 'Scope went blank 30 s before the end' });
  });

  it('suggests about 70 s for the endoscopy sample and nothing for a moving clip', async ({ skip }) => {
    const moving = clip('moving.mp4', ['-f', 'lavfi', '-i', 'testsrc2=s=128x72:r=10:d=40', ...x264]);
    const track = { id: randomUUID(), channelName: 'Endoscopy', offset: 0, duration: 40, file: 'moving.mp4' } as Track;
    expect((await media.findIdleEnd({ ...folders, recordings: root }, [track], options, job())).status).toBe('none');
    expect(moving).toBeTruthy();
    if (!existsSync(sample)) skip();
    const idle = await media.findIdleEnd({ ...folders, recordings: join(sample, '..') }, [{ ...track, file: '01-endoscopy.mp4', duration: 90 }], options, job());
    expect(idle).toMatchObject({ status: 'suggested', out: 90 });
    expect(idle.in).toBeGreaterThanOrEqual(69);
    expect(idle.in).toBeLessThanOrEqual(71);
  }, 60_000);
});
