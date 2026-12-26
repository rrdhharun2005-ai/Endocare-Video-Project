import { useEffect, useState } from 'react';

import { Button, Empty } from '../ui/controls.tsx';

/** A small picture on grey, or with `at` the frame of a video at that second. The grey stays if there is none or it can't be read. */
export function Thumb({ src, at }: { src: string | null, at?: number | undefined }) {
  const [shown, setShown] = useState<string | null>(null);
  return (
    <span className="thumb">
      {src != null && at != null && <video src={`${src}#t=${at.toFixed(2)}`} muted preload="metadata" className={shown === src ? 'loaded' : undefined} onLoadedData={() => setShown(src)} />}
      {src != null && at == null && <img src={src} alt="" loading="lazy" decoding="async" className={shown === src ? 'loaded' : undefined} onLoad={() => setShown(src)} />}
    </span>
  );
}

export const LoadFailed = ({ message, retry }: { message: string, retry: () => void }) => (
  <Empty title="This couldn’t be opened" actions={<Button onClick={retry}>Try again</Button>}>{message}</Empty>
);

/** "/" moves to the search field from anywhere on the screen. */
export function useSlashToSearch(field: { readonly current: HTMLInputElement | null }) {
  useEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      const typing = event.target instanceof HTMLInputElement || event.target instanceof HTMLSelectElement;
      if (event.key !== '/' || typing || document.querySelector('dialog[open]') != null) return;
      event.preventDefault();
      field.current?.focus();
    }
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [field]);
}
