// @vitest-environment node
// Runs against a real Postgres, never the live one: DATABASE_URL=<app role on a throwaway Neon branch>
import { randomUUID } from 'node:crypto';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
// eslint-disable-next-line import-js/no-extraneous-dependencies
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
// eslint-disable-next-line import-js/no-extraneous-dependencies
import { neon } from '@neondatabase/serverless';

import type { SavedWorkspace } from '../common/endocare/saved.ts';
import type { CaseFile } from '../common/endocare/types.ts';
import handler from './api.ts';

const url = process.env['DATABASE_URL'];
const server = createServer(handler);
let address = '';

const now = () => new Date().toISOString();
const department = () => ({ id: randomUUID(), name: 'Endoscopy', channels: [{ id: randomUUID(), name: 'Scope', device: 'simulated:1' }, { id: randomUUID(), name: 'Room', device: null }] });

function makeCase({ id, name, channels }: ReturnType<typeof department>): CaseFile {
  const track = { id: randomUUID(), channelId: channels[0]!.id, channelName: 'Scope', file: 'track.mp4', playbackFile: null, offset: 0, duration: 89.123456, width: 640, height: 360, fps: 30, codec: 'h264', bytes: 5_000_000_000, sha256: '0'.repeat(64), source: 'imported' as const };
  return {
    version: 1,
id: randomUUID(),
patient: { hospitalNumber: 'DEMO-1', name: 'O\'Brien "é" 测试', age: null, sex: 'Other' },
department: { id, name },
procedure: '',
doctor: '',
createdAt: now(),
    tracks: [track],
    cuts: [{ id: randomUUID(), in: 1.5, out: 2.25, by: 'user', acceptedBy: 'Demo', createdAt: now(), restoredAt: null }],
    stills: [{ id: randomUUID(), trackId: track.id, t: 3, file: 'still.jpg', createdAt: now(), removedAt: null }],
    exports: [],
idle: { status: 'suggested', in: 70, out: 89, reason: 'Blank' },
  };
}

async function call(method: string, path: string, body?: unknown, cookie = '', type = 'application/json') {
  const response = await fetch(`${address}/api/${path}`, { method, headers: { cookie, ...(body !== undefined && { 'Content-Type': type }) }, ...(body !== undefined && { body: typeof body === 'string' ? body : JSON.stringify(body) }) });
  return { status: response.status, cookie: response.headers.get('set-cookie')?.split(';', 1)[0] ?? '', setCookie: response.headers.get('set-cookie'), body: await response.json() };
}

async function newWorkspace() {
  const own = department();
  const { cookie } = await call('PUT', 'departments', { revision: 0, departments: [own] });
  return { own, cookie };
}

const save = (cookie: string, file: CaseFile, revision: number, samples = {}) => call('PUT', 'case', { revision, case: file, samples, action: 'case.edit' }, cookie);
const load = async (cookie: string) => (await call('GET', 'workspace', undefined, cookie)).body as SavedWorkspace;

describe.skipIf(url == null)('saved cases', { timeout: 30_000 }, () => {
  beforeAll(async () => {
    await new Promise<void>((resolve) => { server.listen(0, '127.0.0.1', resolve); });
    address = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });
  afterAll(() => { server.close(); });

  it('gives a new visitor nothing and leaves nothing behind', async () => {
    await expect(call('GET', 'workspace')).resolves.toMatchObject({ status: 200, body: null, setCookie: null });
  });

  it('gives back exactly what was saved', async () => {
    const { own, cookie } = await newWorkspace();
    const file = makeCase(own);
    await expect(save(cookie, file, 0, { [file.tracks[0]!.id]: 2 })).resolves.toMatchObject({ status: 200, body: { revision: 1 } });
    const saved = await load(cookie);
    expect(saved.departments).toStrictEqual([own]);
    expect(saved.cases).toStrictEqual([{ revision: 1, samples: { [file.tracks[0]!.id]: 2 }, case: file }]);
    expect(saved.audit.map(({ action }) => action)).toStrictEqual(['settings.departments', 'case.edit']);
  });

  it('keeps the cookie away from scripts and other sites', async () => {
    const { setCookie } = await call('PUT', 'departments', { revision: 0, departments: [department()] });
    expect(setCookie).toMatch(/^__Host-endocare=[\w-]{43}; Path=\/; Max-Age=\d+; HttpOnly; Secure; SameSite=Strict$/u);
  });

  it('never shows or changes another browser\'s cases', async () => {
    const [a, b] = await Promise.all([newWorkspace(), newWorkspace()]);
    const file = makeCase(a.own);
    await save(a.cookie, file, 0);
    expect((await load(b.cookie)).cases).toStrictEqual([]);
    await expect(save(b.cookie, { ...file, doctor: 'Someone else' }, 1)).resolves.toMatchObject({ status: 409 });
    expect((await load(a.cookie)).cases[0]!.case).toStrictEqual(file);
  });

  it('lets only one of two changes made at once through', async () => {
    const { own, cookie } = await newWorkspace();
    const file = makeCase(own);
    await save(cookie, file, 0);
    const answers = await Promise.all(['One', 'Two'].map((doctor) => save(cookie, { ...file, doctor }, 1)));
    expect(answers.map(({ status }) => status).toSorted()).toStrictEqual([200, 409]);
  });

  it('keeps recordings, cut times and rows as they were first written', async () => {
    const { own, cookie } = await newWorkspace();
    const file = makeCase(own);
    await save(cookie, file, 0);
    const restoredAt = now();
    const changed = structuredClone(file);
    Object.assign(changed.tracks[0]!, { sha256: 'f'.repeat(64), offset: 2 });
    Object.assign(changed.cuts[0]!, { in: 0, restoredAt });
    changed.stills = [];
    await save(cookie, changed, 1);
    const [{ case: saved }] = (await load(cookie)).cases as [SavedWorkspace['cases'][number]];
    expect(saved.tracks).toStrictEqual([{ ...file.tracks[0]!, offset: 2 }]);
    expect(saved.cuts).toStrictEqual([{ ...file.cuts[0]!, restoredAt }]);
    expect(saved.stills).toStrictEqual(file.stills);
  });

  it('keeps a case whose department was removed', async () => {
    const { own, cookie } = await newWorkspace();
    await save(cookie, makeCase(own), 0);
    const other = department();
    await expect(call('PUT', 'departments', { revision: 1, departments: [other] }, cookie)).resolves.toMatchObject({ body: { revision: 2 } });
    const saved = await load(cookie);
    expect(saved.departments).toStrictEqual([other]);
    expect(saved.cases).toHaveLength(1);
  });

  it('turns away what it should', async () => {
    const { own, cookie } = await newWorkspace();
    const file = makeCase(own);
    await expect(save('', file, 0)).resolves.toMatchObject({ status: 401 });
    await expect(save(`__Host-endocare=${'a'.repeat(43)}`, file, 0)).resolves.toMatchObject({ status: 401 });
    await expect(save(cookie, { ...file, patient: { ...file.patient, hospitalNumber: '../x' } }, 0)).resolves.toMatchObject({ status: 400 });
    await expect(call('PUT', 'case', '{', cookie)).resolves.toMatchObject({ status: 400 });
    await expect(call('PUT', 'case', '{}', cookie, 'text/plain')).resolves.toMatchObject({ status: 415 });
    await expect(call('PUT', 'case', 'x'.repeat(1_100_000), cookie)).resolves.toMatchObject({ status: 413 });
    await expect(call('DELETE', 'workspace', undefined, cookie)).resolves.toMatchObject({ status: 404 });
    await expect(call('PUT', 'departments', { revision: 0, departments: [own] }, cookie)).resolves.toMatchObject({ status: 409 });
    expect((await load(cookie)).cases).toStrictEqual([]);
  });

  it('gives the API\'s own database role no way around the rules', async () => {
    const { own, cookie } = await newWorkspace();
    await save(cookie, makeCase(own), 0);
    const sql = neon(url!);
    await expect(sql`select * from cases`).resolves.toStrictEqual([]);
    await expect(sql`select * from workspaces`).resolves.toStrictEqual([]);
    await expect(sql`delete from cases`).rejects.toMatchObject({ code: '42501' });
    await expect(sql`update audit_events set action = 'a.b'`).rejects.toMatchObject({ code: '42501' });
    await expect(sql`select rolsuper or rolbypassrls as unbound from pg_roles where rolname = current_user`).resolves.toStrictEqual([{ unbound: false }]);
  });
});
