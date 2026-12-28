// The online app: the same screens as the installed app, over src/online/bridge.ts. Built by script/endocare/buildVercel.ts.
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

import { mediaFromPage } from './web.vite.config.ts';

export default defineConfig({
  root: 'src/online',
  plugins: [react(), mediaFromPage],
  build: { target: 'es2024', outDir: '../../dist-online', emptyOutDir: true, assetsInlineLimit: 0 },
});
