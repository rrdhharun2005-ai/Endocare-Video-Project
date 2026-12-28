// Builds the online demo and its API into .vercel/output, ready for `vercel deploy --prebuilt`.
//   SITE_URL=https://example.vercel.app/ node script/endocare/buildVercel.ts
import { readFile, rm, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import type { Plugin } from 'vite';
import { build } from 'vite';

const site = process.env['SITE_URL'];
if (site == null || !/^https:\/\/[\w.-]+\/$/u.test(site)) throw new Error('Set SITE_URL, like https://example.vercel.app/');
const root = resolve(import.meta.dirname, '../..');
const output = resolve(root, '.vercel/output');
const pages = 'https://rrdhharun2005-ai.github.io/Endocare-Video-Project/';
const pagesNote = 'Nothing is uploaded, and a reload starts afresh.';

/** The page is written for GitHub Pages, where nothing is saved */
const wording: Plugin = {
  name: 'endocare-vercel-wording',
  transformIndexHtml: (html) => {
    if (!html.includes(pages) || !html.includes(pagesNote)) throw new Error('index.html changed: check its links and what it says about saving');
    return html.replaceAll(pages, () => site).replace(pagesNote, 'Please don’t enter real ones. Case details you change are saved online for this browser, and videos you add never leave it.');
  },
};

await rm(output, { recursive: true, force: true });
process.env['VITE_SAVES'] = 'yes';
await build({ configFile: resolve(root, 'web.vite.config.ts'), root: resolve(root, 'src/web'), plugins: [wording], build: { outDir: resolve(output, 'static') } });

const missing = resolve(output, 'static/404.html');
await writeFile(missing, (await readFile(missing, 'utf8')).replace('href="/Endocare-Video-Project/"', 'href="/"'));

const api = resolve(output, 'functions/api.func');
await build({
  configFile: false,
  root,
  ssr: { noExternal: true },
  build: { ssr: 'src/server/api.ts', target: 'node24', outDir: api, copyPublicDir: false, rollupOptions: { output: { entryFileNames: 'index.mjs' } } },
});
// Next to the database in Singapore
await writeFile(resolve(api, '.vc-config.json'), JSON.stringify({ runtime: 'nodejs24.x', handler: 'index.mjs', launcherType: 'Nodejs', shouldAddHelpers: false, regions: ['sin1'], maxDuration: 15 }));
await writeFile(resolve(output, 'config.json'), JSON.stringify({
  version: 3,
  routes: [
    { src: '/(.*)', headers: { 'X-Content-Type-Options': 'nosniff', 'X-Frame-Options': 'DENY', 'Referrer-Policy': 'strict-origin-when-cross-origin' }, continue: true },
    { src: '/assets/(.*)', headers: { 'Cache-Control': 'public, max-age=31536000, immutable' }, continue: true },
    { src: '/api/(.*)', dest: '/api' },
    { handle: 'filesystem' },
    { src: '/(.*)', status: 404, dest: '/404.html' },
  ],
}));
