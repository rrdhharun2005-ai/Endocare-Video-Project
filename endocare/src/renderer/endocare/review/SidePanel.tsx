import { useState } from 'react';
import { LuX } from 'react-icons/lu';

import { activeCuts } from '../../../common/endocare/timeline.ts';
import { stillUrl } from '../../../common/endocare/types.ts';
import type { CaseFile, Still } from '../../../common/endocare/types.ts';
import { Button, Empty, IconButton, Segments } from '../ui/controls.tsx';
import { clock as time, day, length, timeOfDay } from '../ui/format.ts';

const when = (iso: string) => `${day(iso)} ${timeOfDay(iso)}`;

export function SidePanel({ file, onJump, onRemove, onRestoreCut, onRestoreStill }: {
  file: CaseFile, onJump: (t: number) => void, onRemove: (still: Still) => void, onRestoreCut: (cutId: string) => void, onRestoreStill: (stillId: string) => void,
}) {
  const [tab, setTab] = useState<'pictures' | 'trash'>('pictures');
  const channel = (trackId: string) => file.tracks.find((track) => track.id === trackId)?.channelName ?? '';
  const pictures = file.stills.filter((still) => still.removedAt == null).toSorted((a, b) => a.t - b.t);
  const trashed = [
    ...activeCuts(file.cuts).map((cut) => ({
      id: cut.id,
      at: cut.createdAt,
      title: `${time(cut.in)} to ${time(cut.out)}`,
      detail: `${length(cut.out - cut.in)} · ${when(cut.createdAt)}`,
      restore: () => onRestoreCut(cut.id),
    })),
    ...file.stills.flatMap((still) => (still.removedAt == null ? [] : [{
      id: still.id,
      at: still.removedAt,
      title: `Picture at ${time(still.t)}`,
      detail: `${channel(still.trackId)} · ${when(still.removedAt)}`,
      restore: () => onRestoreStill(still.id),
    }])),
  ].toSorted((a, b) => b.at.localeCompare(a.at));

  return (
    <aside className="panel" aria-label="Pictures and trash">
      <Segments label="Show" value={tab} onChange={setTab} options={[{ value: 'pictures', label: 'Pictures' }, { value: 'trash', label: 'Trash' }]} />
      <div className="panel-body">
        {tab === 'pictures' && pictures.length === 0 && <Empty title="No pictures yet">Press P, or Take picture, to keep a moment.</Empty>}
        {tab === 'pictures' && pictures.length > 0 && (
          <ul className="pictures">
            {pictures.map((still) => (
              <li key={still.id}>
                <button type="button" className="picture" onClick={() => onJump(still.t)} aria-label={`Go to ${time(still.t)}, ${channel(still.trackId)}`}>
                  <img src={stillUrl(file.id, still.id)} alt="" loading="lazy" />
                  <span className="time">{time(still.t)}</span>
                  <span className="quiet truncate">{channel(still.trackId)}</span>
                </button>
                <IconButton label="Move picture to the trash" icon={LuX} className="remove" onClick={() => onRemove(still)} />
              </li>
            ))}
          </ul>
        )}
        {tab === 'trash' && trashed.length === 0 && <Empty title="The trash is empty">Parts you cut and pictures you remove wait here. Nothing is deleted.</Empty>}
        {tab === 'trash' && trashed.length > 0 && (
          <ul className="trashed">
            {trashed.map((item) => (
              <li key={item.id}>
                <div>
                  <span className="time title">{item.title}</span>
                  <span className="quiet small truncate">{item.detail}</span>
                </div>
                <Button kind="plain" onClick={item.restore}>Restore</Button>
              </li>
            ))}
          </ul>
        )}
      </div>
    </aside>
  );
}
