import type { FormEvent } from 'react';
import { useCallback, useState } from 'react';
import { LuX } from 'react-icons/lu';

import type { OnlineApi, Person } from '../../../common/endocare/types.ts';
import { Button, Dialog, Field, IconButton, Input, Select } from '../ui/controls.tsx';
import { useToaster } from '../ui/toast.tsx';
import { LoadFailed } from './parts.tsx';
import { useLoaded } from './useLoaded.ts';

const blank = { name: '', email: '', role: 'staff' as Person['role'] };

/** Who shares this organisation's cases. Only in the online app. */
export function Team({ online, onChanged }: { online: OnlineApi, onChanged: () => void }) {
  const { data: people = [], error, reload } = useLoaded(useCallback(() => online.listStaff(), [online]));
  const { say, attempt } = useToaster();
  const [form, setForm] = useState(blank);
  const [leaving, setLeaving] = useState<Person | null>(null);
  const [busy, setBusy] = useState(false);
  const admin = online.me.role === 'admin';

  async function run(work: Promise<void>, done: string) {
    setBusy(true);
    const worked = await attempt(work.then(() => true));
    setBusy(false);
    if (worked !== true) return false;
    say(done);
    reload();
    onChanged();
    return true;
  }

  async function add(event: FormEvent) {
    event.preventDefault();
    if (await run(online.addStaff({ ...form, name: form.name.trim(), email: form.email.trim() }), `${form.name.trim()} can now join`)) setForm(blank);
  }

  async function remove() {
    if (leaving != null && await run(online.removeStaff(leaving.id), `${leaving.name} no longer has access`)) setLeaving(null);
  }

  return (
    <section className="settings-section">
      <h2>People in {online.teamName}</h2>
      <p className="quiet">Everyone here can see and change all of the organisation’s cases.</p>
      {error != null && <LoadFailed message={error} retry={reload} />}
      <ul className="people">
        {people.map((person) => (
          <li key={person.id}>
            <div className="case-cell">
              <span className="truncate">{person.name}</span>
              <span className="quiet truncate selectable">{person.email}</span>
            </div>
            <span className="quiet">{person.invited ? 'Invited' : person.role === 'admin' && 'Admin'}</span>
            {admin && person.id !== online.me.id && <IconButton label={`Remove ${person.name}`} icon={LuX} onClick={() => setLeaving(person)} />}
          </li>
        ))}
      </ul>
      {admin && (
        <form className="add-person" onSubmit={add}>
          <Field label="Name">{(props) => <Input {...props} required maxLength={120} value={form.name} onChange={(event) => setForm({ ...form, name: event.target.value })} />}</Field>
          <Field label="Email">{(props) => <Input {...props} required type="email" maxLength={254} value={form.email} onChange={(event) => setForm({ ...form, email: event.target.value })} />}</Field>
          <Field label="Role">
            {(props) => (
              <Select {...props} value={form.role} onChange={(event) => setForm({ ...form, role: event.target.value as Person['role'] })}>
                <option value="staff">Staff</option>
                <option value="admin">Admin</option>
              </Select>
            )}
          </Field>
          <Button type="submit" disabled={busy}>Add person</Button>
        </form>
      )}
      <p className="quiet small">{admin ? 'No email is sent. Tell them to register or sign in with that address, then they can join.' : 'Only an admin can add or remove people.'}</p>
      <Dialog
        open={leaving != null}
        onClose={() => setLeaving(null)}
        title={`Remove ${leaving?.name ?? ''}?`}
        description="They are signed out and lose access to the cases straight away. What they recorded stays."
        footer={(
          <>
            <Button onClick={() => setLeaving(null)}>Cancel</Button>
            <Button kind="primary" disabled={busy} onClick={remove}>Remove</Button>
          </>
        )}
      />
    </section>
  );
}
