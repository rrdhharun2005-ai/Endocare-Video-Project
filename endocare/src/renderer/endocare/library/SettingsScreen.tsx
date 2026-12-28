import { useState } from 'react';

import type { Settings } from '../../../common/endocare/types.ts';
import { Page } from '../ui/Page.tsx';
import { Activity } from './Activity.tsx';
import { Channels } from './Channels.tsx';
import { Storage } from './Storage.tsx';
import { Team } from './Team.tsx';
import './library.css';

export function SettingsScreen({ settings }: { settings: Settings }) {
  /** Counts saved changes, so the activity list is read again */
  const [changes, setChanges] = useState(0);
  return (
    <div className="library narrow">
      <Page title="Settings">
        <Channels initial={settings.departments} onSaved={() => setChanges((value) => value + 1)} />
        {window.endocare.online == null ? <Storage root={settings.storageRoot} /> : <Team online={window.endocare.online} onChanged={() => setChanges((value) => value + 1)} />}
        <Activity key={`${settings.storageRoot} ${changes}`} />
      </Page>
    </div>
  );
}
