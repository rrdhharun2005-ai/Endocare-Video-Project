import { useCallback, useEffect, useRef, useState } from 'react';

import { useToaster } from './toast.tsx';

export interface Job { fraction: number, label: string }

/** Runs one long call at a time and follows its progress. `job` is null when nothing is running. */
export function useJob() {
  const { attempt } = useToaster();
  const [job, setJob] = useState<Job | null>(null);
  const currentRef = useRef<string | null>(null);

  useEffect(() => window.endocare.on('progress', ({ jobId, fraction, label }) => {
    if (jobId === currentRef.current) setJob({ fraction, label });
  }), []);

  const run = useCallback(async <T>(label: string, work: (jobId: string) => Promise<T>) => {
    const jobId = crypto.randomUUID();
    currentRef.current = jobId;
    setJob({ fraction: 0, label });
    const result = await attempt(work(jobId));
    currentRef.current = null;
    setJob(null);
    return result;
  }, [attempt]);

  const cancel = useCallback(() => {
    if (currentRef.current != null) window.endocare.cancelJob(currentRef.current);
  }, []);

  return { job, run, cancel };
}
