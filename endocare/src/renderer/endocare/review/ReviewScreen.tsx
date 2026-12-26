// The heart of the product: every monitor of a case, watched together and trimmed.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { LuArrowLeft, LuKeyboard, LuPanelRight } from 'react-icons/lu';

import { activeCuts, caseDuration, removedRanges } from '../../../common/endocare/timeline.ts';
import type { CaseFile, Cut, Settings, Still, Track } from '../../../common/endocare/types.ts';
import { Button, Empty, IconButton } from '../ui/controls.tsx';
import { ageAndSex, clock as time, count, length } from '../ui/format.ts';
import { useToaster } from '../ui/toast.tsx';
import { useJob } from '../ui/useJob.ts';
import type { Rate } from './clock.ts';
import { createClock, frameStart, rangeAt, shownAt, stepFrame, stillMoment } from './clock.ts';
import { ExportDialog, LineUp, ShortcutsDialog } from './dialogs.tsx';
import { useClockValue } from './hooks.ts';
import { inOrder } from './inOrder.ts';
import { channelLanes } from './layout.ts';
import { SidePanel } from './SidePanel.tsx';
import { Stage } from './Stage.tsx';
import type { Marks } from './Timeline.tsx';
import { Timeline } from './Timeline.tsx';
import { Transport } from './Transport.tsx';
import './review.css';

interface Props { file: CaseFile, settings: Settings, onChange: (file: CaseFile) => void, onAddVideos: () => void, onBack: () => void }

/** What can be undone: a cut that was made, or one that was restored. */
interface Step { kind: 'cut' | 'restore', cutId: string }

const unmarked: Marks = { in: null, out: null };
const nothing = () => undefined;

const wide = '(min-width: 1200px)';

/** Open where there is room for it. It follows the window until the person chooses, and again when the window crosses over. */
function usePanel() {
  const [open, setOpen] = useState(() => window.matchMedia(wide).matches);
  useEffect(() => {
    const media = window.matchMedia(wide);
    const follow = () => setOpen(media.matches);
    media.addEventListener('change', follow);
    return () => media.removeEventListener('change', follow);
  }, []);
  return [open, setOpen] as const;
}

export function ReviewScreen({ file, onChange, onAddVideos, onBack }: Props) {
  const { say, attempt } = useToaster();
  const idle = useJob();
  const [clock] = useState(createClock);
  const [marks, setMarks] = useState<Marks>(unmarked);
  const [focus, setFocus] = useState<string | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const [rate, setRate] = useState<Rate>(1);
  const [panel, setPanel] = usePanel();
  const [dialog, setDialog] = useState<'export' | 'shortcuts' | 'line-up' | null>(null);
  const [flash, setFlash] = useState<{ count: number, lanes: string[] }>({ count: 0, lanes: [] });
  const historyRef = useRef<Step[]>([]);
  const offsetsRef = useRef(new Map<string, number>());
  const checkedTracksRef = useRef(0);

  const apply = useMemo(() => inOrder(() => window.endocare.getCase(file.id), onChange), [file.id, onChange]);

  const lanes = useMemo(() => channelLanes(file.tracks), [file.tracks]);
  const duration = caseDuration(file.tracks);
  const removed = useMemo(() => removedRanges(file), [file]);
  const cuts = useMemo(() => activeCuts(file.cuts), [file.cuts]);
  const stills = useMemo(() => file.stills.filter((still) => still.removedAt == null), [file.stills]);

  useEffect(() => { clock.setTimeline(removed, duration); }, [clock, removed, duration]);
  useEffect(() => () => clock.pause(), [clock]);

  const playing = useClockValue(clock, (view) => view.playing);
  const inTrash = useClockValue(clock, ({ t }) => rangeAt(t, removed) != null);
  const liveIds = useClockValue(clock, ({ t }) => lanes.flatMap((lane) => shownAt(t, lane.tracks)?.id ?? []).join(' '));
  const live = useMemo(() => new Set(liveIds.split(' ')), [liveIds]);

  const leadLane = lanes.find((lane) => lane.id === focus) ?? lanes[0];
  const leadTrack = () => shownAt(clock.t, leadLane?.tracks ?? []) ?? leadLane?.tracks[0];

  // Looking for an idle ending happens quietly, once, and again only when recordings are added.
  const { run } = idle;
  useEffect(() => {
    if (file.idle.status !== 'unchecked' || file.tracks.length === 0 || checkedTracksRef.current === file.tracks.length) return;
    checkedTracksRef.current = file.tracks.length;
    run('Checking the ending', (jobId) => apply(window.endocare.findIdleEnd(file.id, jobId)));
  }, [file.id, file.idle.status, file.tracks.length, apply, run]);

  const send = useCallback((work: Promise<CaseFile>) => attempt(apply(work)), [attempt, apply]);

  const record = (entry: Step) => { historyRef.current.push(entry); };
  const forget = (entry: Step) => { historyRef.current = historyRef.current.filter((other) => other !== entry); };

  async function undoStep(entry: Step) {
    if (!historyRef.current.includes(entry)) return;
    forget(entry);
    const next = await send(entry.kind === 'cut' ? window.endocare.restoreCut(file.id, entry.cutId) : window.endocare.trashCutAgain(file.id, entry.cutId));
    if (next == null) record(entry);
    else say(entry.kind === 'cut' ? 'Restored.' : 'Back in the trash.');
  }

  function undo() {
    const entry = historyRef.current.at(-1);
    if (entry != null) undoStep(entry);
  }

  function cutMade(made: Cut) {
    const entry: Step = { kind: 'cut', cutId: made.id };
    record(entry);
    say(`Moved to the trash: ${time(made.in)} to ${time(made.out)}`, { label: 'Undo', run: () => { undoStep(entry); } });
  }

  async function cut() {
    const { in: from, out: to } = marks;
    if (from == null || to == null) {
      say('Mark where the cut starts (I) and ends (O) first.');
      return;
    }
    // Cleared at once, so a second press can't cut the same part twice.
    setMarks(unmarked);
    const next = await send(window.endocare.addCut(file.id, { in: from, out: to }));
    const made = next?.cuts.findLast((other) => other.in === from && other.restoredAt == null);
    if (made == null) {
      setMarks({ in: from, out: to });
      return;
    }
    // Carry on from the first moment that is kept.
    if (rangeAt(clock.t, [made]) != null) clock.seek(made.out);
    cutMade(made);
  }

  async function restore(cutId: string) {
    setSelected(null);
    const entry: Step = { kind: 'restore', cutId };
    if (await send(window.endocare.restoreCut(file.id, cutId)) == null) return;
    record(entry);
    say('Restored.', { label: 'Undo', run: () => { undoStep(entry); } });
  }

  function mark(which: 'in' | 'out') {
    const track = leadTrack();
    if (track == null) return;
    const start = frameStart(clock.t, track);
    // The end mark takes in the frame on screen.
    const at = Math.min(duration, which === 'in' ? start : start + 1 / (track.fps || 25));
    setMarks((current) => {
      const next = { ...current, [which]: at };
      const crossed = next.in != null && next.out != null && next.out - next.in < 0.04;
      return crossed ? { ...unmarked, [which]: at } : next;
    });
  }

  async function takePicture() {
    const track = leadTrack();
    const shown = lanes.filter((lane) => focus == null || lane.id === focus)
      .flatMap((lane) => lane.tracks.filter((own) => live.has(own.id)).map((own) => ({ laneId: lane.id, id: own.id, offset: own.offset, duration: own.duration })));
    if (track == null || shown.length === 0) {
      say('No channel has a picture at this moment.');
      return;
    }
    const { t, tracks: wanted } = stillMoment(frameStart(clock.t, track), shown);
    setFlash((current) => ({ count: current.count + 1, lanes: wanted.map(({ laneId }) => laneId) }));
    const next = await send(window.endocare.takeStills(file.id, t, wanted.map(({ id }) => id)));
    if (next != null) say(`${wanted.length === 1 ? 'Picture' : count(wanted.length, 'picture')} taken at ${time(t)}`);
  }

  async function removeStill(still: Still) {
    if (await send(window.endocare.removeStill(file.id, still.id)) == null) return;
    say('Picture moved to the trash.', { label: 'Undo', run: () => { send(window.endocare.restoreStill(file.id, still.id)); } });
  }

  async function nudge(track: Track, by: number) {
    // Several quick presses add up, even before the first one is answered.
    const offset = Math.max(0, (offsetsRef.current.get(track.id) ?? track.offset) + by);
    offsetsRef.current.set(track.id, offset);
    await send(window.endocare.setTrackOffset(file.id, track.id, offset));
    if (offsetsRef.current.get(track.id) === offset) offsetsRef.current.delete(track.id);
  }

  async function answerIdle(answer: 'accept' | 'dismiss') {
    const next = await send(window.endocare.answerIdle(file.id, answer));
    const made = answer === 'accept' ? next?.cuts.findLast((other) => other.by === 'idle') : undefined;
    if (made != null) cutMade(made);
  }

  const skip = (seconds: number) => clock.seek(clock.t + seconds);
  function step(direction: number) {
    const track = leadTrack();
    if (track == null) return;
    clock.pause();
    clock.seek(stepFrame(clock.t, track.fps, direction, duration));
  }

  function changeRate(value: Rate) {
    clock.setRate(value);
    setRate(value);
  }

  function back() {
    if (dialog === 'line-up') setDialog(null);
    else if (selected != null) setSelected(null);
    else if (focus != null) setFocus(null);
    else setMarks(unmarked);
  }

  function press(key: string): (() => unknown) | null {
    switch (key) {
      case ' ': { return () => clock.toggle(); }
      case 'i': { return () => mark('in'); }
      case 'o': { return () => mark('out'); }
      case 'x':
      case 'delete': { return cut; }
      case 'p': { return takePicture; }
      case '?': { return () => setDialog('shortcuts'); }
      case 'escape': { return back; }
      default: {
        const lane = /^[1-9]$/u.test(key) ? lanes[Number(key) - 1] : undefined;
        return lane == null ? null : () => setFocus(focus === lane.id ? null : lane.id);
      }
    }
  }

  /** What a key does, or null when it isn't one of ours. */
  function shortcut(event: KeyboardEvent): (() => unknown) | null {
    const key = event.key.toLowerCase();
    if (event.ctrlKey) return key === 'z' && !event.repeat ? undo : null;
    switch (key) {
      case 'arrowleft': { return () => (event.shiftKey ? skip(-5) : step(-1)); }
      case 'arrowright': { return () => (event.shiftKey ? skip(5) : step(1)); }
      case 'home': { return () => clock.seek(0); }
      case 'end': { return () => clock.seek(duration); }
      default: { return event.repeat ? null : press(key); }
    }
  }

  function onKey(event: KeyboardEvent) {
    const target = event.target as Element;
    if (event.defaultPrevented || event.altKey || event.metaKey || target.closest('input, select, textarea, dialog, [popover]') != null || document.querySelector('dialog:modal') != null) return;
    // A button reached with the keyboard keeps Space and Enter for itself.
    if ((event.key === ' ' || event.key === 'Enter') && target.matches('button')) return;
    const action = shortcut(event);
    if (action == null) return;
    event.preventDefault();
    action();
  }

  const keysRef = useRef<(event: KeyboardEvent) => void>(nothing);
  useEffect(() => { keysRef.current = onKey; });
  useEffect(() => {
    const listener = (event: KeyboardEvent) => keysRef.current(event);
    window.addEventListener('keydown', listener);
    return () => window.removeEventListener('keydown', listener);
  }, []);

  const { patient, procedure } = file;
  const about = [patient.hospitalNumber, ageAndSex(patient), procedure].filter((part) => part !== '').join(' · ');
  const suggestion = file.idle.status === 'suggested' && file.idle.in != null ? { from: file.idle.in, to: file.idle.out ?? duration, reason: file.idle.reason } : null;

  return (
    // A click leaves focus where it was, so Space stays Play. A button reached with Tab keeps Space and Enter.
    // oxlint-disable-next-line jsx-a11y/no-static-element-interactions
    <div className="review" onMouseDown={(event) => { if ((event.target as Element).closest('button') != null) event.preventDefault(); }}>
      <header className="review-bar">
        <IconButton label="Back to cases" icon={LuArrowLeft} onClick={onBack} />
        <h1 className="truncate" title={patient.name}>{patient.name}</h1>
        <p className="quiet truncate">{about}</p>
        <span className="grow" />
        {idle.job != null && <span className="quiet small checking" role="status">Checking the ending</span>}
        {lanes.length > 0 && (
          <>
            <IconButton label="Keyboard shortcuts" icon={LuKeyboard} onClick={() => setDialog('shortcuts')} />
            <IconButton label={panel ? 'Hide pictures and trash' : 'Show pictures and trash'} icon={LuPanelRight} aria-pressed={panel} onClick={() => setPanel(!panel)} />
          </>
        )}
        <Button kind="plain" onClick={onAddVideos}>Add videos</Button>
        <Button kind="primary" disabled={lanes.length === 0} onClick={() => setDialog('export')}>Export</Button>
      </header>

      {lanes.length === 0 ? (
        <Empty title="No recordings yet" actions={<Button kind="primary" onClick={onAddVideos}>Add videos</Button>}>Add the recordings from this procedure to watch them together.</Empty>
      ) : (
        <>
          <div className="review-middle">
            <Stage clock={clock} caseId={file.id} lanes={lanes} live={live} focus={focus} onFocus={setFocus} audioLane={leadLane?.id} flash={flash} />
            {panel && (
              <SidePanel
                file={file}
                onJump={(t) => { clock.pause(); clock.seek(t); }}
                onRemove={(still) => { removeStill(still); }}
                onRestoreCut={(cutId) => { restore(cutId); }}
                onRestoreStill={(stillId) => { send(window.endocare.restoreStill(file.id, stillId)); }}
              />
            )}
          </div>
          <footer className="review-foot">
            {suggestion != null && (
              <div className="idle-bar" role="status">
                <p>{suggestion.reason == null ? 'Nothing happens at the end' : suggestion.reason}. Move the last {length(suggestion.to - suggestion.from)} to the trash?</p>
                <Button kind="plain" onClick={() => { clock.seek(suggestion.from - 3); clock.play(); }}>Look first</Button>
                <Button kind="plain" onClick={() => { answerIdle('dismiss'); }}>Keep</Button>
                <Button onClick={() => { answerIdle('accept'); }}>Move to trash</Button>
              </div>
            )}
            <Transport
              clock={clock}
              playing={playing}
              rate={rate}
              duration={duration}
              inTrash={inTrash}
              canCut={marks.in != null && marks.out != null}
              onRate={changeRate}
              onSkip={skip}
              onStep={step}
              onPicture={() => { takePicture(); }}
              onMark={mark}
              onCut={() => { cut(); }}
            />
            <Timeline
              clock={clock}
              lanes={lanes}
              duration={duration}
              cuts={cuts}
              stills={stills}
              marks={marks}
              onMarks={setMarks}
              selected={selected}
              onSelect={setSelected}
              onRestore={(cutId) => { restore(cutId); }}
              onLineUp={file.tracks.length > 1 ? () => setDialog('line-up') : null}
            />
          </footer>
        </>
      )}

      {dialog === 'line-up' && <LineUp lanes={lanes} onNudge={(track, by) => { nudge(track, by); }} onClose={() => setDialog(null)} />}
      <ExportDialog open={dialog === 'export'} onClose={() => setDialog(null)} file={file} lanes={lanes} apply={apply} />
      <ShortcutsDialog open={dialog === 'shortcuts'} onClose={() => setDialog(null)} />
    </div>
  );
}
