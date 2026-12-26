import type { KeyboardEvent } from 'react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { LuPlus } from 'react-icons/lu';

import type { CaseSummary, Settings } from '../../../common/endocare/types.ts';
import { posterUrl } from '../../../common/endocare/types.ts';
import { Button, Empty, Select } from '../ui/controls.tsx';
import { ageAndSex, count, length, timeOfDay } from '../ui/format.ts';
import { Page } from '../ui/Page.tsx';
import { byDay, departmentChoices, filterCases, newestFirst } from './logic.ts';
import { NewCaseDialog } from './NewCaseDialog.tsx';
import { LoadFailed, Thumb, useSlashToSearch } from './parts.tsx';
import { useLoaded } from './useLoaded.ts';
import './library.css';

const listCases = async () => newestFirst(await window.endocare.listCases());

function CaseRow({ item, onOpen }: { item: CaseSummary, onOpen: (caseId: string) => void }) {
  const { id, patient, posterTrackId } = item;
  const channels = item.trackCount === 0 ? 'No recording yet' : `${length(item.duration)} · ${count(item.trackCount, 'channel')}`;
  return (
    <li>
      <button type="button" className="case-row" onClick={() => onOpen(id)}>
        <Thumb src={posterTrackId == null ? null : posterUrl(id, posterTrackId)} />
        <span className="case-cell">
          <span className="name truncate" title={patient.name}>{patient.name}</span>
          <span className="quiet truncate">{[patient.hospitalNumber, ageAndSex(patient)].filter(Boolean).join(' · ')}</span>
        </span>
        <span className="case-cell">
          <span className="truncate" title={item.procedure}>{item.procedure || <span className="quiet">No procedure noted</span>}</span>
          <span className="quiet truncate">{item.doctor}</span>
        </span>
        <span className="case-cell end">
          <span className="time">{timeOfDay(item.createdAt)}</span>
          <span className="quiet time">{channels}</span>
        </span>
      </button>
    </li>
  );
}

function moveBetweenRows(event: KeyboardEvent<HTMLDivElement>) {
  if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
  const rows = [...event.currentTarget.querySelectorAll<HTMLButtonElement>('.case-row')];
  const at = rows.indexOf(document.activeElement as HTMLButtonElement);
  event.preventDefault();
  rows[at === -1 ? 0 : at + (event.key === 'ArrowDown' ? 1 : -1)]?.focus();
}

export function CasesScreen({ settings, onOpen }: { settings: Settings, onOpen: (caseId: string) => void }) {
  const { data: cases, error, reload } = useLoaded(listCases);
  const [query, setQuery] = useState('');
  const [departmentId, setDepartmentId] = useState('');
  const [creating, setCreating] = useState(false);
  const [session, setSession] = useState(0);
  const searchRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  useSlashToSearch(searchRef);

  useEffect(() => window.endocare.on('recording', (status) => { if (status == null) reload(); }), [reload]);

  const departments = useMemo(() => departmentChoices(settings.departments, cases ?? []), [settings.departments, cases]);
  const groups = useMemo(() => byDay(filterCases(cases ?? [], query, departmentId)), [cases, query, departmentId]);

  const startNew = useCallback(() => {
    setSession((value) => value + 1);
    setCreating(true);
  }, []);

  const any = cases != null && cases.length > 0;

  function body() {
    if (error != null) return <LoadFailed message={error} retry={reload} />;
    if (cases == null) return null;
    if (cases.length === 0) {
      return (
        <Empty title="Ready when you are" actions={<Button kind="primary" icon={LuPlus} onClick={startNew}>New case</Button>}>
          Start a case for your first patient. Every channel is recorded together, and nothing is ever deleted.
        </Empty>
      );
    }
    if (groups.length === 0) {
      return (
        <Empty title="No cases match" actions={<Button onClick={() => { setQuery(''); setDepartmentId(''); searchRef.current?.focus(); }}>Show all cases</Button>}>
          Try a name, hospital number, procedure or doctor.
        </Empty>
      );
    }
    return (
      // eslint-disable-next-line jsx-a11y/no-static-element-interactions
      <div ref={listRef} className="case-list" onKeyDown={moveBetweenRows}>
        {groups.map((group) => (
          <section key={group.label}>
            <h2 className="day">{group.label}</h2>
            <ul>{group.cases.map((item) => <CaseRow key={item.id} item={item} onOpen={onOpen} />)}</ul>
          </section>
        ))}
      </div>
    );
  }

  return (
    <div className="library">
      <Page
        title="Cases"
        actions={(
          <div className="head-actions">
            {any && (
              <input
                ref={searchRef}
                className="input search"
                autoComplete="off"
                spellCheck={false}
                type="search"
                aria-label="Search cases"
                placeholder="Search name, number, doctor"
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === 'Escape') setQuery('');
                  if (event.key !== 'ArrowDown') return;
                  event.preventDefault();
                  listRef.current?.querySelector<HTMLButtonElement>('.case-row')?.focus();
                }}
              />
            )}
            {any && departments.length > 1 && (
              <Select className="filter" aria-label="Department" value={departmentId} onChange={(event) => setDepartmentId(event.target.value)}>
                <option value="">All departments</option>
                {departments.map(({ id, name }) => <option key={id} value={id}>{name}</option>)}
              </Select>
            )}
            {any && <Button kind="primary" icon={LuPlus} onClick={startNew}>New case</Button>}
          </div>
        )}
      >
        {body()}
      </Page>
      {session > 0 && (
        <NewCaseDialog key={session} open={creating} settings={settings} cases={cases ?? []} onClose={() => setCreating(false)} onCreated={onOpen} />
      )}
    </div>
  );
}
