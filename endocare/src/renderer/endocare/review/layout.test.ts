import { describe, expect, test } from 'vitest';

import type { Track } from '../../../common/endocare/types.ts';
import { inOrder } from './inOrder.ts';
import { channelLanes, focusBoxes, gridBoxes, tickStep, ticks } from './layout.ts';

const track = (id: string, channelId: string, offset: number) => ({ id, channelId, channelName: channelId, offset, duration: 10 }) as Track;

test('recordings of one channel share a lane unless they overlap', () => {
  const lanes = channelLanes([track('1', 'a', 0), track('2', 'a', 20), track('3', 'a', 5), track('4', 'b', 0)]);
  expect(lanes.map(({ tracks }) => tracks.map(({ id }) => id))).toStrictEqual([['1', '2'], ['3'], ['4']]);
});

describe('pictures', () => {
  const area = { width: 1600, height: 900 };
  const inside = (boxes: ReturnType<typeof gridBoxes>) => boxes.every(({ x, y, width, height }) => (
    x >= -0.01 && y >= -0.01 && x + width <= area.width + 0.01 && y + height <= area.height + 0.01
  ));

  test('four in a wide space make two by two', () => {
    const boxes = gridBoxes(4, area, 16 / 9);
    expect(new Set(boxes.map(({ x }) => Math.round(x))).size).toBe(2);
    expect(inside(boxes)).toBe(true);
  });
  test.each([1, 2, 3, 5, 9, 16])('%i fit, enlarged or not', (count) => {
    expect(inside(gridBoxes(count, area, 16 / 9))).toBe(true);
    expect(inside(focusBoxes(count, 0, area, 16 / 9))).toBe(true);
  });
  test('the enlarged one is the largest', () => {
    const boxes = focusBoxes(4, 2, area, 16 / 9);
    expect(Math.max(...boxes.map(({ width }) => width))).toBe(boxes[2]!.width);
  });
});

test('ticks stay readable', () => {
  expect(tickStep(10)).toBe(10);
  expect(ticks(12, 31, 10)).toStrictEqual([10, 20, 30]);
});

test('an older reply never replaces a newer one', async () => {
  const shown: string[] = [];
  const apply = inOrder(async () => 'fresh', (value: string) => { shown.push(value); });
  const slow = Promise.withResolvers<string>();
  const first = apply(slow.promise);
  await apply(Promise.resolve('second'));
  slow.resolve('first');
  await first;
  expect(shown).toStrictEqual(['second', 'fresh']);
});
