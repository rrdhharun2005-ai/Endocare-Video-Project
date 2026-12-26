// The audit log: one JSON line per action, each carrying the hash of the line before it. Also the atomic file writing it and the store share.
import { createHash, randomUUID } from 'node:crypto';
import { mkdir, open, readFile, rename, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { z } from 'zod';

import type { AuditEntry } from '../../common/endocare/types.ts';

export const errorCode = (error: unknown) => (error as NodeJS.ErrnoException | null)?.code;

const busy = new Set(['EPERM', 'EBUSY', 'EACCES']);
const delays = [20, 40, 80, 160, 320, 640];

/** Antivirus and indexers hold files open for a moment on Windows, so try again before giving up. */
export async function retryBusy<T>(work: () => Promise<T>): Promise<T> {
  for (const delay of delays) {
    try {
      return await work();
    } catch (error) {
      if (!busy.has(errorCode(error) ?? '')) throw error;
      await new Promise((resolve) => { setTimeout(resolve, delay); });
    }
  }
  return work();
}

/** Readers see the old file or the new one, never part of either. */
export async function writeAtomic(path: string, data: string) {
  const temp = `${path}.${randomUUID()}.tmp`;
  try {
    const handle = await open(temp, 'wx');
    try {
      await handle.writeFile(data);
      await handle.sync();
    } finally {
      await handle.close();
    }
    await retryBusy(() => rename(temp, path));
  } catch (error) {
    await rm(temp, { force: true });
    throw error;
  }
}

/** A file's text, or null if there is no such file. */
export async function readText(path: string) {
  try {
    return await retryBusy(() => readFile(path, 'utf8'));
  } catch (error) {
    if (errorCode(error) === 'ENOENT') return null;
    throw error;
  }
}

export function parseJson(text: string): unknown {
  try {
    return JSON.parse(text.replace(/^\u{FEFF}/u, ''));
  } catch {
    return undefined;
  }
}

const lineSchema = z.strictObject({
  at: z.string(),
  who: z.string(),
  action: z.string(),
  caseId: z.string().nullable(),
  detail: z.string(),
  prev: z.string(),
  hash: z.string(),
});
type Line = z.infer<typeof lineSchema>;

/** The last line written to each storage folder's log, kept away from the log so a shortened log shows. */
const headsSchema = z.record(z.string(), z.strictObject({ hash: z.string(), count: z.number().int().min(1) }));

const hashOf = ({ prev, at, who, action, caseId, detail }: Omit<Line, 'hash'>) => (
  createHash('sha256').update(prev).update(JSON.stringify([at, who, action, caseId, detail])).digest('hex')
);

/** null for anything we didn't write ourselves, byte for byte. */
function parseLine(text: string): Line | null {
  const result = lineSchema.safeParse(parseJson(text));
  return result.success && JSON.stringify(result.data) === text ? result.data : null;
}

export interface AuditLog {
  append: (root: string, entry: Omit<AuditEntry, 'at' | 'who'>) => Promise<void>
  read: (root: string, caseId: string | null) => Promise<{ entries: AuditEntry[], intact: boolean }>
}

export function createAuditLog({ headFile, who, now }: { headFile: string, who: string, now: () => Date }): AuditLog {
  let queue: Promise<unknown> = Promise.resolve();

  function inTurn<T>(work: () => Promise<T>): Promise<T> {
    const result = queue.then(work);
    queue = result.catch(() => undefined);
    return result;
  }

  const logFile = (root: string) => join(root, 'audit', 'audit.jsonl');

  async function readHeads() {
    const result = headsSchema.safeParse(parseJson(await readText(headFile) ?? '{}'));
    return result.success ? result.data : {};
  }

  async function readLog(root: string) {
    const text = await readText(logFile(root)) ?? '';
    const lines = text.split('\n');
    // A complete file ends in a newline, which leaves one empty string at the end.
    if (lines.at(-1) === '') lines.pop();
    return { text, lines, complete: text === '' || text.endsWith('\n') };
  }

  // Appending reads only the end of the log, so a long log doesn't slow every action.
  function lastHash(lines: string[]) {
    for (let index = lines.length - 1; index >= 0; index -= 1) {
      const line = parseLine(lines[index] ?? '');
      if (line != null) return line.hash;
    }
    return '';
  }

  async function append(root: string, { action, caseId, detail }: Omit<AuditEntry, 'at' | 'who'>) {
    const [{ text, lines, complete }, heads] = await Promise.all([readLog(root), readHeads()]);
    const head = heads[root];
    // If the last line we wrote has gone, chain to it anyway, so the gap stays visible in the log for good.
    const prev = head == null || text.includes(`"hash":"${head.hash}"}`) ? lastHash(lines) : head.hash;
    const entry = { at: now().toISOString(), who, action, caseId, detail, prev };
    const line: Line = { ...entry, hash: hashOf(entry) };

    await mkdir(join(root, 'audit'), { recursive: true });
    const handle = await open(logFile(root), 'a');
    try {
      // A power cut can leave half a line. Start a new one rather than adding to it.
      await handle.writeFile(`${complete ? '' : '\n'}${JSON.stringify(line)}\n`);
      await handle.sync();
    } finally {
      await handle.close();
    }
    await writeAtomic(headFile, JSON.stringify({ ...heads, [root]: { hash: line.hash, count: lines.length + 1 } }));
  }

  async function read(root: string, caseId: string | null) {
    const [log, heads] = await Promise.all([readLog(root), readHeads()]);
    const lines = log.lines.map((line) => parseLine(line));
    const head = heads[root];
    const chained = lines.every((line, index) => line != null && line.hash === hashOf(line) && line.prev === (index === 0 ? '' : lines[index - 1]?.hash));
    // More lines than the head knows of is fine: the power can go between writing a line and writing the head.
    const whole = head == null || lines[head.count - 1]?.hash === head.hash;
    const entries = lines
      .filter((line) => line != null)
      .filter((line) => caseId == null || line.caseId === caseId)
      .map(({ at, who: by, action, caseId: subject, detail }) => ({ at, who: by, action, caseId: subject, detail }));
    return { entries, intact: chained && log.complete && whole };
  }

  return {
    append: (root, entry) => inTurn(() => append(root, entry)),
    read: (root, caseId) => inTurn(() => read(root, caseId)),
  };
}
