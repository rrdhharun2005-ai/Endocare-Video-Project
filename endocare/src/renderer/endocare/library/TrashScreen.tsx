import { useMemo, useRef, useState } from 'react';

import type { TrashEntry } from '../../../common/endocare/types.ts';
import { posterUrl, stillUrl } from '../../../common/endocare/types.ts';
import { Button, Empty } from '../ui/controls.tsx';
import { clock, day, length, timeOfDay } from '../ui/format.ts';
import { Page } from '../ui/Page.tsx';
import { useToaster } from '../ui/toast.tsx';
import { groupTrash, trashedAt } from './logic.ts';
import { LoadFailed, Thumb, useSlashToSearch } from './parts.tsx';
import { useLoaded } from './useLoaded.ts';
import './library.css';

async function loadTrash() {
  const [entries, cases] = await Promise.all([window.endocare.listTrash(), window.endocare.listCases()]);
  return { entries, posters: new Map(cases.map(({ id, posterTrackId }) => [id, posterTrackId])) };
}

const itemId = ({ item }: TrashEntry) => (item.kind === 'cut' ? item.cut.id : item.still.id);

function words({ item }: TrashEntry) {
  if (item.kind === 'still') return { what: `Picture at ${clock(item.still.t)}`, who: 'Removed' };
  const { cut } = item;
  return {
    what: `Part ${clock(cut.in)} to ${clock(cut.out)}, ${length(cut.out - cut.in)}`,
    who: cut.by === 'idle' ? `Idle ending, accepted by ${cut.acceptedBy}` : `Cut by ${cut.acceptedBy}`,
  };
}

export function TrashScreen({ onOpen }: { onOpen: (caseId: string) => void }) {
  const { data, error, reload } = useLoaded(loadTrash);
  const { say, attempt } = useToaster();
  const [query, setQuery] = useState('');
  const searchRef = useRef<HTMLInputElement>(null);
  useSlashToSearch(searchRef);

  const groups = useMemo(() => groupTrash(data?.entries ?? [], query), [data, query]);

  function picture({ caseId, item }: TrashEntry) {
    if (item.kind === 'still') return stillUrl(caseId, item.still.id);
    const poster = data?.posters.get(caseId);
    return poster == null ? null : posterUrl(caseId, poster);
  }

  async function restore({ caseId, item }: TrashEntry) {
    const work = item.kind === 'cut' ? window.endocare.restoreCut(caseId, item.cut.id) : window.endocare.restoreStill(caseId, item.still.id);
    if (await attempt(work) == null) return;
    await reload();
    say(item.kind === 'cut' ? 'Part restored' : 'Picture restored', {
      label: 'Undo',
      run: async () => {
        await attempt(item.kind === 'cut' ? window.endocare.trashCutAgain(caseId, item.cut.id) : window.endocare.removeStill(caseId, item.still.id));
        await reload();
      },
    });
  }

  function body() {
    if (error != null) return <LoadFailed message={error} retry={reload} />;
    if (data == null) return null;
    if (data.entries.length === 0) return <Empty title="The trash is empty">Parts you cut and pictures you remove wait here, ready to be restored.</Empty>;
    if (groups.length === 0) return <Empty title="No patient matches" actions={<Button onClick={() => { setQuery(''); searchRef.current?.focus(); }}>Show everything</Button>}>Try a name or hospital number.</Empty>;
    return groups.map((group) => {
      const [first] = group as [TrashEntry, ...TrashEntry[]];
      return (
        <section key={first.caseId} className="trash-case" aria-label={first.patient.name}>
          <header>
            <div className="trash-who">
              <h2 className="truncate" title={first.patient.name}>{first.patient.name}</h2>
              <p className="quiet truncate">{first.patient.hospitalNumber} · {first.departmentName} · {day(first.caseCreatedAt)}</p>
            </div>
            <Button kind="plain" aria-label={`Open case for ${first.patient.name}`} onClick={() => onOpen(first.caseId)}>Open case</Button>
          </header>
          <ul>
            {group.map((entry) => {
              const { what, who } = words(entry);
              const at = trashedAt(entry);
              return (
                <li key={itemId(entry)} className="trash-item">
                  <Thumb src={picture(entry)} />
                  <div className="case-cell">
                    <span className="time">{what}</span>
                    <span className="quiet truncate">{who} · {day(at)}, {timeOfDay(at)}</span>
                  </div>
                  <Button aria-label={`Restore ${what}`} onClick={() => restore(entry)}>Restore</Button>
                </li>
              );
            })}
          </ul>
        </section>
      );
    });
  }

  return (
    <div className="library narrow">
      <Page
        title="Trash"
        actions={data != null && data.entries.length > 0 && (
          <input ref={searchRef} className="input search" autoComplete="off" spellCheck={false} type="search" aria-label="Search by patient" placeholder="Search by patient" value={query} onChange={(event) => setQuery(event.target.value)} onKeyDown={(event) => { if (event.key === 'Escape') setQuery(''); }} />
        )}
      >
        <p className="lead quiet">Nothing here is ever deleted. Restore puts a part back where it was.</p>
        {body()}
      </Page>
    </div>
  );
}
