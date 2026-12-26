// Builds the Windows installer into dist-endocare:
//   node script/endocare/package.ts
import { spawnSync } from 'node:child_process';
import { copyFile, mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

const project = resolve(import.meta.dirname, '../..');
const resources = join(project, 'build-endocare');
const licenses = join(resources, 'licenses');
const bundled = ['react', 'react-dom', 'scheduler', 'react-icons', 'zod'];

function run(script: string, ...args: string[]) {
  const { status } = spawnSync(process.execPath, [join(project, script), ...args], { cwd: project, stdio: 'inherit' });
  if (status !== 0) throw new Error(`${script} failed`);
}

await mkdir(licenses, { recursive: true });
await copyFile(join(import.meta.dirname, 'icon.png'), join(resources, 'icon.png'));

const notices = await Promise.all(bundled.map(async (name) => `${name}\n\n${await readFile(join(project, 'node_modules', name, 'LICENSE'), 'utf8')}`));
await Promise.all([
  writeFile(join(licenses, 'third-party.txt'), notices.join(`\n${'-'.repeat(72)}\n\n`)),
  copyFile(join(project, 'LICENSE'), join(licenses, 'EndoCare-GPL-2.0.txt')),
  copyFile(join(project, 'ffmpeg/win32-x64/LICENSE.txt'), join(licenses, 'FFmpeg.txt')),
  copyFile(join(project, 'src/renderer/endocare/fonts/OFL.txt'), join(licenses, 'Google-Sans-OFL.txt')),
]);

run('node_modules/electron-vite/bin/electron-vite.js', 'build', '-c', 'endocare.vite.config.ts', '--logLevel', 'warn');
run('script/endocare/check.ts');

// Editors built on Electron lock any app.asar in a folder they watch, so the work happens elsewhere.
const work = await mkdtemp(join(tmpdir(), 'endocare-build-'));
const output = join(project, 'dist-endocare');
try {
  run('node_modules/electron-builder/cli.js', '--config', 'electron-builder.endocare.yml', `-c.directories.output=${work}`, '--win');
  await mkdir(output, { recursive: true });
  const installers = (await readdir(work)).filter((name) => name.endsWith('.exe'));
  for (const name of installers) await copyFile(join(work, name), join(output, name));
} finally {
  await rm(work, { recursive: true, force: true, maxRetries: 5, retryDelay: 500 });
}
