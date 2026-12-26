// Fails when EndoCare's code, or its built main process, uses something the app must never use.
//   node script/endocare/check.ts [out folder, default "out"]   (build first)
import { existsSync } from 'node:fs';
import { readdir, readFile } from 'node:fs/promises';
import { join, resolve, sep } from 'node:path';

const project = resolve(import.meta.dirname, '../..');
const sources = ['src/common/endocare', 'src/main/endocare', 'src/preload/endocare.ts', 'src/renderer/endocare', 'endocare.vite.config.ts'];

const rules: [what: string, pattern: RegExp][] = [
  ['HTML built from text', /\b(?:innerHTML|outerHTML|insertAdjacentHTML|dangerouslySetInnerHTML)\b/u],
  ['code built from text', /(?<![.\w])eval\s*\(|\bnew\s+Function\s*\(/u],
  ['a shell', /\bshell\s*:\s*true\b|(?<![.\w])(?:exec|execSync)\s*\(|import\s*\{[^}]*\bexec(?:Sync)?\b[^}]*\}\s*from\s*['"](?:node:)?child_process/u],
  ['Node in the window', /\bnodeIntegration(?:InWorker|InSubFrames)?\s*:\s*true|\b(?:contextIsolation|sandbox|webSecurity)\s*:\s*false|\ballowRunningInsecureContent\s*:\s*true/u],
  ['@electron/remote', /@electron\/remote/u],
  ['a network module', /(?:from\s+|import\(\s*|require\(\s*)['"](?:node:)?(?:http|https|http2|net|tls|dgram)['"]/u],
  ['a network request', /(?<![.\w])fetch\s*\(|\b(?:XMLHttpRequest|WebSocket|EventSource|sendBeacon|openExternal)\b|\bnet\.(?:fetch|request)\b|https?:\/\/(?!www\.w3\.org\/)/u],
  ['a listening port', /\.listen\s*\(/u],
];

/** Text that only LosslessCut's editor window or its HTTP API would leave in a bundle. */
const lossless = ['@electron/remote', 'nodeIntegration: true', 'contextIsolation: false', 'from "express"', 'require("express")', 'from "node:http"', 'require("node:http")', 'from "morgan"', 'the HTTP API'];

async function filesIn(path: string): Promise<string[]> {
  if (/\.[a-z]+$/u.test(path)) return [path];
  const entries = await readdir(path, { withFileTypes: true, recursive: true });
  return entries.filter((entry) => entry.isFile()).map((entry) => join(entry.parentPath, entry.name));
}

const comment = /^\s*(?:\/\/|\*|\/\*).*$/u;

async function checkSource(path: string) {
  const lines = (await readFile(path, 'utf8')).split('\n').map((line) => (comment.test(line) ? '' : line));
  const text = lines.join('\n');
  return rules.flatMap(([what, pattern]) => {
    const found = pattern.exec(text);
    return found == null ? [] : [`${path.slice(project.length + 1).split(sep).join('/')}:${text.slice(0, found.index).split('\n').length}: ${what}`];
  });
}

async function checkBundle(out: string) {
  const main = join(out, 'main');
  if (!existsSync(join(main, 'endocare.js'))) return [`${main}: no built EndoCare here. Build it first.`];
  const bundles = (await filesIn(main)).filter((path) => path.endsWith('.js'));
  const found = await Promise.all(bundles.map(async (path) => {
    const text = await readFile(path, 'utf8');
    return lossless.filter((marker) => text.includes(marker)).map((marker) => `${path}: LosslessCut code in the bundle (${marker})`);
  }));
  return found.flat();
}

const files = (await Promise.all(sources.map((source) => filesIn(join(project, source))))).flat()
  .filter((path) => /\.(?:ts|tsx|html|css)$/u.test(path) && !/\.test\.tsx?$/u.test(path));
const problems = [...(await Promise.all(files.map((path) => checkSource(path)))).flat(), ...await checkBundle(resolve(project, process.argv[2] ?? 'out'))];

if (problems.length > 0) {
  console.error(problems.join('\n'));
  process.exitCode = 1;
} else {
  console.log(`${files.length} files and the main bundle are clean.`);
}
