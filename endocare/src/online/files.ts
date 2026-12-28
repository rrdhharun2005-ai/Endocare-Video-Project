// Getting files in and out: scratch space on this computer, checksums, uploads and downloads.
import { sha256 } from '@noble/hashes/sha2.js';
import { bytesToHex } from '@noble/hashes/utils.js';

import type { MediaKind } from '../common/endocare/saved.ts';
import { maxUpload } from '../common/endocare/saved.ts';
import { call, insist, RefusedError } from './call.ts';

const page = crypto.randomUUID();
let scratch: Promise<FileSystemDirectoryHandle> | null = null;

/** Finished copies can be larger than memory, so they are written to the browser's private disk space. */
async function openScratch() {
  const root = await (await navigator.storage.getDirectory()).getDirectoryHandle('scratch', { create: true });
  // Held until this page closes, so another tab can tell its folder is in use
  navigator.locks.request(`scratch-${page}`, () => new Promise(() => undefined)); // eslint-disable-line promise/prefer-await-to-then
  const { held = [] } = await navigator.locks.query();
  const names: string[] = [];
  for await (const name of root.keys()) names.push(name);
  await Promise.all(names.filter((name) => name !== page && !held.some((lock) => lock.name === `scratch-${name}`)).map((name) => root.removeEntry(name, { recursive: true }).catch(() => undefined)));
  return root.getDirectoryHandle(page, { create: true });
}

export async function newScratchFile() {
  scratch ??= openScratch();
  const folder = await scratch;
  const name = crypto.randomUUID();
  const handle = await folder.getFileHandle(name, { create: true });
  return { handle, remove: () => folder.removeEntry(name).catch(() => undefined) };
}

export async function checksum(source: ReadableStream<Uint8Array>, signal?: AbortSignal, onBytes?: (bytes: number) => void) {
  const hash = sha256.create();
  const reader = source.getReader();
  let bytes = 0;
  for (;;) {
    signal?.throwIfAborted();
    // eslint-disable-next-line no-await-in-loop
    const { done, value } = await reader.read();
    if (done) return { sha256: bytesToHex(hash.digest()), bytes };
    hash.update(value);
    bytes += value.length;
    onBytes?.(bytes);
  }
}

/** An upload that sends nothing for this long, in milliseconds, is started again */
const stallAfter = 60_000;

interface Upload { caseId: string, kind: MediaKind, id: string, body: Blob, type: string }

function put(url: string, body: Blob, type: string, signal?: AbortSignal, onFraction?: (fraction: number) => void) {
  return new Promise<void>((resolve, reject) => {
    // fetch can't report how much has been sent
    const request = new XMLHttpRequest();
    const abort = () => request.abort();
    let stalled = false;
    let timer: ReturnType<typeof setTimeout>;
    const moving = () => {
      clearTimeout(timer);
      timer = setTimeout(() => { stalled = true; abort(); }, stallAfter);
    };
    signal?.addEventListener('abort', abort, { once: true });
    request.upload.addEventListener('progress', ({ loaded, total }) => { moving(); if (total > 0) onFraction?.(loaded / total); });
    request.addEventListener('load', () => { 
      // 412: it is already there, from an earlier try whose answer got lost
      if (request.status < 300 || request.status === 412) resolve();
      else reject(new RefusedError(request.status, 'The file storage didn’t accept the upload. Try again in a moment.'));
    });
    request.addEventListener('error', () => reject(new Error('The upload was interrupted. Check the internet connection and try again.')));
    request.addEventListener('abort', () => reject(stalled ? new Error('The upload stopped moving. Check the internet connection and try again.') : new DOMException('Cancelled', 'AbortError')));
    request.addEventListener('loadend', () => { clearTimeout(timer); signal?.removeEventListener('abort', abort); });
    request.open('PUT', url);
    request.setRequestHeader('Content-Type', type);
    // Both are part of the signed address: once, and never over a file that exists
    request.setRequestHeader('If-None-Match', '*');
    moving();
    request.send(body);
  });
}

export async function upload({ caseId, kind, id, body, type }: Upload, { tries = 4, signal, onFraction }: { tries?: number, signal?: AbortSignal | undefined, onFraction?: (fraction: number) => void } = {}) {
  if (body.size > maxUpload) throw new RefusedError(400, 'Videos can be up to 5 GB.');
  await insist(async () => {
    const { url } = await call('upload', { caseId, kind, id, type, bytes: body.size }, signal);
    await put(url, body, type, signal, onFraction);
  }, tries, signal);
}

export function saveToDisk(body: Blob, name: string) {
  const url = URL.createObjectURL(body);
  Object.assign(document.createElement('a'), { href: url, download: name }).click();
  // Long enough for the browser to have opened it
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

export function chooseVideos() {
  return new Promise<File[]>((resolve) => {
    const input = Object.assign(document.createElement('input'), { type: 'file', accept: 'video/*,.mkv', multiple: true });
    input.addEventListener('change', () => resolve([...input.files ?? []]));
    input.addEventListener('cancel', () => resolve([]));
    input.click();
  });
}
