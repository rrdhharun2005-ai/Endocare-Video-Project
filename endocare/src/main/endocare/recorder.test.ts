/* oxlint-disable import-js/no-extraneous-dependencies, vitest/no-standalone-expect -- vitest is a dev dependency; the orphan check runs after every test */
import { spawnSync } from 'node:child_process';
import { existsSync, readdirSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import type { Department, EndoCareEvents, RecordingStatus, Track } from '../../common/endocare/types.ts';
import { createJpegSplitter, createRecorder, parseDevices } from './recorder.ts';
import { UserError } from './services.ts';

const ffmpegDir = process.env['ENDOCARE_FFMPEG_DIR'];

const jpeg = (body: number[]) => Buffer.from([0xFF, 0xD8, ...body, 0xFF, 0xD9]);

/** Deterministic noise, so a failure can be repeated */
function randomFrom(seed: number) {
  let state = seed;
  return (below: number) => {
    state = (state * 48_271) % 2_147_483_647;
    return state % below;
  };
}

describe('createJpegSplitter', () => {
  it('finds every picture whatever the chunk boundaries, skipping junk', () => {
    const random = randomFrom(7);
    // Bytes below 0xFF can't form a marker.
    const noise = () => Array.from({ length: random(40) }, () => random(255));
    const pictures = Array.from({ length: 50 }, () => jpeg([...noise(), 0xFF, 0x00, ...noise()]));
    const stream = Buffer.concat(pictures.flatMap((picture) => [Buffer.from(noise()), picture]));
    for (let round = 0; round < 20; round += 1) {
      const split = createJpegSplitter();
      const found: Buffer[] = [];
      for (let at = 0; at < stream.length;) {
        const size = 1 + random(round === 0 ? 1 : 200);
        found.push(...split(stream.subarray(at, at + size)));
        at += size;
      }
      expect(found).toStrictEqual(pictures);
    }
  });

  it('drops a picture over the cap and carries on', () => {
    const split = createJpegSplitter(64);
    const small = jpeg([1, 2, 3]);
    expect(split(Buffer.from([0xFF, 0xD8, ...Array.from({ length: 200 }, () => 1)]))).toStrictEqual([]);
    expect(split(Buffer.concat([Buffer.from([9, 0xFF, 0xD9]), small]))).toStrictEqual([small]);
    expect(split(jpeg(Array.from({ length: 200 }, () => 1)))).toStrictEqual([]);
  });
});

describe('parseDevices', () => {
  it('keeps video devices by their path and leaves microphones out', () => {
    const listing = [
      '[in#0 @ 01] "Capture Card" (video)',
      '[in#0 @ 01]   Alternative name "@device_pnp_one"',
      '[in#0 @ 01] "Capture Card" (video)',
      '[in#0 @ 01]   Alternative name "@device_pnp_two"',
      '[in#0 @ 01] "Virtual Camera" (none)',
      '[in#0 @ 01]   Alternative name "@device_sw_three"',
      '[in#0 @ 01] "Microphone" (audio)',
      '[in#0 @ 01]   Alternative name "@device_cm_four"',
      'Error opening input file dummy.',
    ].join('\r\n');
    expect(parseDevices(listing).map(({ id }) => id)).toStrictEqual(['@device_pnp_one', '@device_pnp_two', '@device_sw_three']);
  });
});

const sleep = (ms: number) => new Promise((resolve) => { setTimeout(resolve, ms); });

const department = (...devices: (string | null)[]): Department => ({
  id: 'department',
  name: 'Endoscopy',
  channels: devices.map((device, index) => ({ id: `channel-${index + 1}`, name: `Channel ${index + 1}`, device })),
});
const fourTestPictures = department('simulated:1', 'simulated:2', 'simulated:3', 'simulated:4');

const tool = (name: string, args: string[]) => spawnSync(join(ffmpegDir!, name), args, { encoding: 'utf8', windowsHide: true });
const seconds = (path: string) => Number(tool('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', path]).stdout);
function expectPlayable(path: string) {
  const { status, stderr } = tool('ffmpeg', ['-v', 'error', '-i', path, '-f', 'null', '-']);
  expect({ status, stderr }).toStrictEqual({ status: 0, stderr: '' });
}

/** Waits for the first picture on every channel: starting an encoder takes a second or three on a busy machine. */
async function allRecording(made: ReturnType<typeof createRecorder>) {
  await expect.poll(() => made.status()?.channels.every(({ state }) => state === 'recording'), { timeout: 15_000 }).toBe(true);
}

const running = (pid: number) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};

describe.skipIf(ffmpegDir == null)('recorder with test pictures', () => {
  let folder: string;
  let statuses: (RecordingStatus | null)[];
  let previews: EndoCareEvents['preview'][];
  let pids: number[];
  let recorders: ReturnType<typeof createRecorder>[];

  function recorder() {
    const made = createRecorder({
      ffmpegDir: ffmpegDir!,
      emit: (event, payload) => {
        if (event === 'recording') statuses.push(payload as RecordingStatus | null);
        else if (event === 'preview') previews.push(payload as EndoCareEvents['preview']);
      },
      media: {
        describe: async (where, file, channel, offset) => ({ id: file, channelId: channel.id, channelName: channel.name, file, offset, duration: seconds(join(where, file)) }) as Track,
      },
    });
    recorders.push(made);
    return made;
  }

  beforeEach(async () => {
    folder = await mkdtemp(join(tmpdir(), 'endocare-recorder-'));
    statuses = [];
    previews = [];
    pids = [];
    recorders = [];
  });

  afterEach(async () => {
    await Promise.all(recorders.map((made) => made.dispose()));
    expect(pids.filter((pid) => running(pid))).toStrictEqual([]);
    await rm(folder, { recursive: true, force: true, maxRetries: 5 });
  });

  it('refuses a device that is not in the list, a missing one and a shared one', async () => {
    const made = recorder();
    for (const device of ['video=x -f null', 'simulated:9', 'foo:audio=bar', 'simulated:1 ']) {
      await expect(made.start('case', folder, department(device))).rejects.toThrow(UserError);
    }
    await expect(made.start('case', folder, department('simulated:1', null))).rejects.toThrow('Choose a device for Channel 2');
    await expect(made.start('case', folder, department('simulated:1', 'simulated:1'))).rejects.toThrow('same device');
    await expect(made.start('case', folder, department())).rejects.toThrow('no channels');
    expect(() => made.mark()).toThrow(UserError);
    await expect(made.stop()).rejects.toThrow(UserError);
    expect(made.status()).toBeNull();
    expect(readdirSync(folder)).toStrictEqual([]);
  });

  it('records four channels into four MP4 files on one clock', { timeout: 40_000 }, async () => {
    const made = recorder();
    await made.start('case', folder, fourTestPictures);
    pids.push(...made.pids());
    expect(pids).toHaveLength(4);
    await expect(made.start('other', folder, fourTestPictures)).rejects.toThrow('already running');
    await allRecording(made);
    await sleep(2500);
    made.mark();
    expect(made.mark().stillCount).toBe(1);
    await sleep(2000);
    expect(made.status()!.channels.every(({ seconds: length, bytes }) => length > 2 && bytes > 0)).toBe(true);
    const stopping = made.stop();
    expect(made.stop()).toBe(stopping);
    const { caseId, tracks, marks } = await stopping;

    expect(caseId).toBe('case');
    expect(tracks.map(({ file }) => file)).toStrictEqual(['01-channel-1.mp4', '02-channel-2.mp4', '03-channel-3.mp4', '04-channel-4.mp4']);
    expect(readdirSync(folder).toSorted()).toStrictEqual(tracks.map(({ file }) => file));
    for (const track of tracks) expectPlayable(join(folder, track.file));
    const ends = tracks.map(({ offset, duration }) => offset + duration);
    expect(Math.max(...ends) - Math.min(...ends)).toBeLessThan(1);
    expect(Math.min(...tracks.map(({ offset }) => offset))).toBe(0);
    expect(marks).toHaveLength(1);
    expect(marks[0]).toBeGreaterThan(2);
    for (let index = 1; index <= 4; index += 1) {
      const count = previews.filter(({ channelId }) => channelId === `channel-${index}`).length;
      expect(count).toBeGreaterThan(20);
      // Never more than eight in any second.
      expect(count).toBeLessThanOrEqual(8 * Math.ceil(tracks[index - 1]!.duration + 1));
    }
    expect(statuses.at(-1)).toBeNull();
    expect(made.status()).toBeNull();
  });

  it('carries on when one channel dies, and keeps what it recorded', { timeout: 40_000 }, async () => {
    const made = recorder();
    await made.start('case', folder, department('simulated:1', 'simulated:4'));
    pids.push(...made.pids());
    await allRecording(made);
    await sleep(2000);
    process.kill(pids[0]!, 'SIGKILL');
    await sleep(2000);
    const [dead, alive] = made.status()!.channels;
    expect([dead?.state, alive?.state]).toStrictEqual(['failed', 'recording']);
    expect(dead?.error).toContain('stopped unexpectedly');
    const { tracks } = await made.stop();
    expect(tracks).toHaveLength(2);
    for (const track of tracks) expectPlayable(join(folder, track.file));
    expect(tracks[1]!.duration - tracks[0]!.duration).toBeGreaterThan(1);
  });

  it('recovers playable files after every FFmpeg is killed', { timeout: 40_000 }, async () => {
    const made = recorder();
    await made.start('case', folder, fourTestPictures);
    pids.push(...made.pids());
    await allRecording(made);
    await sleep(4000);
    for (const pid of pids) process.kill(pid, 'SIGKILL');
    await made.dispose();
    expect(readdirSync(folder).filter((file) => file.endsWith('.recording.mkv'))).toHaveLength(4);

    const tracks = await recorder().recover(folder, fourTestPictures);
    expect(tracks.map(({ channelId }) => channelId)).toStrictEqual(['channel-1', 'channel-2', 'channel-3', 'channel-4']);
    for (const track of tracks) {
      expectPlayable(join(folder, track.file));
      // Four seconds ran after the first picture; a sudden death may lose about two.
      expect(track.duration).toBeGreaterThan(2);
      expect(track.offset).toBeLessThan(1);
    }
    expect(readdirSync(folder).toSorted()).toStrictEqual(tracks.map(({ file }) => file));
  });

  it('keeps every file when the app quits mid-recording', { timeout: 30_000 }, async () => {
    const made = recorder();
    await made.start('case', folder, department('simulated:2'));
    pids.push(...made.pids());
    await allRecording(made);
    await sleep(1000);
    const began = Date.now();
    await made.dispose();
    expect(Date.now() - began).toBeLessThan(10_000);
    expect(existsSync(join(folder, '01-channel-1.recording.mkv'))).toBe(true);
    expectPlayable(join(folder, '01-channel-1.recording.mkv'));
  });
});
