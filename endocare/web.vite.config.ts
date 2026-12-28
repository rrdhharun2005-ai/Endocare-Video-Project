// The browser demo for GitHub Pages: the app's screens over src/web/bridge.ts. It is never part of the installed app.
import { resolve } from 'node:path';
import react from '@vitejs/plugin-react';
import type { Plugin } from 'vite';
import { defineConfig } from 'vite';

const contract = resolve(import.meta.dirname, 'src/common/endocare/types.ts').replaceAll('\\', '/');
const web = resolve(import.meta.dirname, 'src/web').replaceAll('\\', '/');

/** The page keeps its own addresses for media, where the installed app has a protocol for them. */
export const mediaFromPage: Plugin = {
  name: 'endocare-web-contract',
  enforce: 'pre',
  async resolveId(source, importer, options) {
    if (!source.endsWith('/types.ts') || importer == null || importer.replaceAll('\\', '/').startsWith(web)) return null;
    // Vite hands plugins their context this way
    // eslint-disable-next-line unicorn-js/no-this-outside-of-class
    const found = await this.resolve(source, importer, { ...options, skipSelf: true });
    return found?.id.replaceAll('\\', '/') === contract ? `${web}/types.ts` : null;
  },
};

export default defineConfig({
  root: 'src/web',
  base: './',
  plugins: [react(), mediaFromPage],
  build: { target: 'es2024', outDir: '../../dist-web', emptyOutDir: true, assetsInlineLimit: 0 },
});
