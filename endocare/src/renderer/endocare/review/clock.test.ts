import { describe, expect, test } from 'vitest';

import { advance, frameStart, hasPicture, playFrom, seekTarget, shownAt, stepFrame, stillMoment } from './clock.ts';

const track = { offset: 0, duration: 10, fps: 25 };

describe('seeking', () => {
  test('lands in the middle of the frame', () => {
    expect(seekTarget(1, track)).toBeCloseTo(25.5 / 25);
    expect(seekTarget(1.039, track)).toBeCloseTo(25.5 / 25);
  });
  test('stays inside the file', () => {
    expect(seekTarget(-3, track)).toBeCloseTo(0.02);
    expect(seekTarget(99, track)).toBeCloseTo(249.5 / 25);
  });
  test('steps whole frames without drifting', () => {
    let t = 0;
    for (let i = 0; i < 100; i += 1) t = stepFrame(t, 30, 1, 10);
    expect(t).toBeCloseTo(100 / 30);
    expect(stepFrame(0, 30, -1, 10)).toBe(0);
  });
  test('gives the start of the frame on screen', () => {
    expect(frameStart(1.03, track)).toBeCloseTo(1);
    expect(frameStart(1.03, { offset: 0.01, fps: 25 })).toBeCloseTo(1.01);
  });
});

describe('a channel\'s picture', () => {
  const late = { offset: 2, duration: 5 };

  test('holds its first and last frame for a quarter of a second', () => {
    expect(hasPicture(1.74, late)).toBe(false);
    expect(hasPicture(1.75, late)).toBe(true);
    expect(hasPicture(7.25, late)).toBe(true);
    expect(hasPicture(7.26, late)).toBe(false);
  });
  test('is there at 0:00 when the channel started a moment later', () => {
    expect(hasPicture(0, { offset: 0.07, duration: 5 })).toBe(true);
  });
  test('comes from the recording that covers the moment before one that only nearly does', () => {
    const first = { offset: 0, duration: 2 };
    const second = { offset: 2.1, duration: 2 };
    expect(shownAt(2.15, [first, second])).toBe(second);
    expect(shownAt(2.05, [first, second])).toBe(first);
  });
  test('is photographed from just inside every recording', () => {
    const early = { offset: 0, duration: 5 };
    const behind = { offset: 0.07, duration: 5 };
    expect(stillMoment(0, [early, behind])).toStrictEqual({ t: 0.07, tracks: [early, behind] });
    expect(stillMoment(5.2, [early]).t).toBeCloseTo(4.999);
  });
  test('is skipped when no one moment is inside them all', () => {
    const over = { offset: 0, duration: 1 };
    const next = { offset: 1.2, duration: 1 };
    expect(stillMoment(1.1, [over, next]).tracks).toHaveLength(1);
  });
});

describe('playback', () => {
  const removed = [{ in: 2, out: 4 }, { in: 8, out: 10 }];
  test('jumps over a cut', () => {
    expect(advance(1.99, 0.02, removed, 10, null)).toStrictEqual({ t: 4, ended: false });
  });
  test('shows the cut being looked at', () => {
    expect(advance(2.5, 0.02, removed, 10, removed[0]!).t).toBeCloseTo(2.52);
  });
  test('stops before a removed ending', () => {
    const result = advance(7.99, 0.02, removed, 10, null);
    expect(result.ended).toBe(true);
    expect(result.t).toBeCloseTo(7.999);
  });
  test('stops at the end', () => {
    expect(advance(9.99, 0.02, [], 10, null)).toStrictEqual({ t: 10, ended: true });
  });
  test('starts again from the beginning once nothing is left', () => {
    expect(playFrom(10, [], 10, null)).toBe(0);
    expect(playFrom(7.999, removed, 10, null)).toBe(0);
    expect(playFrom(3, removed, 10, null)).toBe(4);
    expect(playFrom(3, removed, 10, removed[0]!)).toBe(3);
  });
});
