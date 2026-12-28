import type { FormEvent } from 'react';
import { useState } from 'react';
import { LuBuilding2, LuLayoutGrid } from 'react-icons/lu';

import type { Newcomer } from '../common/endocare/saved.ts';
import { Button } from '../renderer/endocare/ui/controls.tsx';
import { call } from './call.ts';
import { Door, IconField } from './Login.tsx';

/** Signed in, but not yet part of an organisation: join one that invited them, or start their own. */
export function Welcome({ me, onDone }: { me: Newcomer, onDone: () => Promise<void> }) {
  const [form, setForm] = useState({ team: '', department: '' });
  const [failure, setFailure] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function attempt(work: () => Promise<unknown>) {
    setBusy(true);
    setFailure(null);
    try {
      await work();
      await onDone();
    } catch (error) {
      setFailure(error instanceof Error ? error.message : 'Something went wrong.');
      setBusy(false);
    }
  }

  function submit(event: FormEvent) {
    event.preventDefault();
    if (!busy) attempt(() => call('createTeam', form));
  }

  return (
    <Door>
      <h1>Welcome, {me.newcomer}</h1>
      {me.invites.length > 0 && (
        <section className="door-invites">
          <p className="quiet">You are invited to join:</p>
          <ul>
            {me.invites.map(({ id, name }) => (
              <li key={id}>
                <span className="truncate">{name}</span>
                <Button disabled={busy} onClick={() => attempt(() => call('joinTeam', { id }))}>Join</Button>
              </li>
            ))}
          </ul>
          <p className="quiet small">Everyone in an organisation can see all of its cases. Join only one you know.</p>
          <div className="door-or"><span>or start your own</span></div>
        </section>
      )}
      {me.invites.length === 0 && <p className="quiet">Set up your organisation. If a colleague already uses EndoCare, ask them to add you instead.</p>}
      <form onSubmit={submit}>
        <IconField label="Organisation" icon={LuBuilding2} required placeholder="Enter its name" maxLength={80} autoComplete="organization" value={form.team} onChange={(event) => setForm({ ...form, team: event.target.value })} />
        <IconField label="First department" icon={LuLayoutGrid} required placeholder="Enter a department" maxLength={60} value={form.department} onChange={(event) => setForm({ ...form, department: event.target.value })} />
        {failure != null && <p className="door-failure" role="alert">{failure}</p>}
        <Button kind="primary" type="submit" disabled={busy} aria-busy={busy}>Start</Button>
      </form>
      <p className="door-foot"><button type="button" className="door-link" disabled={busy} onClick={() => attempt(() => call('signOut', {}))}>Sign out</button></p>
    </Door>
  );
}
