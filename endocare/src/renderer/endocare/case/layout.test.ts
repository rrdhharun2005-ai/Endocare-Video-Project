import { describe, expect, it } from 'vitest';

import { anchorClock, fitGrid } from './layout.ts';

const spacing = { gap: 16, caption: 24 };

describe('fitGrid', () => {
  it('gives one channel the whole box', () => {
    expect(fitGrid(1, { width: 1000, height: 1000 }, spacing)).toStrictEqual({ columns: 1, width: 1000 });
  });

  it('puts two channels side by side even when stacking is a touch larger', () => {
    expect(fitGrid(2, { width: 1096, height: 716 }, spacing).columns).toBe(2);
  });

  it('puts four channels two by two', () => {
    expect(fitGrid(4, { width: 1096, height: 700 }, spacing).columns).toBe(2);
  });

  it.each([1, 2, 4, 7, 16])('keeps %i channels inside the smallest window', (count) => {
    const box = { width: 700, height: 470 };
    const { columns, width } = fitGrid(count, box, spacing);
    const rows = Math.ceil(count / columns);
    expect(columns * width + spacing.gap * (columns - 1)).toBeLessThanOrEqual(box.width);
    expect(rows * (width * (9 / 16) + spacing.caption) + spacing.gap * (rows - 1)).toBeLessThanOrEqual(box.height + 0.001);
    expect(width).toBeGreaterThan(100);
  });
});

describe('anchorClock', () => {
  it('waits for the first second', () => {
    expect(anchorClock(null, 0, 5000)).toBeNull();
  });

  it('holds steady through small differences', () => {
    const anchor = anchorClock(null, 2, 10_000);
    expect(anchor).toBe(8000);
    expect(anchorClock(anchor, 2.6, 11_000)).toBe(8000);
  });

  it('takes an earlier moment at once, as a fresh report is more exact', () => {
    expect(anchorClock(8000, 3, 10_400)).toBe(7400);
  });

  it('follows the recorder when they disagree', () => {
    expect(anchorClock(8000, 20, 40_000)).toBe(20_000);
  });
});
