import type { Answers, Calls } from '../common/endocare/saved.ts';

/** The server said no. Trying the same thing again won't help, unless `status` is 429 or 500 and up. */
export class RefusedError extends Error {
  readonly status: number;

  constructor(status: number, message: string) {
    super(message);
    this.name = 'RefusedError';
    this.status = status;
  }
}

export async function call<K extends keyof Calls>(name: K, input: Calls[K], signal?: AbortSignal): Promise<Answers[K]> {
  let response: Response;
  try {
    response = await fetch(`/api/${name}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(input), signal: signal ?? null });
  } catch {
    signal?.throwIfAborted();
    throw new Error('EndoCare can’t be reached. Check the internet connection and try again.');
  }
  const answer = await response.json().catch(() => null) as unknown;
  if (!response.ok) {
    const { error } = (answer ?? {}) as { error?: string };
    throw new RefusedError(response.status, error ?? 'Something went wrong on our side. Try again in a moment.');
  }
  return answer as Answers[K];
}

const wait = (ms: number, signal?: AbortSignal) => new Promise<void>((resolve, reject) => {
  const timer = setTimeout(resolve, ms);
  signal?.addEventListener('abort', () => { clearTimeout(timer); reject(signal.reason as Error); }, { once: true });
});

/** Tries again when the connection drops or the server stumbles, with longer and longer pauses. */
export async function insist<T>(work: () => Promise<T>, tries: number, signal?: AbortSignal): Promise<T> {
  for (let attempt = 1; ; attempt += 1) {
    try {
      // eslint-disable-next-line no-await-in-loop
      return await work();
    } catch (error) {
      signal?.throwIfAborted();
      const final = error instanceof RefusedError && error.status < 500 && error.status !== 429;
      if (final || attempt >= tries) throw error;
      // eslint-disable-next-line no-await-in-loop
      await wait(Math.min(30_000, 1000 * 2 ** (attempt - 1)), signal);
    }
  }
}
