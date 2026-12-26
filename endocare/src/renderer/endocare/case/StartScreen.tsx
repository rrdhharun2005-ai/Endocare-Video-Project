import { LuFilePlus } from 'react-icons/lu';

import type { CaseFile, Channel } from '../../../common/endocare/types.ts';
import { Button } from '../ui/controls.tsx';
import { count } from '../ui/format.ts';
import { CaseBar } from './CaseBar.tsx';

const names = new Intl.ListFormat('en', { type: 'conjunction' });

function inputNote(department: string, channels: Channel[]) {
  if (channels.length === 0) return `${department} has no channels yet. Add them in Settings.`;
  const missing = channels.filter(({ device }) => device == null).map(({ name }) => name);
  if (missing.length === 0) return null;
  return `${names.format(missing)} ${missing.length === 1 ? 'has' : 'have'} no input yet. Set ${missing.length === 1 ? 'it' : 'them'} in Settings.`;
}

export function StartScreen({ file, channels, starting, onStart, onAddVideos, onBack }: {
  file: CaseFile, channels: Channel[], starting: boolean, onStart: () => void, onAddVideos: () => void, onBack: () => void,
}) {
  const note = inputNote(file.department.name, channels);
  return (
    <div className="case-screen">
      <CaseBar file={file} onBack={onBack} />
      <div className="start">
        <div className="start-middle">
          <p className="quiet">{channels.length === 0 ? file.department.name : `${file.department.name}, ${count(channels.length, 'channel')}`}</p>
          {channels.length > 0 && (
            <ul className={`start-channels ${channels.length > 8 ? 'many' : ''}`}>
              {channels.map((channel) => (
                <li key={channel.id}>
                  <div className="start-frame">{channel.device == null && <span>No input</span>}</div>
                  <span className="truncate" title={channel.name}>{channel.name}</span>
                </li>
              ))}
            </ul>
          )}
          <div className="start-actions">
            <Button kind="primary" className="case-big" disabled={note != null || starting} aria-busy={starting} onClick={onStart}>
              {starting ? <i className="spinner" /> : <i className="record-mark" />}
              {starting ? 'Starting' : 'Start recording'}
            </Button>
            <Button className="case-big" icon={LuFilePlus} disabled={channels.length === 0 || starting} onClick={onAddVideos}>Add videos</Button>
          </div>
          <p className={note == null ? 'small quiet' : 'start-note'} role={note == null ? undefined : 'status'}>{note ?? 'You can also drop video files anywhere on this window.'}</p>
        </div>
      </div>
    </div>
  );
}
