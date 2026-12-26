// Builds EndoCare only. LosslessCut's window, which runs with Node switched on, is left out.
import react from '@vitejs/plugin-react';
import { defineConfig } from 'electron-vite';

const outDir = process.env['ENDOCARE_OUT'] ?? 'out';

export default defineConfig({
  main: {
    // zod is bundled, so nothing from node_modules has to ship
    build: { target: 'node24.22', outDir: `${outDir}/main`, externalizeDeps: { exclude: ['zod'] }, rollupOptions: { input: { endocare: 'src/main/endocare/main.ts' } } },
  },
  preload: {
    build: { target: 'node24.22', outDir: `${outDir}/preload`, rollupOptions: { input: { endocare: 'src/preload/endocare.ts' }, output: { format: 'cjs', entryFileNames: '[name].cjs' } } },
  },
  renderer: {
    root: 'src/renderer/endocare',
    plugins: [react()],
    build: { target: 'chrome156', outDir: `${outDir}/renderer`, emptyOutDir: true, modulePreload: false, assetsInlineLimit: 0, rollupOptions: { input: 'src/renderer/endocare/index.html' } },
  },
});
