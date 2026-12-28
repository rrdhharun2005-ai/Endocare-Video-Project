// The online demo's API, one Vercel Function. A browser is known by a random cookie, and only its hash is stored.
// This is not a staff login: whoever holds the cookie sees the workspace.
import { createHash, randomBytes } from 'node:crypto';
import type { IncomingMessage, ServerResponse } from 'node:http';
// Bundled into the function by buildVercel.ts, and not part of the installed app
// eslint-disable-next-line import-js/no-extraneous-dependencies
import { neon, NeonDbError } from '@neondatabase/serverless';
import type { z } from 'zod';

import { saveCaseSchema, saveDepartmentsSchema } from '../common/endocare/saved.ts';

const cookieName = '__Host-endocare';
const maxBytes = 1_000_000;

class RefusalError extends Error {
  readonly status: number;

  constructor(status: number, message: string) {
    super(message);
    this.name = 'RefusalError';
    this.status = status;
  }
}

const refusals: Record<string, [number, string]> = {
  EC401: [401, 'This browser\'s workspace was not found. Reload the page.'],
  EC409: [409, 'This was changed in another tab. Reload the page to see it.'],
  EC429: [429, 'The demo is full right now. Try again later.'],
};

function database() {
  const url = process.env['DATABASE_URL'];
  if (url == null || url === '') throw new Error('DATABASE_URL is not set');
  return neon(url);
}

/** Runs one query as the holder of the token. Row level security hides everyone else's rows. */
async function ask(token: string, text: string, values: unknown[] = []): Promise<unknown> {
  const sql = database();
  const hash = createHash('sha256').update(token).digest('hex');
  const [, rows] = await sql.transaction([sql.query('select set_config(\'app.token_hash\', $1, true)', [hash]), sql.query(text, values)]);
  return rows?.[0]?.['value'];
}

const tokenOf = (request: IncomingMessage) => new RegExp(`(?:^|; )${cookieName}=([\\w-]{43})(?:;|$)`, 'u').exec(request.headers.cookie ?? '')?.[1];

async function bodyOf<T>(request: IncomingMessage, schema: z.ZodType<T>): Promise<T> {
  // A page on another site can't send this type without asking first, and it is never allowed to
  if (request.headers['content-type'] !== 'application/json') throw new RefusalError(415, 'Send JSON.');
  const chunks: Buffer[] = [];
  let bytes = 0;
  for await (const chunk of request as AsyncIterable<Buffer>) {
    bytes += chunk.length;
    if (bytes > maxBytes) throw new RefusalError(413, 'That case is too big for the demo.');
    chunks.push(chunk);
  }
  let json: unknown;
  try {
    json = JSON.parse(Buffer.concat(chunks).toString('utf8'));
  } catch {
    throw new RefusalError(400, 'That is not JSON.');
  }
  const result = schema.safeParse(json);
  if (!result.success) throw new RefusalError(400, result.error.issues[0]?.message ?? 'Check what you entered.');
  return result.data;
}

async function answer(request: IncomingMessage, response: ServerResponse): Promise<unknown> {
  const { pathname } = new URL(request.url ?? '/', 'http://localhost');
  const route = `${request.method} ${pathname}`;
  const token = tokenOf(request);

  if (route === 'GET /api/workspace') return token == null ? null : (await ask(token, 'select load_workspace() as value')) ?? null;
  if (route === 'PUT /api/departments') {
    const { revision, departments } = await bodyOf(request, saveDepartmentsSchema);
    const known = token ?? randomBytes(32).toString('base64url');
    const saved = await ask(known, 'select save_departments($1, $2) as value', [revision, JSON.stringify(departments)]);
    if (token == null) response.setHeader('Set-Cookie', `${cookieName}=${known}; Path=/; Max-Age=31536000; HttpOnly; Secure; SameSite=Strict`);
    return { revision: saved };
  }
  if (route === 'PUT /api/case') {
    const { revision, case: file, samples, action } = await bodyOf(request, saveCaseSchema);
    if (token == null) throw new RefusalError(...refusals['EC401']!);
    return { revision: await ask(token, 'select save_case($1, $2, $3, $4) as value', [revision, JSON.stringify(file), JSON.stringify(samples), action]) };
  }
  throw new RefusalError(404, 'There is nothing here.');
}

export default async function handler(request: IncomingMessage, response: ServerResponse) {
  let status = 200;
  let body: unknown;
  try {
    body = await answer(request, response);
  } catch (error) {
    const known = error instanceof RefusalError ? [error.status, error.message] as const : refusals[error instanceof NeonDbError ? error.code ?? '' : ''];
    // The database's own words can hold a patient's name, so only its code is logged
    // eslint-disable-next-line no-console
    if (known == null) console.error('api failed', request.method, error instanceof NeonDbError ? `database ${error.code}` : (error as Error).name);
    [status, body] = known == null ? [500, { error: 'Could not reach the saved cases. Try again in a moment.' }] : [known[0], { error: known[1] }];
  }
  response.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' });
  response.end(JSON.stringify(body));
}
