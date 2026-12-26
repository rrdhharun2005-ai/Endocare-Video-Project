import { useEffect, useRef, useState } from 'react';

const hasFiles = (event: DragEvent) => event.dataTransfer?.types.includes('Files') === true;

/** Accepts files dropped anywhere in the window. True while some are being held over it. */
export function useFileDrop(enabled: boolean, onDrop: (files: File[]) => void) {
  const [over, setOver] = useState(false);
  const dropRef = useRef(onDrop);

  useEffect(() => { dropRef.current = onDrop; }, [onDrop]);

  useEffect(() => {
    if (!enabled) return undefined;
    function hold(event: DragEvent) {
      if (!hasFiles(event)) return;
      event.preventDefault();
      setOver(true);
    }
    function leave(event: DragEvent) {
      // Moving between elements also fires this; only leaving the window has nowhere to go.
      if (event.relatedTarget == null) setOver(false);
    }
    function release(event: DragEvent) {
      if (!hasFiles(event)) return;
      event.preventDefault();
      setOver(false);
      dropRef.current([...event.dataTransfer!.files]);
    }
    window.addEventListener('dragenter', hold);
    window.addEventListener('dragover', hold);
    window.addEventListener('dragleave', leave);
    window.addEventListener('drop', release);
    return () => {
      window.removeEventListener('dragenter', hold);
      window.removeEventListener('dragover', hold);
      window.removeEventListener('dragleave', leave);
      window.removeEventListener('drop', release);
      setOver(false);
    };
  }, [enabled]);

  return over;
}
