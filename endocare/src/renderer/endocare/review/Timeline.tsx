import type { CSSProperties, PointerEvent } from 'react';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';

import type { Cut, Still } from '../../../common/endocare/types.ts';
import { clock as time } from '../ui/format.ts';
import { Button } from '../ui/controls.tsx';
import type { Clock } from './clock.ts';
import { useSize } from './hooks.ts';
import type { Lane } from './layout.ts';
import { tickStep, ticks } from './layout.ts';

export interface Marks { in: number | null, out: number | null }

const gutter = 112;
const inset = 16;

export function Timeline({
  clock,
  lanes,
  duration,
  cuts,
  stills,
  marks,
  onMarks,
  selected,
  onSelect,
  onRestore,
  onLineUp,
}: {
  clock: Clock,
  lanes: Lane[],
  duration: number,
  cuts: Cut[],
  stills: Still[],
  marks: Marks,
  onMarks: (marks: Marks) => void,
  selected: string | null,
  onSelect: (cutId: string | null) => void,
  onRestore: (cutId: string) => void,
  onLineUp: (() => void) | null,
}) {
  const [ref, { width }] = useSize<HTMLDivElement>();
  const [zoom, setZoom] = useState(1);
  const [left, setLeft] = useState(0);
  const [hover, setHover] = useState<number | null>(null);
  const playheadRef = useRef<HTMLDivElement>(null);
  const sliderRef = useRef<HTMLDivElement>(null);
  const contentRef = useRef<HTMLDivElement>(null);
  const pointerRef = useRef<{ x: number, handle: 'in' | 'out' | null, moved: boolean } | null>(null);
  const anchorRef = useRef<{ t: number, x: number } | null>(null);

  const view = Math.max(1, width - gutter - inset);
  const span = view * zoom;
  const perSecond = duration > 0 ? span / duration : 0;
  const x = (t: number) => t * perSecond;

  useEffect(() => clock.subscribe(({ t, playing }) => {
    const at = t * perSecond;
    if (playheadRef.current != null) playheadRef.current.style.transform = `translateX(${at}px)`;
    sliderRef.current?.setAttribute('aria-valuenow', t.toFixed(1));
    sliderRef.current?.setAttribute('aria-valuetext', time(t, true));
    const scroller = ref.current;
    if (playing && scroller != null && (at < scroller.scrollLeft || at > scroller.scrollLeft + view)) scroller.scrollLeft = at - view * 0.1;
  }), [clock, perSecond, view, ref]);

  // Ctrl and the wheel zoom around the pointerRef. React's wheel listener can't stop the page zooming, so this is a native one.
  useEffect(() => {
    const scroller = ref.current;
    if (scroller == null) return undefined;
    const onWheel = (event: WheelEvent) => {
      if (!event.ctrlKey) return;
      event.preventDefault();
      const at = Math.min(view, Math.max(0, event.clientX - scroller.getBoundingClientRect().left - gutter));
      setZoom((current) => {
        const next = Math.min(Math.max(1, duration / 5), Math.max(1, current * Math.exp(-event.deltaY * 0.002)));
        anchorRef.current = { t: (scroller.scrollLeft + at) / (view * current), x: at };
        return next;
      });
    };
    scroller.addEventListener('wheel', onWheel, { passive: false });
    return () => scroller.removeEventListener('wheel', onWheel);
  }, [duration, view, ref]);

  useLayoutEffect(() => {
    if (anchorRef.current != null && ref.current != null) ref.current.scrollLeft = anchorRef.current.t * span - anchorRef.current.x;
    anchorRef.current = null;
  }, [span, ref]);

  const timeAt = (clientX: number) => Math.min(duration, Math.max(0, (clientX - contentRef.current!.getBoundingClientRect().left - gutter) / perSecond));

  function moveHandle(handle: 'in' | 'out', t: number) {
    const next = { ...marks, [handle]: t };
    // The handles can't cross.
    if (next.in != null && next.out != null && next.out - next.in < 0.04) return;
    onMarks(next);
    clock.seek(t);
  }

  function onPointerDown(event: PointerEvent<HTMLDivElement>) {
    const overGutter = event.clientX - event.currentTarget.getBoundingClientRect().left < gutter - 6;
    if (event.button !== 0 || overGutter || (event.target as Element).closest('.cut-restore') != null) return;
    const handle = (event.target as Element).closest<HTMLElement>('.handle')?.dataset['handle'] as 'in' | 'out' | undefined;
    pointerRef.current = { x: event.clientX, handle: handle ?? null, moved: false };
    event.currentTarget.setPointerCapture(event.pointerId);
    event.preventDefault();
    sliderRef.current?.focus({ preventScroll: true });
    clock.beginScrub();
    if (handle == null) clock.seek(timeAt(event.clientX));
  }

  function onPointerMove(event: PointerEvent) {
    const inside = event.clientX - contentRef.current!.getBoundingClientRect().left >= gutter;
    setHover(inside ? timeAt(event.clientX) : null);
    const drag = pointerRef.current;
    if (drag == null) return;
    drag.moved ||= Math.abs(event.clientX - drag.x) > 3;
    if (drag.handle == null) clock.seek(timeAt(event.clientX));
    else moveHandle(drag.handle, timeAt(event.clientX));
  }

  function onPointerUp(event: PointerEvent) {
    const drag = pointerRef.current;
    if (drag == null) return;
    pointerRef.current = null;
    if (!drag.moved && drag.handle == null) {
      const t = timeAt(event.clientX);
      onSelect(cuts.findLast((cut) => t >= cut.in && t < cut.out)?.id ?? null);
    }
    clock.endScrub();
  }

  const step = tickStep(perSecond);
  const labels = ticks(left / (perSecond || 1), (left + view) / (perSecond || 1), step).filter((t) => x(t) <= span - 28);
  const from = marks.in ?? marks.out;
  const chosen = cuts.find((cut) => cut.id === selected);
  const laneHeight = lanes.length <= 4 ? 20 : 16;
  const style = { width: gutter + span + inset, '--lane': `${laneHeight}px` } as CSSProperties;

  return (
    <div ref={ref} className={`timeline ${zoom > 1 ? 'zoomed' : ''}`} onScroll={(event) => setLeft(event.currentTarget.scrollLeft)}>
      <div
        ref={contentRef}
        role="presentation"
        className="timeline-content"
        style={style}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={onPointerUp}
        onPointerLeave={() => setHover(null)}
      >
        <div className="ruler-row">
          <div className="gutter">
            {onLineUp != null && <button type="button" className="line-up" onPointerDown={(event) => event.stopPropagation()} onClick={onLineUp}>Line up</button>}
          </div>
          <div ref={sliderRef} className="ruler" role="slider" tabIndex={0} aria-label="Position in the case" aria-valuenow={0} aria-valuemin={0} aria-valuemax={Math.round(duration * 10) / 10}>
            {labels.map((t) => <span key={t} className="tick time" style={{ left: x(t) }}>{time(t, step < 1)}</span>)}
            {stills.map((still) => <i key={still.id} className="still-mark" style={{ left: x(still.t) }} />)}
          </div>
        </div>

        {lanes.map((lane) => (
          <div key={lane.id} className="lane">
            <div className="gutter truncate" title={lane.name}>{lane.name}</div>
            <div className="lane-track">
              {lane.tracks.map((track) => <i key={track.id} className="bar" style={{ left: x(track.offset), width: x(track.duration) }} />)}
            </div>
          </div>
        ))}

        <div className="overlay" style={{ left: gutter, width: span }}>
          {cuts.map((cut) => <i key={cut.id} className={`cut ${cut.id === selected ? 'selected' : ''}`} style={{ left: x(cut.in), width: x(cut.out - cut.in) }} />)}
          {marks.in != null && marks.out != null && <i className="selection" style={{ left: x(marks.in), width: x(marks.out - marks.in) }} />}
          {from != null && (['in', 'out'] as const).map((handle) => {
            const at = marks[handle];
            return at == null ? null : (
              <div
                key={handle}
                className={`handle ${handle}`}
                data-handle={handle}
                style={{ left: x(at) }}
                role="slider"
                tabIndex={0}
                aria-label={handle === 'in' ? 'Cut starts' : 'Cut ends'}
                aria-valuemin={0}
                aria-valuemax={Math.round(duration)}
                aria-valuenow={Math.round(at * 10) / 10}
                aria-valuetext={time(at, true)}
                onKeyDown={(event) => {
                  const direction = { ArrowLeft: -1, ArrowRight: 1 }[event.key];
                  if (direction == null) return;
                  event.preventDefault();
                  moveHandle(handle, Math.min(duration, Math.max(0, at + direction * (event.shiftKey ? 5 : 0.1))));
                }}
              />
            );
          })}
          {hover != null && <span className="hover-time time" style={{ left: x(hover) }}>{time(hover, true)}</span>}
          <div ref={playheadRef} className="playhead" />
          {chosen != null && (
            <div className="cut-restore" style={{ left: x((chosen.in + chosen.out) / 2) }}>
              <Button onClick={() => onRestore(chosen.id)}>Restore</Button>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
