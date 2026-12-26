import { useEffect, useRef, useState, useSyncExternalStore } from 'react';

import type { Clock, ClockView } from './clock.ts';

/** A value taken from the clock. The component only renders again when it changes. */
export function useClockValue<T extends string | number | boolean>(clock: Clock, select: (view: ClockView) => T) {
  return useSyncExternalStore(clock.subscribe, () => select({ t: clock.t, playing: clock.playing }));
}

export function useSize<T extends HTMLElement>() {
  const ref = useRef<T>(null);
  const [size, setSize] = useState({ width: 0, height: 0 });
  useEffect(() => {
    const element = ref.current;
    if (element == null) return undefined;
    const observer = new ResizeObserver(([entry]) => {
      if (entry != null) setSize({ width: entry.contentRect.width, height: entry.contentRect.height });
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, []);
  return [ref, size] as const;
}
