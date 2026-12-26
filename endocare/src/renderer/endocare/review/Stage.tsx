import { useEffect, useRef, useState } from 'react';

import { trackUrl } from '../../../common/endocare/types.ts';
import type { Track } from '../../../common/endocare/types.ts';
import type { Clock } from './clock.ts';
import { useSize } from './hooks.ts';
import type { Lane } from './layout.ts';
import { focusBoxes, gridBoxes } from './layout.ts';

function TrackVideo({ clock, caseId, track, shown, muted }: { clock: Clock, caseId: string, track: Track, shown: boolean, muted: boolean }) {
  const ref = useRef<HTMLVideoElement>(null);
  const [broken, setBroken] = useState(false);
  const { id, offset, duration, fps } = track;

  useEffect(() => (ref.current == null ? undefined : clock.attach(id, { el: ref.current, track: { offset, duration, fps } })), [clock, id, offset, duration, fps]);

  return (
    <>
      {/* Theatre recordings have no speech to caption. */}
      {/* oxlint-disable-next-line jsx-a11y/media-has-caption */}
      <video ref={ref} src={trackUrl(caseId, id)} className={shown ? '' : 'hidden'} data-offset={offset} muted={muted} preload="auto" playsInline disablePictureInPicture onError={() => setBroken(true)} />
      {shown && broken && <span className="tile-note">This recording can&apos;t be played here</span>}
    </>
  );
}

/** Names step back as pictures shrink, and give way entirely in a long strip. */
function sizeClass(width: number) {
  if (width < 90) return 'tiny';
  return width < 200 ? 'small' : '';
}

export function Stage({ clock, caseId, lanes, live, focus, onFocus, audioLane, flash }: {
  clock: Clock, caseId: string, lanes: Lane[], live: Set<string>, focus: string | null, onFocus: (laneId: string | null) => void, audioLane: string | undefined, flash: { count: number, lanes: string[] },
}) {
  const [ref, size] = useSize<HTMLDivElement>();
  const lead = lanes[0]?.tracks[0];
  const aspect = lead != null && lead.width > 0 && lead.height > 0 ? lead.width / lead.height : 16 / 9;
  const focused = lanes.findIndex((lane) => lane.id === focus);
  const boxes = focused === -1 ? gridBoxes(lanes.length, size, aspect) : focusBoxes(lanes.length, focused, size, aspect);

  return (
    <div className="stage">
      <div ref={ref} className="stage-area">
        {lanes.map((lane, i) => {
          const box = boxes[i]!;
          const picture = lane.tracks.some((track) => live.has(track.id));
          const enlarged = i === focused;
          return (
            <div
              key={lane.id}
              className={`tile ${picture ? '' : 'blank'} ${sizeClass(box.width)}`}
              title={box.width < 200 ? lane.name : undefined}
              style={{ left: box.x, top: box.y, width: box.width, height: box.height }}
              role="button"
              tabIndex={0}
              aria-label={`${lane.name}${picture ? '' : ', no picture'}. ${enlarged ? 'Show all channels' : 'Enlarge'}`}
              onDoubleClick={() => onFocus(enlarged ? null : lane.id)}
              onClick={() => { if (focused !== -1 && !enlarged) onFocus(lane.id); }}
              onKeyDown={(event) => {
                if (event.key !== 'Enter') return;
                event.preventDefault();
                onFocus(enlarged ? null : lane.id);
              }}
            >
              {lane.tracks.map((track) => <TrackVideo key={track.id} clock={clock} caseId={caseId} track={track} shown={live.has(track.id)} muted={lane.id !== audioLane} />)}
              {!picture && <span className="tile-note">No picture</span>}
              <span className="tile-name truncate">{lane.name}</span>
              {flash.lanes.includes(lane.id) && <i key={flash.count} className="flash" />}
            </div>
          );
        })}
      </div>
    </div>
  );
}
