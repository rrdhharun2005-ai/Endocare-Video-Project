import { LuPlus, LuX } from 'react-icons/lu';

import type { Department, Procedure } from '../../../common/endocare/types.ts';
import { Button, IconButton, Input } from '../ui/controls.tsx';

/** What the department does, and which channels each of those records. Part of the department, so it is saved with it. */
export function Procedures({ department, edit, save }: { department: Department, edit: (procedures: Procedure[]) => void, save: (procedures?: Procedure[]) => void }) {
  const procedures = department.procedures ?? [];
  const patch = (id: string, change: Partial<Procedure>) => procedures.map((item) => (item.id === id ? { ...item, ...change } : item));

  return (
    <div className="procedures">
      <h3>Procedures</h3>
      <p className="quiet">{procedures.length === 0 ? 'Add the procedures this department does, and choose which channels each one records.' : 'A procedure with no channels ticked records all of them.'}</p>
      <ul>
        {procedures.map((procedure, index) => {
          const label = procedure.name.trim() || `procedure ${index + 1}`;
          return (
            <li key={procedure.id}>
              <div className="procedure-name">
                <Input aria-label={`Name of ${label}`} aria-invalid={procedure.name.trim() === ''} maxLength={200} value={procedure.name} onChange={(event) => edit(patch(procedure.id, { name: event.target.value }))} onBlur={() => save()} onKeyDown={(event) => { if (event.key === 'Enter') save(); }} />
                <IconButton label={`Remove ${label}`} icon={LuX} onClick={() => save(procedures.filter(({ id }) => id !== procedure.id))} />
              </div>
              {procedure.name.trim() === '' && <p className="field-error" role="alert">Name every procedure</p>}
              <div className="procedure-channels" role="group" aria-label={`Channels for ${label}`}>
                {department.channels.map(({ id, name }) => (
                  <label key={id} htmlFor={`${procedure.id}-${id}`}>
                    <input id={`${procedure.id}-${id}`} type="checkbox" checked={procedure.channelIds.includes(id)} onChange={(event) => save(patch(procedure.id, { channelIds: event.target.checked ? [...procedure.channelIds, id] : procedure.channelIds.filter((other) => other !== id) }))} />
                    <span className="truncate">{name}</span>
                  </label>
                ))}
              </div>
            </li>
          );
        })}
      </ul>
      <Button icon={LuPlus} onClick={() => save([...procedures, { id: crypto.randomUUID(), name: `Procedure ${procedures.length + 1}`, channelIds: [] }])}>Add procedure</Button>
    </div>
  );
}
