// Which FFmpeg to run, and the one way to run it: an argument list, never a shell.
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { app } from 'electron';

const exe = process.platform === 'win32' ? '.exe' : '';

/** Packaged builds only use the FFmpeg they shipped with. In development ENDOCARE_FFMPEG_DIR can point elsewhere. */
export function ffmpegPath(tool: 'ffmpeg' | 'ffprobe'): string | null {
  const folders = app.isPackaged
    ? [process.resourcesPath]
    : [process.env['ENDOCARE_FFMPEG_DIR'], join(app.getAppPath(), 'ffmpeg', `${process.platform}-${process.arch}`), join(app.getAppPath(), 'ffmpeg', `${process.platform}-${process.arch}`, 'lib')];
  return folders.filter((folder) => folder != null).map((folder) => join(folder, tool + exe)).find((path) => existsSync(path)) ?? null;
}
