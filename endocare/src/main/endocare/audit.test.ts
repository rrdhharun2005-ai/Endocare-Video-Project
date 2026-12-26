import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
// eslint-disable-next-line import-js/no-extraneous-dependencies
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { createAuditLog } from './audit.ts';

let root: string;
let logFile: string;

const log = () => createAuditLog({ headFile: join(root, 'audit-head.json'), who: 'tester', now: () => new Date('2026-03-04T05:00:00Z') });
const add = (action: string, caseId: string | null = null) => log().append(root, { action, caseId, detail: '' });
const intact = async () => (await log().read(root, null)).intact;
const lines = async () => (await readFile(logFile, 'utf8')).trimEnd().split('\n');
const put = (items: string[]) => writeFile(logFile, items.map((line) => `${line}\n`).join(''));

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'endocare-audit-'));
  logFile = join(root, 'audit', 'audit.jsonl');
  await mkdir(join(root, 'audit'));
  for (const action of ['one', 'two', 'three']) await add(action);
});

afterEach(() => rm(root, { recursive: true, force: true }));

describe('audit log', () => {
  it('reads back what was appended, filtered by case', async () => {
    await add('four', 'abc');
    expect((await log().read(root, 'abc')).entries).toStrictEqual([{ at: '2026-03-04T05:00:00.000Z', who: 'tester', action: 'four', caseId: 'abc', detail: '' }]);
    await expect(intact()).resolves.toBe(true);
  });

  it('keeps appends made at once in one chain', async () => {
    const shared = log();
    await Promise.all(Array.from({ length: 30 }, (_, i) => shared.append(root, { action: `a${i}`, caseId: null, detail: '' })));
    await expect(lines()).resolves.toHaveLength(33);
    await expect(intact()).resolves.toBe(true);
  });

  it.each([
    ['an edited line', (all: string[]) => [all[0]!, all[1]!.replace('two', 'owt'), all[2]!]],
    ['an added field', (all: string[]) => [all[0]!, all[1]!.replace('{', '{"x":1,'), all[2]!]],
    ['a removed line', (all: string[]) => [all[0]!, all[2]!]],
    ['reordered lines', (all: string[]) => [all[1]!, all[0]!, all[2]!]],
    ['a removed tail', (all: string[]) => all.slice(0, 2)],
    ['an emptied log', () => []],
  ])('reports %s, also after more is appended', async (_name, tamper) => {
    await put(tamper(await lines()));
    await expect(intact()).resolves.toBe(false);
    await add('later');
    await expect(intact()).resolves.toBe(false);
  });

  it('reports a deleted log', async () => {
    await rm(logFile);
    await expect(intact()).resolves.toBe(false);
  });

  it('reports half a line from a power cut and carries on', async () => {
    await writeFile(logFile, `${await readFile(logFile, 'utf8')}{"at":"2026-`);
    await expect(intact()).resolves.toBe(false);
    await add('after');
    const { entries, intact: ok } = await log().read(root, null);
    expect(entries.map((entry) => entry.action)).toStrictEqual(['one', 'two', 'three', 'after']);
    expect(ok).toBe(false);
  });

  it('accepts a line written just before the power failed to reach the head', async () => {
    const head = await readFile(join(root, 'audit-head.json'), 'utf8');
    await add('four');
    await writeFile(join(root, 'audit-head.json'), head);
    await expect(intact()).resolves.toBe(true);
    await add('five');
    await expect(intact()).resolves.toBe(true);
  });
});
