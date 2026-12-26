import { useCallback } from 'react';

import { Button } from '../ui/controls.tsx';
import { size } from '../ui/format.ts';
import { useToaster } from '../ui/toast.tsx';
import { useLoaded } from './useLoaded.ts';

export function Storage({ root }: { root: string }) {
  // eslint-disable-next-line react-hooks/exhaustive-deps -- free space belongs to the folder, so read it again when that changes
  const readInfo = useCallback(() => window.endocare.getInfo(), [root]);
  const { data: info } = useLoaded(readInfo);
  const { say, attempt } = useToaster();

  async function change() {
    const settings = await attempt(window.endocare.chooseStorageRoot());
    if (settings != null && settings.storageRoot !== root) say('Recordings will now be kept in the new folder');
  }

  return (
    <section className="settings-section">
      <h2>Storage</h2>
      <div className="storage">
        <div className="case-cell">
          <span className="folder selectable">{root}</span>
          <span className="quiet">{info == null ? ' ' : `${size(info.freeBytes)} free`}</span>
        </div>
        <Button onClick={change}>Change folder</Button>
      </div>
      <p className="quiet small">Changing the folder doesn’t move anything. Cases in the old folder stay there, and show again if you switch back.</p>
    </section>
  );
}
