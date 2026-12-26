import { addSampleCases, bridge } from './bridge.ts';

Object.assign(globalThis, { endocare: bridge });
await addSampleCases();
await import('../renderer/endocare/main.tsx');
