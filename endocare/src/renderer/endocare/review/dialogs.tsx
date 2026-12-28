import { useEffect, useRef, useState } from 'react';

import type { CaseFile, ExportMode, Integrity, Track } from '../../../common/endocare/types.ts';
import { Button, Dialog, Progress } from '../ui/controls.tsx';
import { count } from '../ui/format.ts';
import { useToaster } from '../ui/toast.tsx';
import { useJob } from '../ui/useJob.ts';
import type { Lane } from './layout.ts';

const modes: { value: ExportMode, label: string, note: string }[] = [
  { value: 'exact', label: 'Exact', note: 'Slower, and removes cuts precisely. Use it for anything leaving the hospital.' },
  { value: 'fast', label: 'Fast', note: 'Takes seconds, but up to a second before a cut may remain.' },
];

export function ExportDialog({ open, onClose, file, lanes, apply }: { open: boolean, onClose: () => void, file: CaseFile, lanes: Lane[], apply: (work: Promise<CaseFile>) => Promise<CaseFile> }) {
  const { attempt } = useToaster();
  const { job, run, cancel } = useJob();
  const [left, setLeft] = useState<string[]>([]);
  const [mode, setMode] = useState<ExportMode>('exact');
  const [done, setDone] = useState<{ id: string, files: number } | null>(null);
  const [checked, setChecked] = useState<Integrity[] | null>(null);
  const chosen = lanes.filter((lane) => !left.includes(lane.id));

  // Each visit starts afresh.
  function close() {
    onClose();
    setDone(null);
    setChecked(null);
  }

  async function start() {
    const trackIds = chosen.flatMap((lane) => lane.tracks.map((track) => track.id));
    const next = await run('Exporting', (jobId) => apply(window.endocare.exportCase(file.id, jobId, { mode, trackIds })));
    const record = next?.exports.at(-1);
    if (record != null) setDone({ id: record.id, files: record.files.length });
  }

  async function check() {
    const results = await run('Checking files', (jobId) => window.endocare.verifyCase(file.id, jobId));
    if (results != null) setChecked(results);
  }

  // A browser only saves files to its downloads folder, and always exports exactly.
  const online = window.endocare.online != null;
  const problems = checked?.filter((result) => !result.ok) ?? [];
  const tools = (
    <div className="dialog-tools">
      <Button kind="plain" onClick={() => { check(); }}>Check files</Button>
      {!online && <Button kind="plain" onClick={() => { attempt(window.endocare.revealCase(file.id)); }}>Show folder</Button>}
    </div>
  );

  let footer;
  if (job != null) footer = <Button onClick={cancel}>Cancel</Button>;
  else if (done != null) {
    footer = (
      <>
        {tools}
        <Button onClick={close}>Done</Button>
        <Button kind="primary" onClick={() => { attempt(window.endocare.revealExport(file.id, done.id)); }}>{online ? 'Download again' : 'Show in folder'}</Button>
      </>
    );
  } else {
    footer = (
      <>
        {tools}
        <Button onClick={close}>Cancel</Button>
        <Button kind="primary" disabled={chosen.length === 0} onClick={() => { start(); }}>Export</Button>
      </>
    );
  }

  return (
    <Dialog open={open} onClose={close} locked={job != null} title="Export" description="Makes new copies without the trashed parts. The recordings stay as they are." footer={footer}>
      {job != null && (
        <div className="job" role="status">
          <span>{job.label}</span>
          <Progress fraction={job.fraction} label={job.label} />
        </div>
      )}
      {job == null && done != null && <p role="status">{count(done.files, 'file')} exported{online && ' to your downloads folder'}.</p>}
      {job == null && done == null && (
        <>
          <fieldset className="choices">
            <legend>Channels</legend>
            <div className="channel-choices">
              {lanes.map((lane) => (
                <label key={lane.id} htmlFor={`export-${lane.id}`}>
                  <input id={`export-${lane.id}`} type="checkbox" checked={!left.includes(lane.id)} onChange={(event) => setLeft(event.target.checked ? left.filter((id) => id !== lane.id) : [...left, lane.id])} />
                  <span className="truncate">{lane.name}</span>
                </label>
              ))}
            </div>
          </fieldset>
          {!online && <fieldset className="choices">
            <legend>Precision</legend>
            {modes.map(({ value, label, note }) => (
              <label key={value} className="mode" htmlFor={`export-${value}`}>
                <input id={`export-${value}`} type="radio" name="export-mode" checked={mode === value} onChange={() => setMode(value)} />
                <span><strong>{label}</strong><span className="quiet">{note}</span></span>
              </label>
            ))}
          </fieldset>}
        </>
      )}
      {job == null && checked != null && (
        <div role="status" className={problems.length > 0 ? 'problem' : 'quiet'}>
          {problems.length === 0 ? `All ${count(checked.length, 'recording')} unchanged since they were saved.` : problems.map((result) => <p key={result.trackId}>{result.reason}</p>)}
        </div>
      )}
    </Dialog>
  );
}

const shortcuts = [
  ['Space', 'Play or pause'],
  ['← →', 'One frame'],
  ['Shift ← →', '5 seconds'],
  ['I and O', 'Mark where a cut starts and ends'],
  ['X or Delete', 'Move the marked part to the trash'],
  ['Ctrl Z', 'Undo the last cut or restore'],
  ['P', 'Take a picture'],
  ['1 to 9', 'Enlarge a channel'],
  ['Esc', 'Show all channels'],
  ['Ctrl and wheel', 'Zoom the timeline'],
  ['?', 'This list'],
];

export function ShortcutsDialog({ open, onClose }: { open: boolean, onClose: () => void }) {
  return (
    <Dialog open={open} onClose={onClose} title="Keyboard shortcuts" footer={<Button onClick={onClose}>Done</Button>}>
      <dl className="shortcuts">
        {shortcuts.map(([key, what]) => (
          <div key={key}>
            <dt>{what}</dt>
            <dd>{key}</dd>
          </div>
        ))}
      </dl>
    </Dialog>
  );
}

/** Not modal, so each nudge is seen on the pictures straight away. */
export function LineUp({ lanes, onNudge, onClose }: { lanes: Lane[], onNudge: (track: Track, seconds: number) => void, onClose: () => void }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => ref.current?.focus(), []);

  return (
    <div
      ref={ref}
      className="line-up-panel"
      role="dialog"
      aria-label="Line up channels"
      tabIndex={-1}
    >
      <header>
        <h2>Line up channels</h2>
        <Button kind="plain" onClick={onClose}>Done</Button>
      </header>
      <p className="quiet">Move when each channel starts until the pictures agree. A channel already at 0 can&apos;t start earlier; move the others later.</p>
      <ul>
        {lanes.flatMap((lane) => lane.tracks.map((track) => {
          const frame = 1 / (track.fps || 25);
          return (
            <li key={track.id}>
              <span className="truncate">{lane.name}</span>
              <span className="time quiet">{track.offset.toFixed(2)} s</span>
              <span className="nudges">
                {([['−0.1 s', -0.1], ['−1 frame', -frame], ['+1 frame', frame], ['+0.1 s', 0.1]] as const).map(([label, by]) => (
                  <button key={label} type="button" className="time" disabled={by < 0 && track.offset <= 0} aria-label={`${lane.name} ${by < 0 ? 'earlier' : 'later'} by ${label.slice(1)}`} onClick={() => onNudge(track, by)}>{label}</button>
                ))}
              </span>
            </li>
          );
        }))}
      </ul>
    </div>
  );
}
