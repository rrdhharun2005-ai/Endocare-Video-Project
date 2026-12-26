// Writes security/sbom.cdx.json (CycloneDX) for what EndoCare ships: runtime packages, Electron, FFmpeg and fonts.
//   node script/endocare/sbom.ts [--audit <file>]
// --audit takes the output of `yarn npm audit --all --recursive --json` and fails if a shipped component is in it.
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { mkdir, readdir, readFile, writeFile } from 'node:fs/promises';
import { builtinModules } from 'node:module';
import { join, resolve } from 'node:path';
import { parseArgs } from 'node:util';

const project = resolve(import.meta.dirname, '../..');
const { values } = parseArgs({ options: { audit: { type: 'string' } } });

interface Locked { name: string, version: string, checksum: string, dependencies: [string, string][] }
interface Component {
  type: 'library' | 'framework' | 'application' | 'file'
  name: string
  version: string
  purl?: string
  licenses: { expression: string }[]
  hashes?: { alg: 'SHA-256', content: string }[]
  properties?: { name: string, value: string }[]
}

/** Licences that may be combined into a GPL-2.0-only program. */
const compatible = new Set(['MIT', 'ISC', '0BSD', 'BSD-2-Clause', 'BSD-3-Clause', 'Zlib', 'Unlicense', 'CC0-1.0', 'MPL-2.0', 'LGPL-2.1-only', 'LGPL-2.1-or-later', 'GPL-2.0-only', 'GPL-2.0-or-later']);

const read = (path: string) => readFile(join(project, path), 'utf8');
const json = async (path: string) => JSON.parse(await read(path)) as Record<string, unknown>;
const sha256 = async (path: string) => createHash('sha256').update(await readFile(path)).digest('hex');
const note = (value: string) => ({ name: 'endocare:note', value });

/** The indented "name: range" lines under "dependencies:" */
function dependenciesIn(lines: string[]): [string, string][] {
  const from = lines.indexOf('  dependencies:');
  if (from === -1) return [];
  const rest = lines.slice(from + 1);
  const end = rest.findIndex((line) => !line.startsWith(' '.repeat(4)));
  return rest.slice(0, end === -1 ? rest.length : end).flatMap((line) => {
    const match = /^ {4}"?([^":]+)"?: "?([^"]+)"?$/u.exec(line);
    return match == null ? [] : [[match[1]!, match[2]!] as [string, string]];
  });
}

/** yarn.lock by descriptor, such as "react@npm:^19.2.6" */
async function lockfile() {
  const byDescriptor = new Map<string, Locked>();
  const text = await read('yarn.lock');
  const blocks = text.split(/\r?\n\r?\n/u);
  for (const block of blocks) {
    const [head = '', ...lines] = block.split(/\r?\n/u);
    const version = lines.find((line) => line.startsWith('  version: '))?.slice(11).replaceAll('"', '');
    if (version == null || !head.startsWith('"')) continue;
    const descriptors = head.slice(1, -2).split(', ');
    const dependencies = dependenciesIn(lines);
    const checksum = lines.find((line) => line.startsWith('  checksum: '))?.slice(12) ?? '';
    const locked = { name: descriptors[0]!.slice(0, descriptors[0]!.lastIndexOf('@')), version, checksum, dependencies };
    for (const descriptor of descriptors) byDescriptor.set(descriptor, locked);
  }
  return byDescriptor;
}

/** The packages EndoCare's own code imports, which is what the build bundles or loads. */
async function imported() {
  const names = new Set<string>();
  for (const folder of ['src/common/endocare', 'src/main/endocare', 'src/preload', 'src/renderer/endocare']) {
    const entries = await readdir(join(project, folder), { withFileTypes: true, recursive: true });
    for (const entry of entries) {
      if (!/\.tsx?$/u.test(entry.name) || /\.(?:test|d)\.tsx?$/u.test(entry.name) || (folder === 'src/preload' && entry.name !== 'endocare.ts')) continue;
      const text = await readFile(join(entry.parentPath, entry.name), 'utf8');
      const statements = text.matchAll(/^(?:import|export)\s+(type\s+)?(?:[^'"]*?\sfrom\s+)?['"]([^.'"][^'"]*)['"]/gmu);
      for (const [, type, specifier = ''] of statements) {
        const name = specifier.split('/').slice(0, specifier.startsWith('@') ? 2 : 1).join('/');
        if (type == null && !specifier.startsWith('node:') && !builtinModules.includes(name) && name !== 'electron') names.add(name);
      }
    }
  }
  return names.values().toArray();
}

async function packages(): Promise<Component[]> {
  const [locked, manifest] = await Promise.all([lockfile(), json('package.json')]);
  const ranges = { ...manifest['devDependencies'] as object, ...manifest['dependencies'] as object } as Record<string, string>;
  const find = (name: string, range: string) => {
    const found = locked.get(`${name}@${range}`) ?? locked.get(`${name}@npm:${range}`);
    if (found == null) throw new Error(`${name}@${range} is not in yarn.lock`);
    return found;
  };
  const shipped = new Map<string, Locked>();
  const add = (entry: Locked) => {
    if (shipped.has(`${entry.name}@${entry.version}`)) return;
    shipped.set(`${entry.name}@${entry.version}`, entry);
    entry.dependencies.forEach(([name, range]) => add(find(name, range)));
  };
  const roots = await imported();
  for (const name of roots) {
    if (ranges[name] == null) throw new Error(`${name} is imported but not in package.json`);
    add(find(name, ranges[name]));
  }
  const entries = Array.from(shipped, ([, entry]) => entry);
  return Promise.all(entries.map(async ({ name, version, checksum }) => {
    const installed = await json(`node_modules/${name}/package.json`);
    const properties = [{ name: 'yarn:checksum', value: checksum }, ...(name === 'react-icons' ? [note('Only the Lucide icons are used (ISC).')] : [])];
    return { type: 'library', name, version, purl: `pkg:npm/${name}@${version}`, licenses: [{ expression: typeof installed['license'] === 'string' ? installed['license'] : 'UNKNOWN' }], properties } satisfies Component;
  }));
}

async function electron(): Promise<Component> {
  const [installed, checksums] = await Promise.all([json('node_modules/electron/package.json'), json('node_modules/electron/checksums.json')]);
  const version = String(installed['version']);
  const archive = `electron-v${version}-win32-x64.zip`;
  return {
    type: 'framework',
    name: 'electron',
    version,
    purl: `pkg:npm/electron@${version}`,
    licenses: [{ expression: 'MIT' }],
    hashes: [{ alg: 'SHA-256', content: String(checksums[archive]) }],
    properties: [note(`Hash of ${archive}. Carries Chromium and Node.js, whose notices are in LICENSES.chromium.html and must ship with it.`)],
  };
}

async function ffmpeg(): Promise<Component[]> {
  const exe = process.platform === 'win32' ? '.exe' : '';
  const own = join(project, 'ffmpeg', `${process.platform}-${process.arch}`);
  const folder = [process.env['ENDOCARE_FFMPEG_DIR'], join(own, 'lib'), own].find((path) => path != null && existsSync(join(path, `ffmpeg${exe}`)));
  if (folder == null) throw new Error('No FFmpeg found. Set ENDOCARE_FFMPEG_DIR.');
  const output = execFileSync(join(folder, `ffmpeg${exe}`), ['-version'], { encoding: 'utf8' });
  const version = /^ffmpeg version (\S+)/u.exec(output)?.[1] ?? 'unknown';
  if (output.includes('--enable-nonfree')) throw new Error('This FFmpeg is nonfree and may not be distributed.');
  let licence = 'LGPL-2.1-or-later';
  if (output.includes('--enable-gpl')) licence = output.includes('--enable-version3') ? 'GPL-3.0-or-later' : 'GPL-2.0-or-later';
  const binaries = (await readdir(folder)).filter((name) => /^(?:ff(?:mpeg|probe)(?:\.exe)?|.*\.(?:dll|so[.\d]*))$/u.test(name)).toSorted((a, b) => a.localeCompare(b));
  return Promise.all(binaries.map(async (name) => ({
    type: name.startsWith('ff') ? 'application' : 'library',
    name,
    version,
    licenses: [{ expression: licence }],
    hashes: [{ alg: 'SHA-256', content: await sha256(join(folder, name)) }],
    properties: [note('FFmpeg runs as a separate program. Its licence text and source offer must ship with it.')],
  } satisfies Component)));
}

async function fonts(): Promise<Component[]> {
  const folder = 'src/renderer/endocare/fonts';
  const files = (await readdir(join(project, folder))).filter((name) => /\.(?:ttf|otf|woff2?)$/u.test(name)).toSorted((a, b) => a.localeCompare(b));
  return Promise.all(files.map(async (name) => ({
    type: 'file',
    name,
    version: '14.000',
    licenses: [{ expression: 'OFL-1.1' }],
    hashes: [{ alg: 'SHA-256', content: await sha256(join(project, folder, name)) }],
    properties: [note(existsSync(join(project, folder, 'OFL.txt')) ? 'OFL.txt is beside the font.' : 'OFL.txt is missing and must ship with the font.')],
  } satisfies Component)));
}

/** Audit findings, one JSON object a line, that name a shipped version. */
async function shippedFindings(path: string, components: Component[]) {
  const lines = (await readFile(path, 'utf8')).split('\n').filter((line) => line.trim() !== '');
  return lines.map((line) => JSON.parse(line) as { value: string, children: { Issue: string, 'Tree Versions': string[] } })
    .filter(({ value, children }) => components.some((component) => component.name === value && children['Tree Versions'].includes(component.version)))
    .map(({ value, children }) => `${value}: ${children.Issue}`);
}

const libraries = await packages();
const components = [...libraries, await electron(), ...await ffmpeg(), ...await fonts()];
const { version } = await json('package.json');
const bom = {
  bomFormat: 'CycloneDX',
  specVersion: '1.6',
  version: 1,
  metadata: { component: { type: 'application', name: 'EndoCare', version: String(version), licenses: [{ expression: 'GPL-2.0-only' }] } },
  components,
};
await mkdir(join(project, 'security'), { recursive: true });
await writeFile(join(project, 'security/sbom.cdx.json'), `${JSON.stringify(bom, null, 2)}\n`);
console.log(`security/sbom.cdx.json: ${components.length} components`);

// Code bundled into the app has to be compatible. Programs and fonts beside it are aggregation, but still worth seeing.
const flagged = components.filter((component) => !compatible.has(component.licenses[0]!.expression));
flagged.forEach(({ name, licenses }) => console.log(`check licence: ${name} is ${licenses[0]!.expression}`));
const incompatible = libraries.filter((library) => !compatible.has(library.licenses[0]!.expression));
const findings = values.audit == null ? [] : await shippedFindings(values.audit, components);
incompatible.forEach(({ name }) => console.error(`Not compatible with GPL-2.0-only: ${name}`));
findings.forEach((finding) => console.error(`Known advisory in a shipped component: ${finding}`));
if (incompatible.length > 0 || findings.length > 0) process.exitCode = 1;
