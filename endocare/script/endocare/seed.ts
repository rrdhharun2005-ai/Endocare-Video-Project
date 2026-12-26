// Fills a storage folder with made-up cases, for demos: node script/endocare/seed.ts <profile> <storage> <samples>
import { randomUUID } from 'node:crypto';
import { mkdir, readdir } from 'node:fs/promises';
import { join, resolve } from 'node:path';

import { createMedia } from '../../src/main/endocare/media.ts';
import { createStore } from '../../src/main/endocare/store.ts';

const [profile, storage, samples] = process.argv.slice(2).map((path) => resolve(path));
if (profile == null || storage == null || samples == null) throw new Error('Give a profile, storage and samples folder');
const ffmpegDir = process.env['ENDOCARE_FFMPEG_DIR'] ?? resolve(import.meta.dirname, '../../ffmpeg/win32-x64/lib');

await Promise.all([mkdir(profile, { recursive: true }), mkdir(storage, { recursive: true })]);
const store = await createStore({ settingsFile: join(profile, 'settings.json'), defaultRoot: storage });
const media = createMedia({ cacheDir: join(profile, 'posters'), ffmpegDir });
const [department] = store.settings().departments;
const paths = (await readdir(samples)).filter((name) => name.endsWith('.mp4')).map((name) => join(samples, name));

const review = await store.create({ patient: { hospitalNumber: 'DEMO-1001', name: 'Asha Rao', age: 54, sex: 'F' }, departmentId: department!.id, procedure: 'Colonoscopy', doctor: 'Dr Mehta' });
const { files } = await media.offer(paths);
const { recordings } = await store.folders(review.id);
const tracks = await media.importFiles(recordings, files.map(({ token }, i) => {
  const channel = department!.channels[i % department!.channels.length]!;
  return { token, channelId: channel.id, channelName: channel.name };
}), { signal: new AbortController().signal, progress: () => { /* nobody is watching */ } });
await store.update(review.id, { action: 'video.import', detail: `${tracks.length} files` }, (draft) => {
  draft.tracks.push(...tracks);
  draft.cuts.push({ id: randomUUID(), in: 12, out: 20, by: 'user', acceptedBy: 'demo', createdAt: new Date().toISOString(), restoredAt: null });
});
await store.create({ patient: { hospitalNumber: 'DEMO-1002', name: 'Ravi Kumar', age: 61, sex: 'M' }, departmentId: department!.id, procedure: 'Upper GI endoscopy', doctor: 'Dr Iyer' });
console.log('2 cases in', storage);
