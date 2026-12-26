import { startWelcome } from './welcome/welcome.ts';

const page = document.documentElement;
const viewport = document.querySelector<HTMLMetaElement>('meta[name="viewport"]')!;
const player = startWelcome();
let workspace: Promise<unknown> | null = null;

async function open() {
  const { addSampleCases, bridge } = await import('./bridge.ts');
  Object.assign(globalThis, { endocare: bridge });
  await addSampleCases();
  await import('../renderer/endocare/main.tsx');
}

// Loaded once and kept, so going back to the welcome page loses nothing
const load = () => {
  workspace ??= open().catch((error: unknown) => { workspace = null; throw error; });
  return workspace;
};

function busy(on: boolean) {
  for (const link of document.querySelectorAll('.enter')) {
    link.setAttribute('aria-busy', String(on));
    link.textContent = on ? 'Opening' : 'Enter the workspace';
  }
}

async function show() {
  if (globalThis.location.hash === '#workspace') {
    busy(true);
    try {
      await load();
    } catch {
      delete page.dataset['view'];
      globalThis.history.replaceState(null, '', globalThis.location.pathname);
      busy(false);
      for (const link of document.querySelectorAll('.enter')) link.textContent = 'Could not open. Try again';
      return;
    }
    busy(false);
    // Someone may have gone back while it was loading
    if (globalThis.location.hash !== '#workspace') return;
  }
  const inside = globalThis.location.hash === '#workspace';
  if (inside) player.pause(); else player.resume();
  const swap = () => {
    if (inside) page.dataset['view'] = 'workspace'; else delete page.dataset['view'];
    // The app's smallest window is 960 wide. Phones zoom out to fit it.
    viewport.content = inside ? 'width=960' : 'width=device-width';
    document.title = inside ? 'EndoCare demo' : 'EndoCare: every theatre monitor, one recording';
  };
  const changes = inside !== (page.dataset['view'] === 'workspace');
  if (changes && 'startViewTransition' in document && !matchMedia('(prefers-reduced-motion: reduce)').matches) document.startViewTransition(swap);
  else swap();
}

for (const link of document.querySelectorAll('.enter')) {
  link.addEventListener('pointerenter', () => { load().catch(() => null); }, { once: true });
}
globalThis.addEventListener('hashchange', show);
await show();
