import { createRoot } from 'react-dom/client';

import { Button, Empty } from '../renderer/endocare/ui/controls.tsx';
import { Asked } from './Asked.tsx';
import { call } from './call.ts';
import { Home } from './Home.tsx';
import { Login } from './Login.tsx';
import { Welcome } from './Welcome.tsx';
import '../renderer/endocare/theme.css';
import '../renderer/endocare/ui/ui.css';
import './online.css';

const root = createRoot(document.querySelector('#root')!);
const at = (page: RegExp) => page.test(globalThis.location.pathname);
// Signing out loads the page again, so nothing of one person's cases is left in it for the next
const leave = () => globalThis.location.assign('/');

async function open() {
  if (at(/^\/what-the-doctor-asked-for\/?$/u)) {
    root.render(<Asked />);
    return;
  }
  try {
    const me = await call('me', {});
    if (me == null) {
      root.render(at(/^\/(?:sign-in|register)\/?$/u) ? <Login onDone={open} /> : <Home />);
      return;
    }
    globalThis.history.replaceState(null, '', '/');
    if ('newcomer' in me) {
      root.render(<Welcome me={me} onDone={open} />);
      return;
    }
    const { workspace } = await import('./Workspace.tsx');
    document.documentElement.classList.remove('outside');
    // The screens need 960. Smaller ones zoom out to fit.
    if (globalThis.screen.width < 960) document.querySelector<HTMLMetaElement>('meta[name="viewport"]')!.content = 'width=960';
    root.render(workspace(me, leave));
  } catch (error) {
    root.render(<Empty title="EndoCare couldn’t open" actions={<Button onClick={open}>Try again</Button>}>{(error as Error).message}</Empty>);
  }
}

open();
