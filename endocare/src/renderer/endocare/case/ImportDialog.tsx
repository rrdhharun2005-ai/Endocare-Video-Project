import { useState } from 'react';

import type { CaseFile, Channel, PickResult } from '../../../common/endocare/types.ts';
import { Button, Dialog, Progress, Select } from '../ui/controls.tsx';
import { clock, count, size } from '../ui/format.ts';
import { useJob } from '../ui/useJob.ts';
import { guessChannels } from './channels.ts';

export function ImportDialog({ open, picked, file, channels, onClose, onImported }: {
  open: boolean, picked: PickResult, file: CaseFile, channels: Channel[], onClose: () => void, onImported: (file: CaseFile) => void,
}) {
  const { files, rejected } = picked;
  const [chosen, setChosen] = useState(() => guessChannels(files.map(({ name }) => name), channels, new Set(file.tracks.map(({ channelId }) => channelId))));
  const { job, run, cancel } = useJob();
  const running = job != null;
  const usable = files.length > 0 && channels.length > 0;

  async function add() {
    const requests = files.map(({ token }, i) => ({ token, channelId: chosen[i]! }));
    const imported = await run(window.endocare.online == null ? 'Copying' : 'Uploading', (jobId) => window.endocare.importVideos(file.id, jobId, requests));
    // The tokens are spent either way, so a failed import starts again from choosing the files.
    if (imported != null) onImported(imported);
    onClose();
  }

  const title = () => {
    if (channels.length === 0) return 'No channels yet';
    return files.length === 0 ? 'These files can\'t be added' : 'Add videos';
  };

  return (
    <Dialog
      open={open}
      onClose={onClose}
      title={title()}
      description={usable ? window.endocare.online == null ? 'The originals on your USB stick are copied, not moved.' : 'Copies are uploaded for your organisation. The originals stay where they are.' : undefined}
      locked={running}
      wide
      footer={(
        <>
          {running && <div className="import-progress"><Progress fraction={job.fraction} label={job.label} /><span className="small quiet time">{job.label}</span></div>}
          {usable
            ? (
              <>
                <Button kind="plain" onClick={running ? cancel : onClose}>Cancel</Button>
                <Button kind="primary" disabled={running} onClick={add}>{running ? 'Adding' : `Add ${count(files.length, 'video')}`}</Button>
              </>
            )
            : <Button kind="primary" onClick={onClose}>Close</Button>}
        </>
      )}
    >
      {channels.length === 0 && <p>{file.department.name} has no channels. Add them in Settings, then choose the files again.</p>}
      {usable && (
        <ul className="import-list">
          {files.map((picture, i) => (
            <li key={picture.token}>
              <div>
                <p className="truncate" title={picture.name}>{picture.name}</p>
                <p className="small quiet time">{`${clock(picture.duration)}  ·  ${size(picture.bytes)}  ·  ${picture.width} × ${picture.height}`}</p>
              </div>
              <Select aria-label={`Channel for ${picture.name}`} value={chosen[i]} disabled={running} onChange={(event) => setChosen(chosen.with(i, event.target.value))}>
                {channels.map((channel) => <option key={channel.id} value={channel.id}>{channel.name}</option>)}
              </Select>
            </li>
          ))}
        </ul>
      )}
      {rejected.length > 0 && (
        <section className="import-rejected">
          {files.length > 0 && <h3>Not added</h3>}
          <ul>
            {rejected.map(({ name, reason }) => (
              <li key={`${name} ${reason}`}>
                <p className="truncate" title={name}>{name}</p>
                <p className="small quiet">{reason}</p>
              </li>
            ))}
          </ul>
        </section>
      )}
      {usable && <p className="small quiet">A missing channel can be added in Settings.</p>}
    </Dialog>
  );
}
