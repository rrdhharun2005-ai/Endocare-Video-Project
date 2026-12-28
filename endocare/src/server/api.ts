// The online app's API, one Vercel Function. A signed-in browser holds a random cookie, and only its hash is stored.
// What each person may see and change is decided in the database: see db/.
import { createHash, randomBytes } from 'node:crypto';
import type { IncomingMessage, ServerResponse } from 'node:http';
// Bundled into the function by buildVercel.ts, and not part of the installed app
/* eslint-disable import-js/no-extraneous-dependencies */
import { neon, NeonDbError } from '@neondatabase/serverless';
import { AwsClient } from 'aws4fetch';
/* eslint-enable import-js/no-extraneous-dependencies */

import type { Answers, Calls, Links, Me, Newcomer, SavedCase } from '../common/endocare/saved.ts';
import { callSchemas } from '../common/endocare/saved.ts';
import type { AuditEntry, CaseSummary, Person, TrashEntry } from '../common/endocare/types.ts';

const cookieName = '__Host-endocare';
const maxBytes = 4_000_000;
const readFor = 6 * 3600;
const writeFor = 3600;

class RefusalError extends Error {
  readonly status: number;

  constructor(status: number, message: string) {
    super(message);
    this.name = 'RefusalError';
    this.status = status;
  }
}

const tooOften = [429, 'That was a lot of tries. Wait 15 minutes, then try again.'] as const;
const wrongCode = [400, 'That code didn’t work. Check it, or ask for a new one.'] as const;
const leaked = [400, 'That password has appeared in a data leak. Choose another.'] as const;
const signedOut = [401, 'You are signed out. Sign in again.'] as const;
const refusals: Record<string, readonly [number, string]> = {
  EC401: signedOut,
  EC403: [403, 'Only an admin can change the team.'],
  EC404: [404, 'That case is no longer here.'],
  EC409: [409, 'Someone else just changed this. Reload the page to see it.'],
  EC410: [400, 'That person is already in an organisation.'],
  EC412: [404, 'That invitation is no longer open.'],
  EC411: [400, 'You can’t remove yourself. Ask another admin.'],
  EC413: [400, 'Your organisation has used its 50 GB. Nothing more can be uploaded.'],
  EC429: [400, 'The team is full.'],
};

function setting(name: 'DATABASE_URL' | 'AUTH_URL' | 'SITE_URL' | 'STORAGE_URL' | 'STORAGE_REGION' | 'STORAGE_KEY_ID' | 'STORAGE_SECRET') {
  const value = process.env[name];
  if (value == null || value === '') throw new Error(`${name} is not set`);
  return value;
}

/** Runs one query as the holder of the token. Row level security hides every other team. */
async function ask<T>(token: string, text: string, values: unknown[] = []): Promise<T> {
  const sql = neon(setting('DATABASE_URL'));
  const hash = createHash('sha256').update(token).digest('hex');
  const [, rows] = await sql.transaction([sql.query('select set_config(\'app.token_hash\', $1, true)', [hash]), sql.query(text, values)]);
  return rows?.[0]?.['value'] as T;
}

/** An address to read a file, or to send one of exactly this size once. The storage refuses to replace a file. */
async function link(key: string, seconds: number, sending: number | null = null) {
  const storage = new AwsClient({ accessKeyId: setting('STORAGE_KEY_ID'), secretAccessKey: setting('STORAGE_SECRET'), region: setting('STORAGE_REGION'), service: 's3' });
  const signed = await storage.sign(`${setting('STORAGE_URL')}/media/${key}?X-Amz-Expires=${seconds}`, sending == null ? { aws: { signQuery: true } } : { method: 'PUT', headers: { 'If-None-Match': '*', 'Content-Length': String(sending) }, aws: { signQuery: true, allHeaders: true } });
  return signed.url;
}

async function links(team: string, wanted: string[]): Promise<Links> {
  return Object.fromEntries(await Promise.all(wanted.map(async (key) => [key, await link(`${team}/${key}`, readFor)])));
}

const appOrigin = () => new URL(setting('SITE_URL')).origin;

interface AuthAnswer { ok: boolean, code: string, user: { email: string, name: string, verified: boolean } | null, cookies: string[], url: string | null }

/** Neon Auth keeps the passwords, mails the codes and talks to Google. A refusal comes back as `ok: false`. */
async function auth(path: string, { body, cookies }: { body?: object, cookies?: string }): Promise<AuthAnswer> {
  const response = await fetch(`${setting('AUTH_URL')}${path}`, {
    method: body == null ? 'GET' : 'POST',
    headers: { 'Content-Type': 'application/json', Origin: appOrigin(), ...(cookies != null && { Cookie: cookies }) },
    ...(body != null && { body: JSON.stringify(body) }),
    signal: AbortSignal.timeout(10_000),
  });
  if (response.status >= 500) throw new Error(`login service answered ${response.status}`);
  if (response.status === 429) throw new RefusalError(...tooOften);
  const answer = await response.json().catch(() => null) as { code?: string, url?: string, user?: { email?: string, name?: string, emailVerified?: boolean } } | null;
  const user = answer?.user;
  return {
    ok: response.ok,
    code: answer?.code ?? '',
    user: user?.email == null ? null : { email: user.email, name: user.name?.trim().slice(0, 120) || user.email.slice(0, 120), verified: user.emailVerified === true },
    cookies: response.headers.getSetCookie(),
    url: answer?.url ?? null,
  };
}

const cookie = (token: string, seconds: number) => `${cookieName}=${token}; Path=/; Max-Age=${seconds}; HttpOnly; Secure; SameSite=Strict`;

interface Caller { token: string, address: string, setCookie: (value: string) => void }

/** For one network address, and for all of them together: a stranger's wrong guesses must not shut the owner out */
const most = { mail: [5, 10], code: [10, 30], password: [10, 100] } as const;

/** Counts a try against the mailbox and against the network address it came from */
async function limit({ address }: Caller, kind: 'mail' | 'code' | 'password', email: string) {
  const mailbox = `${kind}:${email.toLowerCase()}`;
  const tries = [[`from:${address}`, 100], [`${mailbox}:${address}`, most[kind][0]], [mailbox, most[kind][1]]] as const;
  for (const [who, times] of tries) {
    // In this order, so that tries already refused for one address don't use up everyone's
    // eslint-disable-next-line no-await-in-loop
    if (!await ask<boolean>('', 'select may_try($1, $2) as value', [who, times])) throw new RefusalError(...tooOften);
  }
}

async function start(user: AuthAnswer['user'], setCookie: Caller['setCookie']) {
  if (user?.verified !== true) throw new Error('login service vouched for nobody');
  const token = randomBytes(32).toString('base64url');
  await ask(token, 'select open_session($1, $2) as value', [user.email, user.name]);
  setCookie(cookie(token, 12 * 3600));
}

async function withLinks(token: string, saved: Omit<SavedCase, 'links'> | null): Promise<SavedCase> {
  if (saved == null) throw new RefusalError(404, 'That case is no longer here.');
  const { id, tracks, stills } = saved.case;
  const team = await ask<string>(token, 'select current_workspace() as value');
  return { ...saved, links: await links(team, [...tracks.flatMap((track) => [`${id}/track/${track.id}`, `${id}/poster/${track.id}`]), ...stills.map((still) => `${id}/still/${still.id}`)]) };
}

/** Everything else needs someone who is signed in and on a team */
const open = new Set<keyof Calls>(['register', 'verify', 'resend', 'signIn', 'forgot', 'reset', 'me', 'createTeam', 'joinTeam', 'signOut']);

const calls: { [K in keyof Calls]: (input: Calls[K], caller: Caller) => Promise<Answers[K]> } = {
  // These answer the same whether or not the address has an account
  register: async ({ name, email, password }, caller) => {
    await limit(caller, 'mail', email);
    const { ok, code } = await auth('/sign-up/email', { body: { name, email, password } });
    if (code === 'PASSWORD_COMPROMISED') throw new RefusalError(...leaked);
    if (!ok && !code.startsWith('USER_ALREADY_EXISTS')) throw new RefusalError(400, 'That didn’t work. Check what you entered.');
    return null;
  },
  verify: async ({ email, code, password }, caller) => {
    await limit(caller, 'code', email);
    // Confirming the address must not wake up a password that somebody else chose for it
    const attempt = await auth('/sign-in/email', { body: { email, password } });
    if (attempt.code !== 'EMAIL_NOT_VERIFIED') throw new RefusalError(400, 'This address was registered earlier with another password. Use “Forgot password” to choose a new one.');
    const { ok, user } = await auth('/email-otp/verify-email', { body: { email, otp: code } });
    if (!ok) throw new RefusalError(...wrongCode);
    await ask('', 'select prove_password($1) as value', [email]);
    await start(user, caller.setCookie);
    return null;
  },
  resend: async ({ email }, caller) => {
    await limit(caller, 'mail', email);
    await auth('/email-otp/send-verification-otp', { body: { email, type: 'email-verification' } });
    return null;
  },
  signIn: async ({ email, password }, caller) => {
    await limit(caller, 'password', email);
    const { ok, code, user } = await auth('/sign-in/email', { body: { email, password } });
    if (code === 'EMAIL_NOT_VERIFIED') {
      await limit(caller, 'mail', email);
      await auth('/email-otp/send-verification-otp', { body: { email, type: 'email-verification' } });
      return { confirm: true };
    }
    if (!ok) throw new RefusalError(400, 'That email and password don’t match.');
    if (!await ask<boolean>('', 'select password_proven($1) as value', [email])) throw new RefusalError(400, 'Use “Forgot password” to choose a password for this address first.');
    await start(user, caller.setCookie);
    return { confirm: false };
  },
  forgot: async ({ email }, caller) => {
    await limit(caller, 'mail', email);
    await auth('/email-otp/request-password-reset', { body: { email } });
    return null;
  },
  reset: async ({ email, code, password }, caller) => {
    await limit(caller, 'code', email);
    const { ok, code: refusal } = await auth('/email-otp/reset-password', { body: { email, otp: code, password } });
    if (refusal === 'PASSWORD_COMPROMISED') throw new RefusalError(...leaked);
    if (!ok) throw new RefusalError(...wrongCode);
    await ask('', 'select prove_password($1) as value', [email]);
    // Whoever knew the old password is signed out here too
    await ask('', 'select close_sessions_of($1) as value', [email]);
    return null;
  },
  createTeam: async ({ team, department }, { token }) => {
    await ask(token, 'select create_team($1, $2) as value', [team, department]);
    return null;
  },
  joinTeam: async ({ id }, { token }) => {
    await ask(token, 'select join_team($1) as value', [id]);
    return null;
  },
  signOut: async (_, { token, setCookie }) => {
    await ask(token, 'select close_session() as value');
    setCookie(cookie('', 0));
    return null;
  },
  me: async (_, { token }) => {
    const me = await ask<Me | null>(token, 'select load_me() as value');
    return me ?? await ask<Newcomer | null>(token, 'select load_newcomer() as value') ?? null;
  },
  saveDepartments: async ({ revision, departments }, { token }) => {
    await ask(token, 'select save_departments($1, $2) as value', [revision, JSON.stringify(departments)]);
    return null;
  },
  listCases: async (_, { token }) => {
    const [cases, team] = await Promise.all([ask<CaseSummary[]>(token, 'select load_cases() as value'), ask<string>(token, 'select current_workspace() as value')]);
    return { cases, links: await links(team, cases.flatMap(({ id, posterTrackId }) => (posterTrackId == null ? [] : [`${id}/poster/${posterTrackId}`]))) };
  },
  getCase: async ({ id }, { token }) => withLinks(token, await ask(token, 'select load_case($1) as value', [id])),
  saveCase: async ({ revision, case: file, action }, { token }) => withLinks(token, await ask(token, 'select save_case($1, $2, $3) as value', [revision, JSON.stringify(file), action])),
  noteCheck: async ({ id }, { token }) => {
    await ask(token, 'select note($1, \'case.verify\') as value', [id]);
    return null;
  },
  listTrash: async (_, { token }) => {
    const [entries, team] = await Promise.all([ask<TrashEntry[]>(token, 'select load_trash() as value'), ask<string>(token, 'select current_workspace() as value')]);
    return { entries, links: await links(team, entries.flatMap(({ caseId, item }) => (item.kind === 'still' ? [`${caseId}/still/${item.still.id}`] : []))) };
  },
  listAudit: ({ id }, { token }) => ask<AuditEntry[]>(token, 'select load_audit($1) as value', [id]),
  listStaff: (_, { token }) => ask<Person[]>(token, 'select load_staff() as value'),
  addStaff: async ({ email, name, role }, { token }) => {
    await ask(token, 'select add_staff($1, $2, $3) as value', [email, name, role]);
    return null;
  },
  removeStaff: async ({ id }, { token }) => {
    await ask(token, 'select remove_staff($1) as value', [id]);
    return null;
  },
  upload: async ({ caseId, kind, id, bytes }, { token }) => {
    const team = await ask<string>(token, 'select start_upload($1, $2, $3, $4) as value', [caseId, id, kind, bytes]);
    return { url: await link(`${team}/${caseId}/${kind}/${id}`, writeFor, bytes) };
  },
};

const tokenOf = (request: IncomingMessage) => new RegExp(`(?:^|; )${cookieName}=([\\w-]{43})(?:;|$)`, 'u').exec(request.headers.cookie ?? '')?.[1];

async function bodyOf(request: IncomingMessage): Promise<unknown> {
  // A page on another site can't send this type without asking first, and it is never allowed to
  if (request.headers['content-type'] !== 'application/json') throw new RefusalError(415, 'Send JSON.');
  const chunks: Buffer[] = [];
  let bytes = 0;
  for await (const chunk of request as AsyncIterable<Buffer>) {
    bytes += chunk.length;
    if (bytes > maxBytes) throw new RefusalError(413, 'That is too much to save at once.');
    chunks.push(chunk);
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString('utf8'));
  } catch {
    throw new RefusalError(400, 'That is not JSON.');
  }
}

const challengeName = '__Host-endocare-google';
const challengeOf = (request: IncomingMessage) => new RegExp(`(?:^|; )${challengeName}=([\\w.%+/=-]{1,500})(?:;|$)`, 'u').exec(request.headers.cookie ?? '')?.[1];

/** Google login takes two page visits: out to Google, and back with something only this browser can use. */
async function google(request: IncomingMessage, response: ServerResponse, pathname: string, verifier: string | null) {
  const home = `${appOrigin()}/`;
  const go = (to: string, setCookies: string[]) => { response.writeHead(302, { Location: to, 'Set-Cookie': setCookies, 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer' }); response.end(); };
  const forget = `${challengeName}=; Path=/; Max-Age=0; HttpOnly; Secure; SameSite=Lax`;
  try {
    if (pathname === '/api/google') {
      const { url, cookies } = await auth('/sign-in/social', { body: { provider: 'google', callbackURL: `${appOrigin()}/api/google/done`, errorCallbackURL: `${appOrigin()}/api/google/done` } });
      const challenge = cookies.map((value) => /^__Secure-neon-auth\.session_challenge=([^;]+)/u.exec(value)?.[1]).find((value) => value != null);
      if (url == null || challenge == null) throw new Error('Google login could not start');
      go(url, [`${challengeName}=${challenge}; Path=/; Max-Age=600; HttpOnly; Secure; SameSite=Lax`]);
      return;
    }
    const challenge = challengeOf(request);
    if (verifier == null || challenge == null) throw new Error('Google login came back without its proof');
    const { user } = await auth(`/get-session?neon_auth_session_verifier=${encodeURIComponent(verifier)}`, { cookies: `__Secure-neon-auth.session_challenge=${challenge}` });
    const made: string[] = [];
    await start(user, (value) => { made.push(value); });
    go(home, [...made, forget]);
  } catch (error) {
    // eslint-disable-next-line no-console
    console.error('google login failed', (error as Error).message);
    go(`${home}sign-in?google=failed`, [forget]);
  }
}

async function answer(request: IncomingMessage, response: ServerResponse): Promise<unknown> {
  const { pathname } = new URL(request.url ?? '/', 'http://localhost');
  const name = pathname.replace(/^\/api\//u, '') as keyof Calls;
  if (request.method !== 'POST' || !Object.hasOwn(calls, name)) throw new RefusalError(404, 'There is nothing here.');
  const input = callSchemas[name].safeParse(await bodyOf(request));
  if (!input.success) throw new RefusalError(400, input.error.issues[0]?.message ?? 'Check what you entered.');
  const token = tokenOf(request);
  if (!open.has(name) && (token == null || await ask(token, 'select current_staff() as value') == null)) throw new RefusalError(...signedOut);
  if (name === 'me' && token == null) return null;
  const run = calls[name] as (values: unknown, caller: Caller) => Promise<unknown>;
  return run(input.data, { token: token ?? '', address: String(request.headers['x-real-ip'] ?? request.socket.remoteAddress ?? 'unknown'), setCookie: (value) => { response.setHeader('Set-Cookie', value); } });
}

export default async function handler(request: IncomingMessage, response: ServerResponse) {
  const { pathname, searchParams } = new URL(request.url ?? '/', 'http://localhost');
  if (request.method === 'GET' && (pathname === '/api/google' || pathname === '/api/google/done')) {
    await google(request, response, pathname, searchParams.get('neon_auth_session_verifier'));
    return;
  }
  let status = 200;
  let body: unknown;
  try {
    body = await answer(request, response);
  } catch (error) {
    const known = error instanceof RefusalError ? [error.status, error.message] as const : refusals[error instanceof NeonDbError ? error.code ?? '' : ''];
    // The database's own words can hold a patient's name, so only its code is logged
    // eslint-disable-next-line no-console
    if (known == null) console.error('api failed', pathname, error instanceof NeonDbError ? `database ${error.code}` : (error as Error).message);
    [status, body] = known == null ? [500, { error: 'Something went wrong on our side. Try again in a moment.' }] : [known[0], { error: known[1] }];
  }
  response.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' });
  response.end(JSON.stringify(body ?? null));
}
