import { useCallback, useEffect, useState } from 'react';

/** Data from the main process: undefined while it is on its way, with a message if it couldn't be read. */
export function useLoaded<T>(load: () => Promise<T>) {
  const [data, setData] = useState<T>();
  const [error, setError] = useState<string | null>(null);

  const reload = useCallback(async () => {
    try {
      setData(await load());
      setError(null);
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'Something went wrong.');
    }
  }, [load]);

  // eslint-disable-next-line react/set-state-in-effect -- state is set only after the read comes back
  useEffect(() => { reload(); }, [reload]);

  return { data, error, reload };
}
