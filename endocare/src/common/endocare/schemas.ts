// Checks on everything that crosses from the window into the main process, and on case.json when it is read back.
import { z } from 'zod';

import type { CaseFile, EndoCareApi, Settings } from './types.ts';

// Zod otherwise probes for eval, which the page's security policy blocks and reports.
z.config({ jitless: true });

const id = z.uuid();
const seconds = z.number().finite().min(0).max(7 * 24 * 3600);
// eslint-disable-next-line no-control-regex
const line = (max: number) => z.string().trim().max(max).regex(/^[^\u{0}-\u{1F}\u{7F}\u{202A}-\u{202E}\u{2066}-\u{2069}]*$/u, 'Remove the hidden characters');
const isoTime = z.iso.datetime();
const reservedOnWindows = /^(?:con|prn|aux|nul|com\d|lpt\d)(?:\.|$)/iu;

/** A bare file name we could have written ourselves. Never a path. */
const fileName = z.string().min(1).max(120).regex(/^[\w-][\w .-]*\.[A-Za-z0-9]{2,4}$/u).refine((name) => !name.includes('..') && !reservedOnWindows.test(name));

/** Hospital numbers name folders, so only characters that are safe in one. */
export const hospitalNumber = z.string().trim().min(1, 'Enter the hospital number').max(40, 'That number is too long')
  .regex(/^[A-Za-z0-9](?:[A-Za-z0-9_-]*[A-Za-z0-9])?$/u, 'Use letters, digits, - and _ only')
  .refine((value) => !reservedOnWindows.test(value), 'Windows reserves that name');

export const patientSchema = z.strictObject({
  hospitalNumber,
  name: line(120).min(1, 'Enter the patient\'s name'),
  age: z.number().int().min(0).max(130).nullable(),
  sex: z.enum(['F', 'M', 'Other']).nullable(),
});

const channelSchema = z.strictObject({
  id,
  name: line(60).min(1, 'Name every channel'),
  device: line(500).min(1).nullable(),
});

export const departmentSchema = z.strictObject({
  id,
  name: line(60).min(1, 'Name the department'),
  channels: z.array(channelSchema).max(16, 'At most 16 channels'),
  procedures: z.array(z.strictObject({ id, name: line(200).min(1, 'Name every procedure'), channelIds: z.array(id).max(16) })).max(300, 'At most 300 procedures').optional(),
}).refine(({ channels, procedures = [] }) => {
  const known = new Set(channels.map((channel) => channel.id));
  return procedures.every(({ channelIds }) => channelIds.every((channelId) => known.has(channelId)));
}, 'A procedure uses a channel that is gone');

export const departmentsSchema = z.array(departmentSchema).min(1).max(50).refine((departments) => {
  const ids = departments.flatMap((department) => [department.id, ...department.channels.map((channel) => channel.id), ...(department.procedures ?? []).map((procedure) => procedure.id)]);
  return new Set(ids).size === ids.length;
}, 'Two channels share an id');

export const settingsSchema = z.strictObject({
  storageRoot: z.string().min(1).max(500),
  departments: departmentsSchema,
  idle: z.strictObject({ minSeconds: z.number().min(5).max(3600), marginSeconds: z.number().min(0).max(120) }),
}) satisfies z.ZodType<Settings>;

const trackSchema = z.strictObject({
  id,
  channelId: id,
  channelName: line(60),
  file: fileName,
  playbackFile: fileName.nullable(),
  offset: seconds,
  duration: seconds,
  width: z.number().int().min(0).max(16384),
  height: z.number().int().min(0).max(16384),
  fps: z.number().min(0).max(1000),
  codec: line(40),
  bytes: z.number().int().min(0),
  sha256: z.string().regex(/^[0-9a-f]{64}$/u),
  source: z.enum(['recorded', 'imported']),
});

const cutSchema = z.strictObject({
  id,
  in: seconds,
  out: seconds,
  by: z.enum(['user', 'idle']),
  acceptedBy: line(120),
  createdAt: isoTime,
  restoredAt: isoTime.nullable(),
}).refine((cut) => cut.out > cut.in, 'A cut must end after it starts');

const stillSchema = z.strictObject({ id, trackId: id, t: seconds, file: fileName, createdAt: isoTime, removedAt: isoTime.nullable() });

export const caseSchema = z.strictObject({
  version: z.literal(1),
  id,
  patient: patientSchema,
  department: z.strictObject({ id, name: line(60) }),
  procedure: line(200),
  doctor: line(120),
  createdAt: isoTime,
  tracks: z.array(trackSchema).max(500),
  cuts: z.array(cutSchema).max(5000),
  stills: z.array(stillSchema).max(20_000),
  exports: z.array(z.strictObject({ id, mode: z.enum(['fast', 'exact']), createdAt: isoTime, files: z.array(fileName).max(500) })).max(5000),
  idle: z.strictObject({
    status: z.enum(['unchecked', 'none', 'suggested', 'accepted', 'dismissed']),
    in: seconds.nullable(),
    out: seconds.nullable(),
    reason: line(200).nullable(),
  }),
}) satisfies z.ZodType<CaseFile>;

const trackIds = z.array(id).min(1, 'Choose at least one channel').max(500);

/** Arguments of every method, in order. A method missing here can't be called. */
export const argumentSchemas = {
  getInfo: z.tuple([]),
  getSettings: z.tuple([]),
  saveDepartments: z.tuple([departmentsSchema]),
  chooseStorageRoot: z.tuple([]),
  listCases: z.tuple([]),
  createCase: z.tuple([z.strictObject({ patient: patientSchema, departmentId: id, procedure: line(200), doctor: line(120) })]),
  getCase: z.tuple([id]),
  updatePatient: z.tuple([id, z.strictObject({ patient: patientSchema, procedure: line(200), doctor: line(120) })]),
  revealCase: z.tuple([id]),
  pickVideos: z.tuple([]),
  importVideos: z.tuple([id, id, z.array(z.strictObject({ token: id, channelId: id })).min(1).max(100)]),
  setTrackOffset: z.tuple([id, id, seconds]),
  addCut: z.tuple([id, z.strictObject({ in: seconds, out: seconds }).refine((cut) => cut.out - cut.in >= 0.04, 'That part is too short to cut')]),
  restoreCut: z.tuple([id, id]),
  trashCutAgain: z.tuple([id, id]),
  listTrash: z.tuple([]),
  takeStills: z.tuple([id, seconds, trackIds]),
  removeStill: z.tuple([id, id]),
  restoreStill: z.tuple([id, id]),
  findIdleEnd: z.tuple([id, id]),
  answerIdle: z.tuple([id, z.enum(['accept', 'dismiss'])]),
  exportCase: z.tuple([id, id, z.strictObject({ mode: z.enum(['fast', 'exact']), trackIds })]),
  revealExport: z.tuple([id, id]),
  cancelJob: z.tuple([id]),
  verifyCase: z.tuple([id, id]),
  listAudit: z.tuple([id.nullable()]),
  listDevices: z.tuple([]),
  startRecording: z.tuple([id]),
  markStill: z.tuple([]),
  stopRecording: z.tuple([]),
} satisfies { [K in keyof EndoCareApi]: z.ZodType<Parameters<EndoCareApi[K]>> };

/** Paths the preload resolved from a real drop */
export const droppedPathsSchema = z.array(z.string().min(1).max(4096)).min(1).max(100);
