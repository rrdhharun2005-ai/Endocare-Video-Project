// One listener feeds every preview canvas. Only the newest picture of a channel is ever drawn.
import { useCallback, useEffect, useRef } from 'react';

export function usePreviews() {
  const canvasesRef = useRef(new Map<string, HTMLCanvasElement>());

  useEffect(() => {
    const waiting = new Map<string, Uint8Array>();
    const busy = new Set<string>();
    const gone = new AbortController();

    async function draw(channelId: string) {
      busy.add(channelId);
      for (let jpeg = waiting.get(channelId); jpeg != null && !gone.signal.aborted; jpeg = waiting.get(channelId)) {
        waiting.delete(channelId);
        // A broken picture is skipped: the next one is an eighth of a second away.
        const bitmap = await createImageBitmap(new Blob([jpeg as Uint8Array<ArrayBuffer>], { type: 'image/jpeg' })).catch(() => null);
        const canvas = canvasesRef.current.get(channelId);
        if (bitmap == null) continue;
        if (canvas != null) {
          if (canvas.width !== bitmap.width || canvas.height !== bitmap.height) Object.assign(canvas, { width: bitmap.width, height: bitmap.height });
          canvas.getContext('2d')?.drawImage(bitmap, 0, 0);
        }
        bitmap.close();
      }
      busy.delete(channelId);
    }

    const stop = window.endocare.on('preview', ({ channelId, jpeg }) => {
      waiting.set(channelId, jpeg);
      if (!busy.has(channelId)) draw(channelId);
    });
    return () => { gone.abort(); stop(); };
  }, []);

  return useCallback((channelId: string) => (canvas: HTMLCanvasElement | null) => {
    if (canvas == null) return undefined;
    canvasesRef.current.set(channelId, canvas);
    return () => { canvasesRef.current.delete(channelId); };
  }, []);
}
