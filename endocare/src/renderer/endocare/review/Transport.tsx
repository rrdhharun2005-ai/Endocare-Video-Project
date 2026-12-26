import { useEffect, useRef } from 'react';
import { LuChevronLeft, LuChevronRight, LuPause, LuPlay, LuRedo2, LuUndo2 } from 'react-icons/lu';

import { Button, IconButton } from '../ui/controls.tsx';
import { clock as time } from '../ui/format.ts';
import type { Clock, Rate } from './clock.ts';
import { rates } from './clock.ts';

function Speed({ rate, onChange }: { rate: Rate, onChange: (rate: Rate) => void }) {
  const buttonRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);

  return (
    <>
      <button ref={buttonRef} type="button" className="button plain speed time" aria-label={`Speed, ${rate} times`} title="Speed" popoverTarget="speed-menu">{rate}×</button>
      <div
        ref={menuRef}
        id="speed-menu"
        className="menu"
        popover="auto"
        onToggle={(event) => {
          if (event.newState !== 'open' || buttonRef.current == null || menuRef.current == null) return;
          const at = buttonRef.current.getBoundingClientRect();
          menuRef.current.style.left = `${at.left}px`;
          menuRef.current.style.bottom = `${window.innerHeight - at.top + 6}px`;
        }}
      >
        {rates.map((value) => (
          <button key={value} type="button" className="time" aria-pressed={value === rate} onClick={() => { onChange(value); menuRef.current?.hidePopover(); }}>{value}×</button>
        ))}
      </div>
    </>
  );
}

export function Transport({
  clock,
  playing,
  rate,
  duration,
  inTrash,
  canCut,
  onRate,
  onSkip,
  onStep,
  onPicture,
  onMark,
  onCut,
}: {
  clock: Clock,
  playing: boolean,
  rate: Rate,
  duration: number,
  inTrash: boolean,
  canCut: boolean,
  onRate: (rate: Rate) => void,
  onSkip: (seconds: number) => void,
  onStep: (direction: number) => void,
  onPicture: () => void,
  onMark: (which: 'in' | 'out') => void,
  onCut: () => void,
}) {
  const nowRef = useRef<HTMLSpanElement>(null);

  useEffect(() => clock.subscribe(({ t }) => {
    if (nowRef.current != null) nowRef.current.textContent = time(t, true);
  }), [clock]);

  return (
    <div className="transport">
      <div className="group">
        <IconButton label="Back 5 seconds" icon={LuUndo2} onClick={() => onSkip(-5)} />
        <IconButton label="Previous frame" icon={LuChevronLeft} onClick={() => onStep(-1)} />
        <IconButton label={playing ? 'Pause' : 'Play'} icon={playing ? LuPause : LuPlay} className="play" onClick={() => clock.toggle()} />
        <IconButton label="Next frame" icon={LuChevronRight} onClick={() => onStep(1)} />
        <IconButton label="Forward 5 seconds" icon={LuRedo2} onClick={() => onSkip(5)} />
        <Speed rate={rate} onChange={onRate} />
      </div>
      <p className="readout">
        <span ref={nowRef} className="time now" />
        <span className="time quiet"> / {time(duration)}</span>
        {inTrash && <span className="quiet in-trash">In the trash</span>}
      </p>
      <div className="group end">
        <Button kind="plain" onClick={onPicture} title="Take picture (P)">Take picture</Button>
        <Button kind="plain" onClick={() => onMark('in')} title="Mark where the cut starts (I)">Mark in</Button>
        <Button kind="plain" onClick={() => onMark('out')} title="Mark where the cut ends (O)">Mark out</Button>
        <Button onClick={onCut} disabled={!canCut} title="Move the marked part to the trash (X)">Cut</Button>
      </div>
    </div>
  );
}
