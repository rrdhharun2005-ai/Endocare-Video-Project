import { useCallback, useEffect, useRef, useState } from 'react';

import { channelsFor } from '../../../common/endocare/channels.ts';
import type { CaseFile, PickResult, RecordingStatus, Settings } from '../../../common/endocare/types.ts';
import { ReviewScreen } from '../review/ReviewScreen.tsx';
import { Button, Empty } from '../ui/controls.tsx';
import { useToaster } from '../ui/toast.tsx';
import { ImportDialog } from './ImportDialog.tsx';
import { RecordScreen } from './RecordScreen.tsx';
import { beingSaved } from './saving.ts';
import { StartScreen } from './StartScreen.tsx';
import { useFileDrop } from './useFileDrop.ts';
import './case.css';

interface Import { id: number, open: boolean, picked: PickResult }

/** The case as it is on disk, after any save still in progress. */
function useCase(caseId: string, isRecording: boolean) {
  const [file, setFile] = useState<CaseFile | null>(null);
  const [problem, setProblem] = useState<string | null>(null);

  useEffect(() => {
    let stale = false;
    const read = () => window.endocare.getCase(caseId);
    const saving = isRecording ? undefined : beingSaved(caseId);
    async function load() {
      try {
        const loaded = await (saving == null ? read() : saving.catch(read));
        if (!stale) setFile(loaded);
      } catch (error) {
        if (!stale) setProblem(error instanceof Error ? error.message : 'Something went wrong.');
      }
    }
    load();
    return () => { stale = true; };
  }, [caseId, isRecording]);

  return { file, setFile, problem };
}

export function CaseScreen({ caseId, settings, recording, onBack }: {
  caseId: string, settings: Settings, recording: RecordingStatus | null, onBack: () => void,
}) {
  const { attempt } = useToaster();
  const { file, setFile, problem } = useCase(caseId, recording != null);
  const [starting, setStarting] = useState(false);
  const [adding, setAdding] = useState<Import | null>(null);
  const pickingRef = useRef(false);
  const [last, setLast] = useState(recording);
  if (recording != null && recording !== last) setLast(recording);

  const choose = useCallback(async (pick: () => Promise<PickResult>) => {
    if (pickingRef.current) return;
    pickingRef.current = true;
    const picked = await attempt(pick());
    pickingRef.current = false;
    if (picked != null && picked.files.length + picked.rejected.length > 0) setAdding((before) => ({ id: (before?.id ?? 0) + 1, open: true, picked }));
  }, [attempt]);
  const addVideos = useCallback(() => choose(() => window.endocare.pickVideos()), [choose]);
  const dropped = useCallback((files: File[]) => choose(() => window.endocare.pickDropped(files)), [choose]);

  const saving = recording == null && beingSaved(caseId) != null;
  const live = recording ?? (saving && last != null ? { ...last, state: 'finishing' as const } : null);
  // Until a first picture arrives the start screen stays, with its button showing progress.
  const warmingUp = live?.state === 'recording' && live.channels.every(({ state }) => state === 'starting');
  const busy = live != null && !warmingUp;
  const dragging = useFileDrop(file != null && live == null && !starting && adding?.open !== true, dropped);

  async function start() {
    setStarting(true);
    await attempt(window.endocare.startRecording(caseId));
    setStarting(false);
  }

  if (problem != null) {
    return (
      <div className="case-screen">
        <div className="case-bar" />
        <Empty title="This case couldn't be opened" actions={<Button onClick={onBack}>Back to cases</Button>}>{problem}</Empty>
      </div>
    );
  }
  if (file == null) {
    return (
      <div className="case-screen">
        <div className="case-bar" />
        {saving && <Empty title="Saving the recording" actions={<Button onClick={onBack}>Back to cases</Button>}>It opens here when it is done. You can work on other cases meanwhile.</Empty>}
      </div>
    );
  }

  const department = settings.departments.find(({ id }) => id === file.department.id);
  const channels = department?.channels ?? [];

  function view(current: CaseFile) {
    if (busy) return <RecordScreen file={current} recording={live!} onStopped={setFile} onBack={onBack} />;
    if (current.tracks.length > 0) return <ReviewScreen file={current} settings={settings} onChange={setFile} onAddVideos={addVideos} onBack={onBack} />;
    return <StartScreen file={current} channels={channelsFor(department, current.procedure)} starting={starting || warmingUp} onStart={start} onAddVideos={addVideos} onBack={onBack} />;
  }

  return (
    <>
      {view(file)}
      {dragging && <div className="drop-hint"><div><h2>Drop to add videos</h2><p className="quiet">The originals are copied, not moved.</p></div></div>}
      {adding != null && (
        <ImportDialog
          key={adding.id}
          open={adding.open}
          picked={adding.picked}
          file={file}
          channels={channels}
          onClose={() => setAdding((current) => current && { ...current, open: false })}
          onImported={setFile}
        />
      )}
    </>
  );
}
