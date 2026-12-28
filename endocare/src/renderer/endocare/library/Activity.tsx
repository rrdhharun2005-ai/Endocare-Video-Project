import { useState } from 'react';

import { Button } from '../ui/controls.tsx';
import { day, timeOfDay } from '../ui/format.ts';
import { actionWords } from './logic.ts';
import { LoadFailed } from './parts.tsx';
import { useLoaded } from './useLoaded.ts';

async function loadActivity() {
  const [audit, cases] = await Promise.all([window.endocare.listAudit(null), window.endocare.listCases()]);
  return {
    intact: audit.intact,
    entries: audit.entries.toSorted((a, b) => b.at.localeCompare(a.at)),
    names: new Map(cases.map(({ id, patient }) => [id, patient.name])),
  };
}

const step = 30;

export function Activity() {
  const { data, error, reload } = useLoaded(loadActivity);
  const [shown, setShown] = useState(step);

  return (
    <section className="settings-section">
      <h2>Activity</h2>
      {error != null && <LoadFailed message={error} retry={reload} />}
      {data != null && (
        <>
          {window.endocare.online == null && <p className={data.intact ? 'quiet' : 'broken'}>
            {data.intact ? 'The record is intact: no entry has been changed or removed.' : 'The record is not intact: an entry was changed or removed outside EndoCare. Tell whoever looks after this computer.'}
          </p>}
          {data.entries.length === 0 && <p className="quiet">Nothing has happened yet.</p>}
          <ol className="activity">
            {data.entries.slice(0, shown).map((entry, index) => {
              const name = entry.caseId == null ? undefined : data.names.get(entry.caseId);
              return (
                // eslint-disable-next-line react/no-array-index-key -- entries have no id and the list is never reordered
                <li key={index}>
                  <span className="quiet time">{day(entry.at)}, {timeOfDay(entry.at)}</span>
                  <span className="truncate" title={name}>{actionWords(entry.action)}{name != null && <span className="quiet"> · {name}</span>}</span>
                  <span className="quiet truncate">{entry.who}</span>
                </li>
              );
            })}
          </ol>
          {data.entries.length > shown && <Button onClick={() => setShown(shown + step * 4)}>Show earlier activity</Button>}
        </>
      )}
    </section>
  );
}
