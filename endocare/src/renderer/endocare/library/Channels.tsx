import { useCallback, useEffect, useRef, useState } from 'react';
import { LuChevronDown, LuChevronUp, LuGripVertical, LuPlus, LuX } from 'react-icons/lu';

import { departmentsSchema } from '../../../common/endocare/schemas.ts';
import type { Channel, Department } from '../../../common/endocare/types.ts';
import { Button, Field, IconButton, Input, Select } from '../ui/controls.tsx';
import { useToaster } from '../ui/toast.tsx';
import { deviceLabel, move } from './logic.ts';
import { Procedures } from './Procedures.tsx';
import { useLoaded } from './useLoaded.ts';

const listDevices = () => window.endocare.listDevices();
const maxChannels = 16;

const nameError = (name: string, message: string) => {
  if (name.trim() === '') return message;
  return departmentsSchema.element.shape.name.safeParse(name).error?.issues[0]?.message ?? null;
};

/** The departments as edited here. Every valid change is saved at once, in order. */
function useDepartments(initial: Department[], onSaved: () => void) {
  const [departments, setDepartments] = useState(initial);
  const [saved, setSaved] = useState(false);
  const latestRef = useRef(initial);
  const storedRef = useRef(JSON.stringify(initial));
  const queueRef = useRef<Promise<void>>(Promise.resolve());
  const { say } = useToaster();

  const edit = useCallback((next: Department[]) => {
    latestRef.current = next;
    setDepartments(next);
    setSaved(false);
  }, []);

  const save = useCallback((next: Department[] = latestRef.current) => {
    edit(next);
    const checked = departmentsSchema.safeParse(next);
    if (!checked.success) return;
    const text = JSON.stringify(checked.data);
    if (text === storedRef.current) return;
    storedRef.current = text;
    async function write(wanted: Department[]) {
      try {
        const settings = await window.endocare.saveDepartments(wanted);
        if (latestRef.current === next) setSaved(true);
        storedRef.current = JSON.stringify(settings.departments);
        onSaved();
      } catch (error) {
        const settings = await window.endocare.getSettings();
        storedRef.current = JSON.stringify(settings.departments);
        edit(settings.departments);
        say(error instanceof Error ? error.message : 'That change couldn’t be saved.');
      }
    }
    const { data } = checked;
    queueRef.current = queueRef.current.then(() => write(data));
  }, [edit, onSaved, say]);

  return { departments, latestRef, saved, edit, save };
}

export function Channels({ initial, onSaved }: { initial: Department[], onSaved: () => void }) {
  const { departments, latestRef, saved, edit, save } = useDepartments(initial, onSaved);
  const [chosenId, setChosenId] = useState(initial[0]?.id);
  const { data: devices = [], reload } = useLoaded(listDevices);
  const [dragged, setDragged] = useState<string | null>(null);
  /** An element to focus once it has been drawn or moved */
  const focusRef = useRef<string | null>(null);
  const { say } = useToaster();

  // A camera plugged in while the app is open shows up on the way back to the window.
  useEffect(() => {
    window.addEventListener('focus', reload);
    return () => window.removeEventListener('focus', reload);
  }, [reload]);

  useEffect(() => {
    if (focusRef.current == null) return;
    const element = document.querySelector<HTMLElement>(focusRef.current);
    focusRef.current = null;
    element?.focus();
    if (element instanceof HTMLInputElement) element.select();
  });

  const department = departments.find(({ id }) => id === chosenId) ?? departments[0];
  if (department == null) return null;

  const change = (patch: Partial<Department>) => latestRef.current.map((item) => (item.id === department.id ? { ...item, ...patch } : item));
  const changeChannel = (channelId: string, patch: Partial<Channel>) => change({ channels: department.channels.map((channel) => (channel.id === channelId ? { ...channel, ...patch } : channel)) });

  function reorder(from: number, to: number, button?: 'up' | 'down') {
    const channel = department!.channels[from];
    if (channel == null || to < 0 || to >= department!.channels.length) return;
    if (button != null) focusRef.current = `[data-channel="${channel.id}"] .${button}`;
    save(change({ channels: move(department!.channels, from, to) }));
  }

  function addChannel() {
    const id = crypto.randomUUID();
    focusRef.current = `[data-channel="${id}"] input`;
    save(change({ channels: [...department!.channels, { id, name: `Channel ${department!.channels.length + 1}`, device: null }] }));
  }

  function removeChannel(channel: Channel, index: number) {
    const departmentId = department!.id;
    const { procedures } = department!;
    save(change({ channels: department!.channels.filter(({ id }) => id !== channel.id), procedures: procedures?.map((item) => ({ ...item, channelIds: item.channelIds.filter((id) => id !== channel.id) })) }));
    say(`${channel.name.trim() || 'Channel'} removed. Its old recordings are untouched.`, {
      label: 'Undo',
      run: () => save(latestRef.current.map((item) => (item.id === departmentId ? { ...item, channels: item.channels.toSpliced(index, 0, channel), procedures } : item))),
    });
  }

  function addDepartment() {
    const id = crypto.randomUUID();
    focusRef.current = '.department-name input';
    setChosenId(id);
    save([...latestRef.current, { id, name: 'New department', channels: [], ...(window.endocare.online != null && { procedures: [] }) }]);
  }

  function removeDepartment() {
    const removed = department!;
    const index = latestRef.current.indexOf(removed);
    setChosenId(undefined);
    save(latestRef.current.filter(({ id }) => id !== removed.id));
    say(`${removed.name.trim() || 'Department'} removed. Its cases and recordings are untouched.`, {
      label: 'Undo',
      run: () => {
        setChosenId(removed.id);
        save(latestRef.current.toSpliced(index, 0, removed));
      },
    });
  }

  const valid = departmentsSchema.safeParse(departments).success;
  const inputName = (channel: Channel) => department.channels.find((other) => other.id !== channel.id && other.device != null && other.device === channel.device)?.name;

  return (
    <section className="settings-section">
      <div className="section-head">
        <h2>Departments and channels</h2>
        <span className="small quiet" role="status">{saved && 'Saved'}{!valid && 'Not saved yet'}</span>
      </div>

      <div className="department-picker">
        <Select aria-label="Department" value={department.id} onChange={(event) => setChosenId(event.target.value)}>
          {departments.map(({ id, name }) => <option key={id} value={id}>{name.trim() || 'Unnamed department'}</option>)}
        </Select>
        <Button kind="plain" icon={LuPlus} onClick={addDepartment}>Add department</Button>
      </div>

      <div className="department-name">
        <Field label="Department name" error={nameError(department.name, 'Name the department')}>
          {(props) => <Input {...props} maxLength={60} value={department.name} onChange={(event) => edit(change({ name: event.target.value }))} onBlur={() => save()} onKeyDown={(event) => { if (event.key === 'Enter') save(); }} />}
        </Field>
      </div>

      {department.channels.length === 0
        ? <p className="quiet">No channels yet. Add one for each monitor, scope or camera you want to record.</p>
        : (
          <div className="channels">
            <div className="channel-head field-label" aria-hidden="true"><span /><span>Channel</span><span>Input</span></div>
            <ul>
              {department.channels.map((channel, index) => {
                const error = nameError(channel.name, 'Name every channel');
                const shared = inputName(channel);
                const label = channel.name.trim() || `channel ${index + 1}`;
                const missing = channel.device != null && devices.length > 0 && devices.every(({ id }) => id !== channel.device);
                return (
                  <li
                    key={channel.id}
                    data-channel={channel.id}
                    className={dragged === channel.id ? 'channel dragged' : 'channel'}
                    onDragOver={(event) => { if (dragged != null) event.preventDefault(); }}
                    onDrop={(event) => { event.preventDefault(); reorder(department.channels.findIndex(({ id }) => id === dragged), index); }}
                  >
                    {/* Pointer only: the arrow buttons do the same from the keyboard */}
                    <span
                      className="grip"
                      aria-hidden="true"
                      draggable
                      onDragStart={(event) => { setDragged(channel.id); event.dataTransfer.setData('text/plain', channel.id); event.dataTransfer.setDragImage(event.currentTarget.parentElement!, 12, 17); }}
                      onDragEnd={() => setDragged(null)}
                    >
                      <LuGripVertical />
                    </span>
                    <div>
                      <Input aria-label={`Name of ${label}`} aria-invalid={error != null} maxLength={60} value={channel.name} onChange={(event) => edit(changeChannel(channel.id, { name: event.target.value }))} onBlur={() => save()} onKeyDown={(event) => { if (event.key === 'Enter') save(); }} />
                      {error != null && <p className="field-error" role="alert">{error}</p>}
                    </div>
                    <div>
                      <Select aria-label={`Input for ${label}`} value={channel.device ?? ''} onChange={(event) => save(changeChannel(channel.id, { device: event.target.value || null }))}>
                        <option value="">No input chosen</option>
                        {devices.map((device) => <option key={device.id} value={device.id}>{deviceLabel(device)}</option>)}
                        {missing && <option value={channel.device!}>Not connected</option>}
                      </Select>
                      {shared != null && <p className="small quiet">Same input as {shared}</p>}
                    </div>
                    <div className="channel-actions">
                      <IconButton className="up" label={`Move ${label} up`} icon={LuChevronUp} aria-disabled={index === 0} onClick={() => reorder(index, index - 1, 'up')} />
                      <IconButton className="down" label={`Move ${label} down`} icon={LuChevronDown} aria-disabled={index === department.channels.length - 1} onClick={() => reorder(index, index + 1, 'down')} />
                      <IconButton label={`Remove ${label}`} icon={LuX} onClick={() => removeChannel(channel, index)} />
                    </div>
                  </li>
                );
              })}
            </ul>
          </div>
        )}

      <div className="channels-foot">
        {department.channels.length < maxChannels
          ? <Button icon={LuPlus} onClick={addChannel}>Add channel</Button>
          : <span className="quiet">A department holds up to {maxChannels} channels.</span>}
        {departments.length > 1 && <Button kind="plain" onClick={removeDepartment}>Remove department</Button>}
      </div>
      {department.procedures != null && <Procedures department={department} edit={(procedures) => edit(change({ procedures }))} save={(procedures) => save(procedures == null ? undefined : change({ procedures }))} />}
      <p className="quiet small">Removing a channel or department never touches recordings already made.</p>
    </section>
  );
}
