// Builds the online app and its API into .vercel/output, ready for `vercel deploy --prebuilt`.
//   STORAGE_URL=https://branch.storage.example.neon.tech node script/endocare/buildVercel.ts
import { rm, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { build } from 'vite';

const storage = process.env['STORAGE_URL'];
if (storage == null || !/^https:\/\/[\w.-]+$/u.test(storage)) throw new Error('Set STORAGE_URL to where the recordings are kept, like https://branch.storage.example.neon.tech');
const root = resolve(import.meta.dirname, '../..');
const output = resolve(root, '.vercel/output');

await rm(output, { recursive: true, force: true });
await build({ configFile: resolve(root, 'online.vite.config.ts'), root: resolve(root, 'src/online'), build: { outDir: resolve(output, 'static') } });

const api = resolve(output, 'functions/api.func');
await build({
  configFile: false,
  root,
  ssr: { noExternal: true },
  build: { ssr: 'src/server/api.ts', target: 'node24', outDir: api, copyPublicDir: false, rollupOptions: { output: { entryFileNames: 'index.mjs' } } },
});
// Next to the database in Singapore
await writeFile(resolve(api, '.vc-config.json'), JSON.stringify({ runtime: 'nodejs24.x', handler: 'index.mjs', launcherType: 'Nodejs', shouldAddHelpers: false, regions: ['sin1'], maxDuration: 30 }));

const policy = [
  'default-src \'self\'',
  // Recordings and pictures are read from the storage directly, and blob: is one that is still on this computer
  `connect-src 'self' ${storage}`, `img-src 'self' blob: data: ${storage}`, `media-src 'self' blob: ${storage}`, 'worker-src \'self\' blob:',
  'style-src \'self\' \'unsafe-inline\'', 'object-src \'none\'', 'base-uri \'none\'', 'form-action \'self\'', 'frame-ancestors \'none\'',
].join('; ');
await writeFile(resolve(output, 'config.json'), JSON.stringify({
  version: 3,
  routes: [
    {
      src: '/(.*)',
      headers: {
        'Content-Security-Policy': policy,
        'Permissions-Policy': 'camera=(self), microphone=(), geolocation=()',
        'Referrer-Policy': 'strict-origin-when-cross-origin',
        'Strict-Transport-Security': 'max-age=63072000',
        'X-Content-Type-Options': 'nosniff',
        'X-Frame-Options': 'DENY',
      },
      continue: true,
    },
    { src: '/assets/(.*)', headers: { 'Cache-Control': 'public, max-age=31536000, immutable' }, continue: true },
    { src: '/api/(.*)', dest: '/api' },
    { src: '/(?:sign-in|register|what-the-doctor-asked-for)/?', dest: '/index.html' },
    { handle: 'filesystem' },
    { src: '/(.*)', status: 404, dest: '/index.html' },
  ],
}));
