// What the online demo and its API say to each other.
import { z } from 'zod';

import { caseSchema, departmentsSchema } from './schemas.ts';
import type { CaseFile, Department } from './types.ts';

const revision = z.number().int().min(0).max(2_000_000_000);

/** Which of the demo's own videos a track plays, by track id. A track missing here is a video kept in the browser. */
const samples = z.record(z.uuid(), z.number().int().min(0).max(3));

export const saveDepartmentsSchema = z.strictObject({ revision, departments: departmentsSchema });
export const saveCaseSchema = z.strictObject({
  revision,
  case: caseSchema.refine((file) => file.exports.length === 0, 'Export works in the installed app'),
  samples,
  action: z.string().max(40).regex(/^[a-z]+\.[a-z]+$/u),
});

export type SaveDepartments = z.infer<typeof saveDepartmentsSchema>;
export type SaveCase = z.infer<typeof saveCaseSchema>;
export interface Saved { revision: number }
export interface SavedWorkspace {
  revision: number
  departments: Department[]
  cases: { revision: number, samples: Record<string, number>, case: CaseFile }[]
  audit: { at: string, action: string, caseId: string | null }[]
}
