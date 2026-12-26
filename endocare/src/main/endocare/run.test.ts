import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

import { inputArgs, runTool, ToolError } from './run.ts';

const ffmpegDir = process.env['ENDOCARE_FFMPEG_DIR'] ?? join(process.env['LOCALAPPDATA'] ?? '', 'Microsoft/WinGet/Packages/Gyan.FFmpeg_Microsoft.Winget.Source_8wekyb3d8bbwe/ffmpeg-9.0.2-full_build/bin');
// Paced to real time, so it would run for a minute if nothing stopped it.
const endless = ['-v', 'error', '-re', '-f', 'lavfi', '-i', 'color=d=60', '-f', 'null', '-'];

describe('runTool', () => {
  it('stops on abort and on timeout', async () => {
    const controller = new AbortController();
    const running = runTool('ffmpeg', endless, { ffmpegDir, signal: controller.signal, onProgress: () => controller.abort() });
    await expect(running).rejects.toThrow(/abort/iu);
    await expect(runTool('ffmpeg', endless, { ffmpegDir, timeoutMs: 300 })).rejects.toThrow(/too long/u);
  });

  it('keeps the end of stderr, out of sight of logs', async () => {
    const error: unknown = await runTool('ffprobe', ['-v', 'error', ...inputArgs(String.raw`C:\nowhere\x.mp4`)], { ffmpegDir }).catch((error_: unknown) => error_);
    expect(error).toBeInstanceOf(ToolError);
    expect((error as ToolError).stderr).toContain('nowhere');
    expect(JSON.stringify(error)).not.toContain('nowhere');
  });

  it('says so when FFmpeg is missing', async () => {
    await expect(runTool('ffmpeg', [], { ffmpegDir: String.raw`C:\nowhere` })).rejects.toThrow('FFmpeg is missing. Reinstall EndoCare.');
  });
});
