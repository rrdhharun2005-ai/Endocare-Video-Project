import type { ReactNode } from 'react';
import { createContext, use, useCallback, useEffect, useMemo, useRef, useState } from 'react';

interface Toast { id: number, text: string, action?: { label: string, run: () => void } | undefined }
interface Toaster {
  say: (text: string, action?: Toast['action']) => void
  /** Awaits work and says what went wrong. Returns undefined on failure. */
  attempt: <T>(work: Promise<T>) => Promise<T | undefined>
}

const ToasterContext = createContext<Toaster | null>(null);

export function useToaster() {
  const toaster = use(ToasterContext);
  if (toaster == null) throw new Error('useToaster needs a ToastProvider');
  return toaster;
}

export function ToastProvider({ children }: { children: ReactNode }) {
  const [toast, setToast] = useState<Toast | null>(null);
  const nextRef = useRef(0);
  const layerRef = useRef<HTMLDivElement>(null);

  const say = useCallback<Toaster['say']>((text, action) => {
    nextRef.current += 1;
    setToast({ id: nextRef.current, text, action });
  }, []);

  useEffect(() => {
    if (toast == null) return undefined;
    // Popover puts the message above any open dialog. Re-open it so it is the topmost layer.
    layerRef.current?.hidePopover();
    layerRef.current?.showPopover();
    const timer = setTimeout(() => setToast(null), toast.action == null ? 4000 : 8000);
    return () => clearTimeout(timer);
  }, [toast]);

  const toaster = useMemo<Toaster>(() => ({
    say,
    attempt: async (work) => {
      try {
        return await work;
      } catch (error) {
        say(error instanceof Error ? error.message : 'Something went wrong.');
        return undefined;
      }
    },
  }), [say]);

  return (
    <ToasterContext value={toaster}>
      {children}
      <div ref={layerRef} className="toasts" popover="manual" role="status" aria-live="polite">
        {toast != null && (
          <div className="toast" key={toast.id}>
            <span>{toast.text}</span>
            {toast.action != null && <button type="button" onClick={() => { toast.action?.run(); setToast(null); }}>{toast.action.label}</button>}
          </div>
        )}
      </div>
    </ToasterContext>
  );
}
