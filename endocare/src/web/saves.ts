// Saves the demo's cases through its API. On GitHub Pages there is no API, so nothing is saved there.
import type { SaveCase, Saved, SavedWorkspace, SaveDepartments } from '../common/endocare/saved.ts';
import type { CaseFile, Department } from '../common/endocare/types.ts';

export const saves = import.meta.env['VITE_SAVES'] === 'yes';

/** The revision each case was last seen at. A case missing here has never been saved. */
const revisions = new Map<string, number>();
let settingsRevision = 0;

async function send<T>(path: string, init?: RequestInit): Promise<T> {
  let response: Response;
  try {
    response = await fetch(`/api/${path}`, { ...init, signal: AbortSignal.timeout(20_000) });
  } catch {
    throw new Error('Could not save or load. Check the connection and try again.');
  }
  const body = await response.json().catch(() => null) as (T & { error?: string }) | null;
  if (!response.ok) throw new Error(body?.error ?? 'Could not reach the saved cases. Try again in a moment.');
  return body as T;
}

const put = (path: string, body: SaveCase | SaveDepartments) => send<Saved>(path, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });

export async function loadWorkspace() {
  const workspace = await send<SavedWorkspace | null>('workspace');
  if (workspace == null) return null;
  settingsRevision = workspace.revision;
  for (const saved of workspace.cases) revisions.set(saved.case.id, saved.revision);
  return workspace;
}

export const isNewWorkspace = () => settingsRevision === 0;

export async function saveDepartments(departments: Department[]) {
  const saved = await put('departments', { revision: settingsRevision, departments });
  settingsRevision = saved.revision;
}

export const isSaved = (caseId: string) => revisions.has(caseId);

export async function saveCase(file: CaseFile, action: string, samples: Record<string, number>) {
  const saved = await put('case', { revision: revisions.get(file.id) ?? 0, case: file, samples, action });
  revisions.set(file.id, saved.revision);
}
