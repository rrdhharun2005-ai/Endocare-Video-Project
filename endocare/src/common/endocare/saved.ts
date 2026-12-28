// What the online app and its API say to each other. Each call is a POST to /api/<name> with these arguments.
import { z } from 'zod';

import { caseSchema, departmentsSchema } from './schemas.ts';
import type { AuditEntry, CaseFile, CaseSummary, Department, Person, TrashEntry } from './types.ts';

const id = z.uuid();
const email = z.email('Enter an email address').max(254);
const personName = z.string().trim().min(1, 'Enter a name').max(120);
const code = z.string().regex(/^\d{6}$/u, 'Enter the 6 digits from the email');
const password = z.string().min(10, 'Use at least 10 characters').max(128, 'Use at most 128 characters');
const revision = z.number().int().min(0).max(2_000_000_000);
const action = z.enum(['case.create', 'case.edit', 'case.export', 'record.stop', 'video.import', 'video.offset', 'cut.add', 'cut.trash', 'cut.restore', 'still.take', 'still.trash', 'still.restore', 'idle.check', 'idle.accept', 'idle.dismiss']);
export type Action = z.infer<typeof action>;

export const maxUpload = 5 * 1024 ** 3;
export const mediaKinds = ['track', 'poster', 'still'] as const;
export type MediaKind = typeof mediaKinds[number];

export const callSchemas = {
  register: z.strictObject({ name: personName, email, password }),
  verify: z.strictObject({ email, code, password: z.string().min(1).max(128) }),
  resend: z.strictObject({ email }),
  signIn: z.strictObject({ email, password: z.string().min(1, 'Enter your password').max(128) }),
  forgot: z.strictObject({ email }),
  reset: z.strictObject({ email, code, password }),
  createTeam: z.strictObject({ team: z.string().trim().min(1, 'Enter the name of your organisation').max(80), department: z.string().trim().min(1, 'Name the department').max(60) }),
  joinTeam: z.strictObject({ id }),
  signOut: z.strictObject({}),
  me: z.strictObject({}),
  saveDepartments: z.strictObject({ revision, departments: departmentsSchema }),
  listCases: z.strictObject({}),
  getCase: z.strictObject({ id }),
  saveCase: z.strictObject({ revision, case: caseSchema, action }),
  noteCheck: z.strictObject({ id }),
  listTrash: z.strictObject({}),
  listAudit: z.strictObject({ id: id.nullable() }),
  listStaff: z.strictObject({}),
  addStaff: z.strictObject({ email, name: personName, role: z.enum(['admin', 'staff']) }),
  removeStaff: z.strictObject({ id }),
  upload: z.strictObject({ caseId: id, kind: z.enum(mediaKinds), id, type: z.string().max(100).regex(/^(?:video|image)\/[\w.+-]+$/u), bytes: z.number().int().min(1).max(maxUpload, 'Videos can be up to 5 GB') }),
};

export type Calls = { [K in keyof typeof callSchemas]: z.infer<typeof callSchemas[K]> };

/** Addresses that let this browser read the files for a few hours, by `${caseId}/${kind}/${id}` */
export type Links = Record<string, string>;

export interface SavedCase { revision: number, case: CaseFile, links: Links }
/** Signed in, but with no organisation yet */
export interface Newcomer { newcomer: string, invites: { id: string, name: string }[] }
export interface Me {
  team: { id: string, name: string }
  revision: number
  staff: Person
  departments: (Omit<Department, 'channels'> & { channels: { id: string, name: string }[] })[]
}

export interface Answers {
  register: null
  verify: null
  resend: null
  /** The address still has to be confirmed with the code that was just mailed */
  signIn: { confirm: boolean }
  forgot: null
  reset: null
  createTeam: null
  joinTeam: null
  signOut: null
  me: Me | Newcomer | null
  saveDepartments: null
  listCases: { cases: CaseSummary[], links: Links }
  getCase: SavedCase
  saveCase: SavedCase
  noteCheck: null
  listTrash: { entries: TrashEntry[], links: Links }
  listAudit: AuditEntry[]
  listStaff: Person[]
  addStaff: null
  removeStaff: null
  upload: { url: string }
}
