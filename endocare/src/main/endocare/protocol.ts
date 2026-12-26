// endocare://app/... serves the built page. endocare://media/<case>/<kind>/<id> serves video and pictures by id.
import { createReadStream } from 'node:fs';
import { lstat } from 'node:fs/promises';
import { extname, join } from 'node:path';
import { Readable } from 'node:stream';
import { fileURLToPath } from 'node:url';
import type { Session } from 'electron';
import { protocol } from 'electron';

import { scheme } from '../../common/endocare/types.ts';

const policy = [
  "default-src 'none'",
  "script-src 'self'",
  "style-src 'self'",
  "font-src 'self'",
  `img-src 'self' blob: ${scheme}://media`,
  `media-src ${scheme}://media`,
  "base-uri 'none'",
  "form-action 'none'",
  "frame-ancestors 'none'",
  "require-trusted-types-for 'script'",
].join('; ');

const mimeTypes: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.ttf': 'font/ttf',
  '.svg': 'image/svg+xml',
  '.jpg': 'image/jpeg',
  '.png': 'image/png',
  '.mp4': 'video/mp4',
};

const commonHeaders = { 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer' };
const uuid = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/u;
const notFound = () => new Response(null, { status: 404, headers: commonHeaders });

export type MediaKind = 'track' | 'poster' | 'still';
const isMediaKind = (value: string | undefined): value is MediaKind => value != null && ['track', 'poster', 'still'].includes(value);

export function registerScheme() {
  protocol.registerSchemesAsPrivileged([{ scheme, privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true } }]);
}

/** One byte range, as <video> asks for when seeking. null: not a range we can serve. */
export function parseRange(header: string, size: number): { start: number, end: number } | null {
  const match = /^bytes=(\d*)-(\d*)$/u.exec(header);
  if (match == null) return null;
  const [, from = '', to = ''] = match;
  if (from === '' && to === '') return null;
  const start = from === '' ? Math.max(0, size - Number(to)) : Number(from);
  const end = from === '' || to === '' ? size - 1 : Math.min(Number(to), size - 1);
  return Number.isSafeInteger(start) && start <= end ? { start, end } : null;
}

async function serve(path: string, request: Request, headers: Record<string, string>) {
  const info = await lstat(path);
  // A link could lead out of the case folder.
  if (!info.isFile()) return notFound();
  const { size } = info;
  const shared = { ...commonHeaders, ...headers, 'Content-Type': mimeTypes[extname(path).toLowerCase()] ?? 'application/octet-stream', 'Accept-Ranges': 'bytes' };
  const rangeHeader = request.headers.get('Range');
  const range = rangeHeader == null ? { start: 0, end: size - 1 } : parseRange(rangeHeader, size);
  if (range == null) return new Response(null, { status: 416, headers: { ...shared, 'Content-Range': `bytes */${size}` } });
  const length = range.end - range.start + 1;
  const file = createReadStream(path, range);
  request.signal.addEventListener('abort', () => file.destroy(), { once: true });
  return new Response(size === 0 ? null : Readable.toWeb(file) as ReadableStream<Uint8Array>, {
    status: rangeHeader == null ? 200 : 206,
    headers: { ...shared, 'Content-Length': String(length), ...(rangeHeader != null && { 'Content-Range': `bytes ${range.start}-${range.end}/${size}` }) },
  });
}

export function handleScheme(session: Session, findMedia: (caseId: string, kind: MediaKind, itemId: string) => Promise<string | null>) {
  const pageFolder = fileURLToPath(new URL('../renderer/', import.meta.url));

  session.protocol.handle(scheme, async (request) => {
    if (request.method !== 'GET') return new Response(null, { status: 405, headers: commonHeaders });
    const { hostname, pathname } = new URL(request.url);
    try {
      if (hostname === 'app') {
        // The page is one folder deep at most and we named every file in it.
        const name = /^\/((?:assets\/)?[\w-]+(?:\.[\w-]+)*)$/u.exec(pathname)?.[1];
        if (name == null) return notFound();
        return await serve(join(pageFolder, name), request, { 'Content-Security-Policy': policy, 'Cache-Control': 'no-store' });
      }
      if (hostname === 'media') {
        const [, caseId, kind, itemId, ...rest] = pathname.split('/');
        if (rest.length > 0 || caseId == null || itemId == null || !uuid.test(caseId) || !uuid.test(itemId) || !isMediaKind(kind)) return notFound();
        const path = await findMedia(caseId, kind, itemId);
        // no-store: patient pictures must not end up in the browser cache on disk
        return path == null ? notFound() : await serve(path, request, { 'Cache-Control': 'no-store' });
      }
    } catch {
      return notFound();
    }
    return notFound();
  });
}
