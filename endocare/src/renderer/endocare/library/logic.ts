import type { CaptureDevice, CaseSummary, TrashEntry } from '../../../common/endocare/types.ts';
import { day } from '../ui/format.ts';

const fold = (text: string) => text.normalize('NFD').replaceAll(/\p{Mn}/gu, '').toLowerCase();

/** Every word of the query must appear somewhere in the fields, ignoring case and accents. */
export function matches(query: string, fields: string[]) {
  const haystack = fold(fields.join(' '));
  return fold(query).split(/\s+/u).every((word) => haystack.includes(word));
}

export const filterCases = (cases: CaseSummary[], query: string, departmentId: string) => cases.filter((item) => (
  (departmentId === '' || item.departmentId === departmentId)
  && matches(query, [item.patient.name, item.patient.hospitalNumber, item.procedure, item.doctor])
));

export const newestFirst = (cases: CaseSummary[]) => cases.toSorted((a, b) => b.createdAt.localeCompare(a.createdAt));

/** Cases already newest first, split under "Today", "Yesterday" and dates. */
export function byDay(cases: CaseSummary[]) {
  const groups: { label: string, cases: CaseSummary[] }[] = [];
  for (const item of cases) {
    const label = day(item.createdAt);
    const last = groups.at(-1);
    if (last?.label === label) last.cases.push(item);
    else groups.push({ label, cases: [item] });
  }
  return groups;
}

/** Departments to filter by: the ones in settings, then any removed ones that cases still belong to. */
export function departmentChoices(departments: { id: string, name: string }[], cases: CaseSummary[]) {
  const names = new Map(cases.map((item) => [item.departmentId, item.departmentName]));
  for (const { id, name } of departments) names.set(id, name);
  return [...names].map(([id, name]) => ({ id, name }));
}

/** Newest first. Windows folder names ignore case, so hospital numbers do too. */
export function earlierCases(cases: CaseSummary[], hospitalNumber: string) {
  const wanted = hospitalNumber.trim().toLowerCase();
  return wanted === '' ? [] : newestFirst(cases.filter((item) => item.patient.hospitalNumber.toLowerCase() === wanted));
}

export const sameName = (a: string, b: string) => fold(a).trim().replaceAll(/\s+/gu, ' ') === fold(b).trim().replaceAll(/\s+/gu, ' ');

/** An age written down earlier, moved on by the whole years since. */
export const ageNow = (age: number, writtenAt: string, now = new Date()) => (
  age + Math.max(0, Math.floor((now.getTime() - new Date(writtenAt).getTime()) / (365.25 * 86_400_000)))
);

/** Distinct earlier entries, most recently used first. */
export function recent(cases: CaseSummary[], field: 'procedure' | 'doctor') {
  const seen = new Map<string, string>();
  for (const item of newestFirst(cases)) {
    const value = item[field].trim();
    if (value !== '' && !seen.has(value.toLowerCase())) seen.set(value.toLowerCase(), value);
  }
  return seen.values().take(20).toArray();
}

/** When the thing went to the trash */
export const trashedAt = ({ item }: TrashEntry) => (item.kind === 'cut' ? item.cut.createdAt : item.still.removedAt ?? item.still.createdAt);

/** One group per case, the most recently trimmed case first, its parts in the order they happen in the recording. */
export function groupTrash(entries: TrashEntry[], query: string) {
  const groups = new Map<string, TrashEntry[]>();
  const latest = entries.toSorted((a, b) => trashedAt(b).localeCompare(trashedAt(a)));
  for (const entry of latest) {
    if (!matches(query, [entry.patient.name, entry.patient.hospitalNumber])) continue;
    const group = groups.get(entry.caseId);
    if (group == null) groups.set(entry.caseId, [entry]);
    else group.push(entry);
  }
  const position = ({ item }: TrashEntry) => (item.kind === 'cut' ? item.cut.in : item.still.t);
  return groups.values().map((group) => group.toSorted((a, b) => position(a) - position(b))).toArray();
}

const actions: Record<string, string> = {
  'record.start': 'Started recording',
  'record.stop': 'Stopped recording',
  'record.recover': 'Recovered an unfinished recording',
  'video.import': 'Added recordings',
  'video.offset': 'Lined up a recording',
  'cut.add': 'Cut a part',
  'cut.trash': 'Moved a part back to the trash',
  'cut.restore': 'Restored a part',
  'still.take': 'Took a picture',
  'still.trash': 'Moved a picture to the trash',
  'still.restore': 'Restored a picture',
  'idle.check': 'Looked for an idle ending',
  'idle.accept': 'Cut the idle ending',
  'idle.dismiss': 'Kept the idle ending',
  export: 'Exported',
  'case.create': 'Created a case',
  'case.edit': 'Edited case details',
  'case.verify': 'Checked the recordings',
  'case.export': 'Exported',
  'staff.signin': 'Signed in',
  'staff.add': 'Added someone to the team',
  'staff.remove': 'Removed someone from the team',
  'settings.departments': 'Changed departments and channels',
  'settings.storage': 'Changed the storage folder',
  'settings.reset': 'Replaced a damaged settings file',
};

export const actionWords = (action: string) => actions[action] ?? action;

export function deviceLabel({ id, name, simulated }: CaptureDevice) {
  return simulated ? `Test picture ${id.replace('simulated:', '')}` : name;
}

export function move<T>(items: T[], from: number, to: number) {
  if (to < 0 || to >= items.length || from === to) return items;
  const next = [...items];
  next.splice(to, 0, ...next.splice(from, 1));
  return next;
}
