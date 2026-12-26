// The record screen's sums: how big the previews can be, and a clock that doesn't jump.

// Columns and tile width for `count` 16:9 pictures, each with a caption, as large as the box allows. Among layouts
// within a tenth of the largest, the one with fewest rows wins, so two channels sit side by side.
export function fitGrid(count: number, box: { width: number, height: number }, { gap, caption }: { gap: number, caption: number }) {
  const layouts = Array.from({ length: count }, (_, i) => {
    const columns = i + 1;
    const rows = Math.ceil(count / columns);
    const across = (box.width - gap * (columns - 1)) / columns;
    const down = ((box.height - gap * (rows - 1)) / rows - caption) * (16 / 9);
    return { columns, rows, width: Math.max(0, Math.floor(Math.min(across, down))) };
  });
  const largest = Math.max(0, ...layouts.map(({ width }) => width));
  const [best] = layouts.filter(({ width }) => width >= largest * 0.9).toSorted((a, b) => a.rows - b.rows || a.columns - b.columns);
  return { columns: best?.columns ?? 1, width: best?.width ?? 0 };
}

const drift = 1500;

// The wall clock moment the recording counts from. A report is never early, so the earliest moment seen is the best
// one; it only moves later when the recorder falls well behind. Between reports the shown time then ticks evenly.
export function anchorClock(anchor: number | null, seconds: number, now: number) {
  if (seconds <= 0) return anchor;
  const fresh = now - seconds * 1000;
  return anchor == null || fresh < anchor || fresh - anchor > drift ? fresh : anchor;
}
