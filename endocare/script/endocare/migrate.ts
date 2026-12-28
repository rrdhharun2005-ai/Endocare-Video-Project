// Applies db/*.sql in order, each once and each in its own transaction. Run by hand with the owner's connection string:
//   OWNER_DATABASE_URL=... node script/endocare/migrate.ts
// With --new-app-password it also gives the API's role a fresh password and prints only that role's
// connection string, so it can be piped into the host's settings.
import { randomBytes } from 'node:crypto';
import { readdir, readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { Pool } from '@neondatabase/serverless';

const url = process.env['OWNER_DATABASE_URL'];
if (url == null || url === '') throw new Error('Set OWNER_DATABASE_URL');
const folder = resolve(import.meta.dirname, '../../db');
const pool = new Pool({ connectionString: url, max: 1 });
const client = await pool.connect();

try {
  // Two at once would both see a file as new
  await client.query('select pg_advisory_lock(727001)');
  await client.query('create table if not exists schema_migrations (name text primary key, applied_at timestamptz not null default now())');
  const { rows } = await client.query<{ name: string }>('select name from schema_migrations');
  const applied = new Set(rows.map(({ name }) => name));
  const files = (await readdir(folder)).filter((name) => name.endsWith('.sql')).toSorted();
  for (const name of files) {
    if (applied.has(name)) {
      console.error(`${name}: already applied`);
    } else {
      /* eslint-disable no-await-in-loop */
      const sql = await readFile(resolve(folder, name), 'utf8');
      await client.query('begin');
      try {
        await client.query(sql);
        await client.query('insert into schema_migrations (name) values ($1)', [name]);
        await client.query('commit');
      } catch (error) {
        await client.query('rollback');
        throw error;
      }
      /* eslint-enable no-await-in-loop */
      console.error(`${name}: applied`);
    }
  }
  if (process.argv.includes('--new-app-password')) {
    const password = randomBytes(32).toString('hex');
    await client.query(`alter role endocare_app login password '${password}'`);
    const app = new URL(url);
    app.username = 'endocare_app';
    app.password = password;
    process.stdout.write(app.href);
  }
} finally {
  client.release();
  await pool.end();
}
