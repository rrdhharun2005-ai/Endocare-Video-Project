// Videos a person adds to the demo stay in their own browser, so they are still there after a reload.
const open = () => new Promise<IDBDatabase>((resolve, reject) => {
  const request = indexedDB.open('endocare', 1);
  request.addEventListener('upgradeneeded', () => { request.result.createObjectStore('videos'); });
  request.addEventListener('success', () => resolve(request.result));
  request.addEventListener('error', () => reject(request.error));
});

export async function keepVideo(trackId: string, file: Blob) {
  const database = await open();
  try {
    await new Promise<void>((resolve, reject) => {
      const change = database.transaction('videos', 'readwrite');
      change.objectStore('videos').put(file, trackId);
      change.addEventListener('complete', () => resolve());
      change.addEventListener('abort', () => reject(change.error));
    });
  } catch {
    throw new Error('There is no room for that video in this browser.');
  } finally {
    database.close();
  }
}

export async function findVideo(trackId: string) {
  const database = await open();
  try {
    return await new Promise<Blob | null>((resolve, reject) => {
      const request = database.transaction('videos').objectStore('videos').get(trackId);
      request.addEventListener('success', () => resolve(request.result as Blob | undefined ?? null));
      request.addEventListener('error', () => reject(request.error));
    });
  } finally {
    database.close();
  }
}
