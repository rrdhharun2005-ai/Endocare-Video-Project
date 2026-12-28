// @vitest-environment node
// Runs against a real Postgres, never the live one: DATABASE_URL=<app role on a throwaway Neon branch>
// Neon Auth is played by a small stand-in, because a test can't read the codes it mails.
import { randomUUID } from 'node:crypto';
import type { Server } from 'node:http';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
// eslint-disable-next-line import-js/no-extraneous-dependencies
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
// eslint-disable-next-line import-js/no-extraneous-dependencies
import { neon } from '@neondatabase/serverless';

import type { Me, Newcomer, SavedCase } from '../common/endocare/saved.ts';
import type { CaseFile, Person } from '../common/endocare/types.ts';
import handler from './api.ts';

const url = process.env['DATABASE_URL'];
const goodCode = '123456';
const password = 'correct horse battery';
const accounts = new Map<string, { password: string, name: string, verified: boolean }>();

const standIn = createServer(async (request, response) => {
  const chunks: Buffer[] = [];
  for await (const chunk of request as AsyncIterable<Buffer>) chunks.push(chunk);
  const text = Buffer.concat(chunks).toString();
  const body = (text === '' ? {} : JSON.parse(text)) as Record<string, string>;
  const { pathname, searchParams } = new URL(request.url!, 'http://localhost');
  const email = body['email']?.toLowerCase() ?? '';
  const account = accounts.get(email);
  const reply = (status: number, value: object, headers = {}) => { response.writeHead(status, { 'Content-Type': 'application/json', ...headers }).end(JSON.stringify(value)); };
  const user = (address: string) => ({ user: { email: address, name: accounts.get(address)!.name, emailVerified: accounts.get(address)!.verified } });
  if (pathname === '/sign-up/email') {
    if (account != null) reply(422, { code: 'USER_ALREADY_EXISTS' });
    else { accounts.set(email, { password: body['password']!, name: body['name']!, verified: false }); reply(200, user(email)); }
  } else if (pathname === '/sign-in/email') {
    if (account?.password !== body['password']) reply(401, { code: 'INVALID_EMAIL_OR_PASSWORD' });
    else if (account!.verified) reply(200, user(email));
    else reply(403, { code: 'EMAIL_NOT_VERIFIED' });
  } else if (pathname === '/email-otp/verify-email' || pathname === '/email-otp/reset-password') {
    if (account == null || body['otp'] !== goodCode) reply(400, { code: 'INVALID_OTP' });
    else {
      account.verified = true;
      if (body['password'] != null) account.password = body['password'];
      reply(200, user(email));
    }
  } else if (pathname === '/sign-in/social') {
    reply(200, { url: 'https://accounts.google.test/', redirect: true }, { 'Set-Cookie': '__Secure-neon-auth.session_challenge=proof%2Fof; Path=/' });
  } else if (pathname === '/get-session') {
    const known = request.headers.cookie === '__Secure-neon-auth.session_challenge=proof%2Fof' ? searchParams.get('neon_auth_session_verifier') : null;
    if (known == null) reply(200, {});
    else reply(200, user(known));
  } else reply(200, { success: true });
});

const server = createServer(handler);
let address = '';
const listen = (one: Server) => new Promise<string>((resolve) => { one.listen(0, '127.0.0.1', () => resolve(`http://127.0.0.1:${(one.address() as AddressInfo).port}`)); });

let visitor = 0;
async function call(name: string, body: unknown = {}, cookie = '', { method = 'POST', type = 'application/json', from = '' } = {}) {
  visitor += 1;
  const response = await fetch(`${address}/api/${name}`, { method, redirect: 'manual', headers: { cookie, 'Content-Type': type, 'x-real-ip': from || `test-${process.pid}-${visitor}` }, ...(method === 'POST' && { body: typeof body === 'string' ? body : JSON.stringify(body) }) });
  const text = await response.text();
  return { status: response.status, location: response.headers.get('location'), setCookies: response.headers.getSetCookie(), cookie: response.headers.getSetCookie()[0]?.split(';', 1)[0] ?? '', body: (text === '' ? null : JSON.parse(text)) as unknown };
}

const newEmail = () => `${randomUUID()}@example.com`;

async function register(email = newEmail()) {
  await call('register', { name: 'Test Person', email, password });
  const { cookie, status } = await call('verify', { email, code: goodCode, password });
  return { email, cookie, status };
}

async function newTeam(team = 'Test organisation') {
  const person = await register();
  await call('createTeam', { team, department: 'First' }, person.cookie);
  return { ...person, me: (await call('me', {}, person.cookie)).body as Me };
}

const now = () => new Date().toISOString();
function makeCase({ departments: [department] }: Me, channelId: string): CaseFile {
  const track = { id: randomUUID(), channelId, channelName: 'Scope', file: 'track.mp4', playbackFile: null, offset: 0, duration: 89.123456, width: 640, height: 360, fps: 30, codec: 'h264', bytes: 5_000_000_000, sha256: '0'.repeat(64), source: 'imported' as const };
  return {
    version: 1,
    id: randomUUID(),
    patient: { hospitalNumber: 'T-1', name: 'O\'Brien "é" 测试', age: null, sex: 'Other' },
    department: { id: department!.id, name: department!.name },
    procedure: '',
    doctor: '',
    createdAt: now(),
    tracks: [track],
    cuts: [{ id: randomUUID(), in: 1.5, out: 2.25, by: 'user', acceptedBy: 'Somebody else', createdAt: now(), restoredAt: null }],
    stills: [{ id: randomUUID(), trackId: track.id, t: 3, file: 'still.jpg', createdAt: now(), removedAt: null }],
    exports: [{ id: randomUUID(), mode: 'exact', createdAt: now(), files: ['a.mp4'] }],
    idle: { status: 'suggested', in: 70, out: 89, reason: 'Blank' },
  };
}

async function teamWithCase() {
  const team = await newTeam();
  const [department] = team.me.departments;
  const channel = { id: randomUUID(), name: 'Scope', device: null };
  const spare = { id: randomUUID(), name: 'Spare', device: null };
  const procedure = { id: randomUUID(), name: 'Something', channelIds: [channel.id] };
  const saved = await call('saveDepartments', { revision: team.me.revision, departments: [{ ...department, channels: [channel, spare], procedures: [procedure] }] }, team.cookie);
  expect(saved.status).toBe(200);
  const file = makeCase(team.me, channel.id);
  const made = await call('saveCase', { revision: 0, case: file, action: 'case.create' }, team.cookie);
  expect(made).toMatchObject({ status: 200, body: { revision: 1 } });
  return { ...team, file, saved: made.body as SavedCase, channel, procedure };
}

describe.skipIf(url == null)('online api', { timeout: 60_000 }, () => {
  beforeAll(async () => {
    process.env['AUTH_URL'] = await listen(standIn);
    Object.assign(process.env, { SITE_URL: 'https://app.test/', STORAGE_URL: 'https://storage.test', STORAGE_REGION: 'ap-southeast-1', STORAGE_KEY_ID: 'key', STORAGE_SECRET: 'secret' });
    address = await listen(server);
  });
  afterAll(() => { server.close(); standIn.close(); });

  it('lets nobody in without an account', async () => {
    await expect(call('me')).resolves.toMatchObject({ status: 200, body: null });
    for (const name of ['listCases', 'listStaff', 'listTrash']) await expect(call(name)).resolves.toMatchObject({ status: 401 }); // eslint-disable-line no-await-in-loop
    await expect(call('listCases', {}, `__Host-endocare=${'x'.repeat(43)}`)).resolves.toMatchObject({ status: 401 });
  });

  it('registers someone, who confirms the address and starts an organisation', async () => {
    const email = newEmail();
    await expect(call('register', { name: 'Test Person', email, password })).resolves.toMatchObject({ status: 200, cookie: '' });
    await expect(call('signIn', { email, password })).resolves.toMatchObject({ body: { confirm: true }, cookie: '' });
    await expect(call('verify', { email, code: '000000', password })).resolves.toMatchObject({ status: 400, cookie: '' });
    const { cookie, setCookies } = await call('verify', { email, code: goodCode, password });
    expect(setCookies[0]).toMatch(/^__Host-endocare=[\w-]{43}; Path=\/; Max-Age=43200; HttpOnly; Secure; SameSite=Strict$/u);
    await expect(call('me', {}, cookie)).resolves.toMatchObject({ body: { newcomer: 'Test Person', invites: [] } });
    await expect(call('listCases', {}, cookie)).resolves.toMatchObject({ status: 401 });
    await call('createTeam', { team: 'New place', department: 'Ward' }, cookie);
    await expect(call('me', {}, cookie)).resolves.toMatchObject({ body: { team: { name: 'New place' }, staff: { email, role: 'admin' }, departments: [{ name: 'Ward', channels: [], procedures: [] }] } });
    await expect(call('createTeam', { team: 'Second', department: 'Ward' }, cookie)).resolves.toMatchObject({ status: 400 });
  });

  it('does not say whether an address has an account', async () => {
    const { email } = await register();
    const known = await call('register', { name: 'X', email, password });
    const fresh = await call('register', { name: 'X', email: newEmail(), password });
    expect([known.status, known.body]).toStrictEqual([fresh.status, fresh.body]);
    const [a, b] = await Promise.all([call('forgot', { email }), call('forgot', { email: newEmail() })]);
    expect([a.status, a.body]).toStrictEqual([b.status, b.body]);
  });

  it('never wakes up a password a stranger chose for the address', async () => {
    const email = newEmail();
    await call('register', { name: 'Stranger', email, password: 'the stranger knows it' });
    await call('register', { name: 'Owner', email, password });
    await expect(call('verify', { email, code: goodCode, password })).resolves.toMatchObject({ status: 400, cookie: '' });
    // The owner signs in with Google, which marks the address as verified
    accounts.get(email)!.verified = true;
    await expect(call('signIn', { email, password: 'the stranger knows it' })).resolves.toMatchObject({ status: 400, cookie: '' });
    await expect(call('reset', { email, code: goodCode, password })).resolves.toMatchObject({ status: 200 });
    await expect(call('signIn', { email, password })).resolves.toMatchObject({ status: 200, body: { confirm: false } });
  });

  it('signs every browser out when the password is reset', async () => {
    const { email, cookie } = await newTeam();
    await expect(call('reset', { email, code: '000000', password: 'another long one' })).resolves.toMatchObject({ status: 400 });
    await expect(call('listCases', {}, cookie)).resolves.toMatchObject({ status: 200 });
    await call('reset', { email, code: goodCode, password: 'another long one' });
    await expect(call('listCases', {}, cookie)).resolves.toMatchObject({ status: 401 });
    await expect(call('signIn', { email, password })).resolves.toMatchObject({ status: 400 });
  });

  it('signs in with Google only in the browser that asked', async () => {
    const { email } = await newTeam();
    const start = await call('google', undefined, '', { method: 'GET' });
    expect(start).toMatchObject({ status: 302, location: 'https://accounts.google.test/' });
    expect(start.setCookies[0]).toMatch(/^__Host-endocare-google=proof%2Fof; .*HttpOnly; Secure; SameSite=Lax$/u);
    const back = `google/done?neon_auth_session_verifier=${encodeURIComponent(email)}`;
    await expect(call(back, undefined, '', { method: 'GET' })).resolves.toMatchObject({ location: 'https://app.test/sign-in?google=failed' });
    const done = await call(back, undefined, start.cookie, { method: 'GET' });
    expect(done).toMatchObject({ status: 302, location: 'https://app.test/' });
    await expect(call('me', {}, done.cookie)).resolves.toMatchObject({ body: { staff: { email } } });
  });

  it('gives back exactly what was saved, in the name of who saved it', async () => {
    const { cookie, file, saved, channel, procedure } = await teamWithCase();
    expect(saved.case).toStrictEqual({ ...file, createdAt: expect.any(String), cuts: [{ ...file.cuts[0], acceptedBy: 'Test Person', createdAt: expect.any(String) }], stills: [{ ...file.stills[0], createdAt: expect.any(String) }], exports: [{ ...file.exports[0], createdAt: expect.any(String) }] });
    expect(Object.keys(saved.links)).toHaveLength(3);
    await expect(call('me', {}, cookie)).resolves.toMatchObject({ body: { departments: [{ channels: [{ id: channel.id }, { name: 'Spare' }], procedures: [procedure] }] } });
    await expect(call('listCases', {}, cookie)).resolves.toMatchObject({ body: { cases: [{ id: file.id, trackCount: 1, stillCount: 1, trashCount: 1 }] } });
    await expect(call('listTrash', {}, cookie)).resolves.toMatchObject({ body: { entries: [{ caseId: file.id, item: { kind: 'cut' } }] } });
  });

  it('refuses a change made on an old copy, also when two arrive at once', async () => {
    const { cookie, saved } = await teamWithCase();
    const change = (doctor: string) => call('saveCase', { revision: 1, case: { ...saved.case, doctor }, action: 'case.edit' }, cookie);
    const statuses = (await Promise.all([change('A'), change('B')])).map(({ status }) => status).toSorted((a, b) => a - b);
    expect(statuses).toStrictEqual([200, 409]);
  });

  it('never lets a recording be rewritten', async () => {
    const { cookie, saved, file } = await teamWithCase();
    const [track] = saved.case.tracks;
    const forged = { ...saved.case, tracks: [{ ...track!, sha256: 'f'.repeat(64), offset: 2 }] };
    await expect(call('saveCase', { revision: 1, case: forged, action: 'case.edit' }, cookie)).resolves.toMatchObject({ body: { case: { tracks: [{ sha256: '0'.repeat(64), offset: 2 }] } } });
    await expect(call('upload', { caseId: file.id, kind: 'track', id: track!.id, type: 'video/mp4', bytes: 1 }, cookie)).resolves.toMatchObject({ status: 404 });
    await expect(call('upload', { caseId: file.id, kind: 'track', id: randomUUID(), type: 'video/mp4', bytes: 1 }, cookie)).resolves.toMatchObject({ status: 200 });
  });

  it('keeps organisations apart', async () => {
    const [ours, theirs] = await Promise.all([teamWithCase(), teamWithCase()]);
    await expect(call('getCase', { id: ours.file.id }, theirs.cookie)).resolves.toMatchObject({ status: 404 });
    await expect(call('saveCase', { revision: 1, case: ours.saved.case, action: 'case.edit' }, theirs.cookie)).resolves.toMatchObject({ status: 409 });
    await expect(call('upload', { caseId: ours.file.id, kind: 'track', id: randomUUID(), type: 'video/mp4', bytes: 1 }, theirs.cookie)).resolves.toMatchObject({ status: 404 });
    await expect(call('noteCheck', { id: ours.file.id }, theirs.cookie)).resolves.toMatchObject({ status: 404 });
    await expect(call('listAudit', { id: ours.file.id }, theirs.cookie)).resolves.toMatchObject({ body: [] });
    await call('removeStaff', { id: ours.me.staff.id }, theirs.cookie);
    await expect(call('listCases', {}, ours.cookie)).resolves.toMatchObject({ status: 200, body: { cases: [{ id: ours.file.id }] } });
  });

  it('lets an invited colleague choose to join, and shuts them out once removed', async () => {
    const admin = await teamWithCase();
    const guest = await register();
    await expect(call('addStaff', { email: guest.email.toUpperCase(), name: 'Guest', role: 'staff' }, admin.cookie)).resolves.toMatchObject({ status: 200 });
    await expect(call('listCases', {}, guest.cookie)).resolves.toMatchObject({ status: 401 });
    const stranger = await register();
    await expect(call('joinTeam', { id: admin.me.team.id }, stranger.cookie)).resolves.toMatchObject({ status: 404 });
    const { body } = await call('me', {}, guest.cookie);
    expect((body as Newcomer).invites).toStrictEqual([admin.me.team]);
    await call('joinTeam', { id: admin.me.team.id }, guest.cookie);
    await expect(call('listCases', {}, guest.cookie)).resolves.toMatchObject({ body: { cases: [{ id: admin.file.id }] } });
    await expect(call('addStaff', { email: newEmail(), name: 'X', role: 'admin' }, guest.cookie)).resolves.toMatchObject({ status: 403 });
    await expect(call('removeStaff', { id: admin.me.staff.id }, admin.cookie)).resolves.toMatchObject({ status: 400 });
    const people = (await call('listStaff', {}, admin.cookie)).body as Person[];
    await call('removeStaff', { id: people.find(({ email }) => email === guest.email)!.id }, admin.cookie);
    await expect(call('listCases', {}, guest.cookie)).resolves.toMatchObject({ status: 401 });
    const again = await call('signIn', { email: guest.email, password });
    await expect(call('createTeam', { team: 'Their own', department: 'Ward' }, again.cookie)).resolves.toMatchObject({ status: 200 });
  });

  it('slows down guessing', async () => {
    const email = newEmail();
    const tries = await Promise.all(Array.from({ length: 14 }, () => call('signIn', { email, password: 'a wrong guess' }, '', { from: `guesser-${email}` })));
    expect(tries.filter(({ status }) => status === 429)).toHaveLength(4);
    // From anywhere else the address still works
    await expect(call('signIn', { email, password: 'a wrong guess' })).resolves.toMatchObject({ status: 400 });
  });

  it('takes everyone along when they choose on one of two devices', async () => {
    const { email, cookie } = await register();
    const other = (await call('signIn', { email, password })).cookie;
    await call('createTeam', { team: 'Once', department: 'Ward' }, cookie);
    await expect(call('me', {}, other)).resolves.toMatchObject({ body: { team: { name: 'Once' } } });
    await expect(call('createTeam', { team: 'Twice', department: 'Ward' }, other)).resolves.toMatchObject({ status: 400 });
  });

  it('keeps an admin when two remove each other at once', async () => {
    const one = await newTeam();
    const two = await register();
    await call('addStaff', { email: two.email, name: 'Two', role: 'admin' }, one.cookie);
    await call('joinTeam', { id: one.me.team.id }, two.cookie);
    const { staff } = (await call('me', {}, two.cookie)).body as Me;
    const statuses = (await Promise.all([call('removeStaff', { id: staff.id }, one.cookie), call('removeStaff', { id: one.me.staff.id }, two.cookie)])).map(({ status }) => status);
    expect(statuses.filter((status) => status === 200)).toHaveLength(1);
  });

  it('lets a file be sent once, at the size asked for, within the space of the team', async () => {
    const { cookie, file } = await teamWithCase();
    const ask = (id: string, bytes: number) => call('upload', { caseId: file.id, kind: 'track', id, type: 'video/mp4', bytes }, cookie);
    const id = randomUUID();
    const { url: signed } = (await ask(id, 5)).body as { url: string };
    expect(new URL(signed).searchParams.get('X-Amz-SignedHeaders')).toBe('content-length;host;if-none-match');
    const big = 5 * 1024 ** 3;
    const statuses = (await Promise.all(Array.from({ length: 11 }, () => ask(randomUUID(), big)))).map(({ status }) => status);
    expect(statuses.filter((status) => status === 200)).toHaveLength(9);
    // Asking again for the same file doesn't count twice
    await expect(ask(id, 5)).resolves.toMatchObject({ status: 200 });
  });

  it('refuses an activity nobody can do', async () => {
    const { cookie, saved } = await teamWithCase();
    await expect(call('saveCase', { revision: 1, case: saved.case, action: 'staff.signin' }, cookie)).resolves.toMatchObject({ status: 400 });
  });

  it('signs out', async () => {
    const { cookie } = await newTeam();
    await call('signOut', {}, cookie);
    await expect(call('me', {}, cookie)).resolves.toMatchObject({ body: null });
  });

  it('refuses what is malformed', async () => {
    const { cookie } = await newTeam();
    await expect(call('nothing', {}, cookie)).resolves.toMatchObject({ status: 404 });
    await expect(call('constructor', {}, cookie)).resolves.toMatchObject({ status: 404 });
    await expect(call('me', '{', cookie)).resolves.toMatchObject({ status: 400 });
    await expect(call('me', '{}', cookie, { type: 'text/plain' })).resolves.toMatchObject({ status: 415 });
    await expect(call('getCase', { id: '\' or 1=1' }, cookie)).resolves.toMatchObject({ status: 400 });
    await expect(call('saveDepartments', { revision: 0, departments: [] }, cookie)).resolves.toMatchObject({ status: 400 });
  });

  it('gives the API\'s own role no way around the rules', async () => {
    const sql = neon(url!);
    for (const table of ['sessions', 'proven_passwords', 'sign_in_attempts']) await expect(sql.query(`select * from ${table}`)).rejects.toThrow(/permission denied/u); // eslint-disable-line no-await-in-loop
    await expect(sql.query('select * from cases')).resolves.toStrictEqual([]);
    await expect(sql.query('delete from cases')).rejects.toThrow(/permission denied/u);
    await expect(sql.query('delete from audit_events')).rejects.toThrow(/permission denied/u);
    await expect(sql.query('update tracks set sha256 = \'\'')).rejects.toThrow(/permission denied/u);
  });
});
