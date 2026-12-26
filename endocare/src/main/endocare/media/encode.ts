// H.264 settings, falling back to a hardware encoder when FFmpeg was built without libx264.
import { runTool, ToolError } from '../run.ts';
import { UserError } from '../services.ts';

const candidates = [
  ['-c:v', 'libx264', '-preset', 'veryfast', '-crf', '18'],
  ['-c:v', 'h264_nvenc', '-preset', 'p4', '-cq', '19', '-b:v', '0'],
  ['-c:v', 'h264_qsv', '-global_quality', '19'],
  ['-c:v', 'h264_mf', '-b:v', '12M'],
];

const found = new Map<string, Promise<string[]>>();

async function firstWorking(ffmpegDir: string | undefined) {
  for (const encoder of candidates) {
    try {
      await runTool('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'color=s=320x240:d=0.1', ...encoder, '-pix_fmt', 'yuv420p', '-f', 'null', '-'], { ffmpegDir, timeoutMs: 30_000 });
      return [...encoder, '-pix_fmt', 'yuv420p'];
    } catch (error) {
      if (!(error instanceof ToolError)) throw error;
    }
  }
  throw new UserError('This FFmpeg can\'t make H.264 video. Reinstall EndoCare.');
}

export function h264Args(ffmpegDir: string | undefined): Promise<string[]> {
  const key = ffmpegDir ?? '';
  let args = found.get(key);
  if (args == null) {
    args = firstWorking(ffmpegDir);
    found.set(key, args);
    args.catch(() => found.delete(key));
  }
  return args;
}
