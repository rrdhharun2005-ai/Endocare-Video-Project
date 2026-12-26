import type { MouseEvent } from 'react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { LuCamera } from 'react-icons/lu';

import type { CaseFile, RecordingChannel, RecordingStatus } from '../../../common/endocare/types.ts';
import { Button } from '../ui/controls.tsx';
import { clock, count } from '../ui/format.ts';
import { useToaster } from '../ui/toast.tsx';
import { CaseBar } from './CaseBar.tsx';
import { anchorClock, fitGrid } from './layout.ts';
import { stopAndSave } from './saving.ts';
import { usePreviews } from './usePreviews.ts';

const spacing = { gap: 16, caption: 26 };
const pictureKeys = new Set(['p', 'P', 'F9', 'PageDown']);
const armedFor = 5000;
const doubleClick = 400;

function useSize() {
  const [box, setBox] = useState({ width: 0, height: 0 });
  const ref = useCallback((element: HTMLElement | null) => {
    if (element == null) return undefined;
    const observer = new ResizeObserver(([entry]) => {
      if (entry != null) setBox({ width: entry.contentRect.width, height: entry.contentRect.height });
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, []);
  return [ref, box] as const;
}

function useElapsed(seconds: number, running: boolean) {
  const anchorRef = useRef<number | null>(null);
  const [elapsed, setElapsed] = useState(seconds);

  useEffect(() => {
    anchorRef.current = anchorClock(anchorRef.current, seconds, Date.now());
  }, [seconds]);

  useEffect(() => {
    if (!running) return undefined;
    const timer = setInterval(() => {
      if (anchorRef.current != null) setElapsed((Date.now() - anchorRef.current) / 1000);
    }, 100);
    return () => clearInterval(timer);
  }, [running]);

  return elapsed;
}

function trouble({ channelName, state, seconds }: RecordingChannel, othersRecording: boolean) {
  if (state !== 'failed') return null;
  const what = seconds > 0 ? `${channelName} stopped.` : `${channelName} did not start.`;
  return othersRecording ? `${what} The other channels are still recording.` : `${what} Check the cable and the source.`;
}

/** Stop needs two presses in the same place. The second can't be the tail of a double click or a held key. */
function StopButton({ onStop }: { onStop: () => void }) {
  const [armed, setArmed] = useState(false);
  const armedAtRef = useRef(0);

  useEffect(() => {
    if (!armed) return undefined;
    const timer = setTimeout(() => setArmed(false), armedFor);
    return () => clearTimeout(timer);
  }, [armed]);

  // Timed by when the presses happened, not by when a busy window got to them.
  function press({ timeStamp }: MouseEvent) {
    if (!armed) {
      armedAtRef.current = timeStamp;
      setArmed(true);
    } else if (timeStamp - armedAtRef.current >= doubleClick) onStop();
  }

  return (
    <Button
      kind={armed ? 'live' : 'secondary'}
      className="case-big record-stop"
      onClick={press}
      onBlur={() => setArmed(false)}
      onKeyDown={(event) => {
        if (event.repeat) event.preventDefault();
        if (event.key === 'Escape') setArmed(false);
      }}
    >
      {!armed && <i className="stop-mark" />}
      <span aria-live="polite">{armed ? 'Stop recording' : 'Stop'}</span>
    </Button>
  );
}

export function RecordScreen({ file, recording, onStopped, onBack }: {
  file: CaseFile, recording: RecordingStatus, onStopped: (file: CaseFile) => void, onBack: () => void,
}) {
  const { attempt } = useToaster();
  const [stopping, setStopping] = useState(false);
  const [flash, setFlash] = useState(0);
  const [area, box] = useSize();
  const canvasFor = usePreviews();
  const { channels, stillCount } = recording;
  const saving = stopping || recording.state === 'finishing';
  const elapsed = useElapsed(Math.max(0, ...channels.map(({ seconds }) => seconds)), !saving);
  const grid = fitGrid(channels.length, box, spacing);
  const othersRecording = channels.some(({ state }) => state === 'recording');

  const takePicture = useCallback(async () => {
    if (await attempt(window.endocare.markStill()) != null) setFlash((n) => n + 1);
  }, [attempt]);

  useEffect(() => {
    if (saving) return undefined;
    function onKey(event: KeyboardEvent) {
      if (!pictureKeys.has(event.key) || event.ctrlKey || event.altKey || event.metaKey) return;
      event.preventDefault();
      if (!event.repeat) takePicture();
    }
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [saving, takePicture]);

  async function stop() {
    setStopping(true);
    const saved = await attempt(stopAndSave(file.id));
    if (saved != null) onStopped(saved);
    else setStopping(false);
  }

  return (
    <div className="case-screen">
      <CaseBar file={file} onBack={onBack} />
      <div className="record-area">
        <div className="record-fit" ref={area}>
          {grid.width > 0 && (
            <ul className={`record-grid ${saving ? 'saving' : ''}`} style={{ gridTemplateColumns: `repeat(${grid.columns}, ${grid.width}px)` }}>
              {channels.map((channel) => {
                const message = trouble(channel, othersRecording);
                return (
                  <li key={channel.channelId}>
                    <div className={`record-frame ${message == null ? '' : 'failed'}`}>
                      <canvas ref={canvasFor(channel.channelId)} width={640} height={360} role="img" aria-label={`Live picture from ${channel.channelName}`} />
                      {message != null && <p role="alert">{message}</p>}
                    </div>
                    <span className="truncate" title={channel.channelName}>{channel.channelName}</span>
                  </li>
                );
              })}
            </ul>
          )}
        </div>
        {flash > 0 && <div className="record-flash" key={flash} />}
      </div>
      <footer className="record-bar">
        {saving
          ? <p className="record-saving" role="status"><i className="spinner" />{`Saving ${count(channels.length, 'channel')}`}</p>
          : (
            <>
              <div className="record-time">
                <span className="live-dot" />
                <span className="time" role="timer" aria-label="Recorded">{clock(elapsed)}</span>
              </div>
              <span className="quiet time" role="status">{stillCount > 0 && count(stillCount, 'picture')}</span>
              <Button className="case-big" icon={LuCamera} title="P, F9 or a foot pedal" onClick={takePicture}>Take picture</Button>
              <StopButton onStop={stop} />
            </>
          )}
      </footer>
    </div>
  );
}
