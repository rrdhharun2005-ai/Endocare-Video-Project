import { useEffect } from 'react';

import type { Me } from '../common/endocare/saved.ts';
import { App } from '../renderer/endocare/App.tsx';
import { ToastProvider, useToaster } from '../renderer/endocare/ui/toast.tsx';
import { createBridge } from './bridge.ts';
import '../renderer/endocare/app.css';

function Recovery({ recover }: { recover: () => Promise<number> }) {
  const { say } = useToaster();
  useEffect(() => {
    async function run() {
      try {
        if (await recover() > 0) say('A recording that hadn’t finished saving is now in its case.');
      } catch (error) {
        say(error instanceof Error ? error.message : 'An earlier recording couldn’t be saved yet.');
      }
    }
    run();
  }, [recover, say]);
  return null;
}

/** Loaded only once someone is in, so the pages before that stay light. */
export function workspace(me: Me, onSignedOut: () => void) {
  const { bridge, recover } = createBridge(me, onSignedOut);
  Object.assign(globalThis, { endocare: bridge });
  return <ToastProvider><App /><Recovery recover={recover} /></ToastProvider>;
}
