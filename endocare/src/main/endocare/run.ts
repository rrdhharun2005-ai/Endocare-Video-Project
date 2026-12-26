// The one way to run FFmpeg and FFprobe: an argument list, no shell, bounded output, always killable.
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { join } from 'node:path';

import { UserError } from './services.ts';

export type Tool = 'ffmpeg' | 'ffprobe';

export interface RunOptions {
  signal?: AbortSignal | undefined
  /** Defaults to ten minutes. 0 means no limit, for a recording. */
  timeoutMs?: number | undefined
  /** Called with the seconds of output written so far */
  onProgress?: ((seconds: number) => void) | undefined
  /** Takes over stdout, so it is not collected */
  onStdout?: ((chunk: Buffer) => void) | undefined
  /** Where the tools are. Left out, the app's own FFmpeg is used. */
  ffmpegDir?: string | undefined
}

export interface ToolOutput { stdout: string, stderr: string }

export class ToolError extends Error {
  override name = 'ToolError';

  declare readonly stderr: string;

  constructor(message: string, stderr: string) {
    super(message);
    // Not enumerable: FFmpeg quotes file names, which must not drift into logs.
    Object.defineProperty(this, 'stderr', { value: stderr });
  }
}

const STDERR_LIMIT = 8 * 1024;
const STDOUT_LIMIT = 16 * 1024 * 1024;
const DEFAULT_TIMEOUT = 10 * 60 * 1000;

/** Containers we accept. Playlists and scripts, which can point at other files, are not among them. */
export const containers = 'mov,mp4,matroska,avi,asf,mpeg,mpegts';

/** A path as an FFmpeg argument that can't be read as an option or a protocol */
export const fileArg = (path: string) => `file:${path}`;

/** An input that can reach only local files. Options such as -ss go before these. */
export const inputArgs = (path: string, formats = containers) => ['-protocol_whitelist', 'file,pipe', '-format_whitelist', formats, '-i', fileArg(path)];

export async function toolPath(tool: Tool, ffmpegDir?: string): Promise<string> {
  let path: string | null;
  if (ffmpegDir == null) {
    // files.ts needs Electron, which tests run without.
    const { ffmpegPath } = await import('./files.ts');
    path = ffmpegPath(tool);
  } else {
    path = join(ffmpegDir, process.platform === 'win32' ? `${tool}.exe` : tool);
    if (!existsSync(path)) path = null;
  }
  if (path == null) throw new UserError('FFmpeg is missing. Reinstall EndoCare.');
  return path;
}

/** Feeds `-progress pipe:1` text to the callback as seconds written. */
function progressReader(onProgress: (seconds: number) => void) {
  let pending = '';
  return (chunk: Buffer) => {
    const lines = (pending + chunk.toString()).split('\n');
    pending = lines.pop() ?? '';
    for (const line of lines) {
      const match = /^out_time_us=(\d+)/u.exec(line);
      if (match != null) onProgress(Number(match[1]) / 1e6);
    }
  };
}

export async function runTool(tool: Tool, args: string[], { signal, timeoutMs = DEFAULT_TIMEOUT, onProgress, onStdout, ffmpegDir }: RunOptions = {}): Promise<ToolOutput> {
  const path = await toolPath(tool, ffmpegDir);
  signal?.throwIfAborted();
  const prefix = tool === 'ffmpeg' ? ['-nostdin', ...(onProgress == null ? [] : ['-progress', 'pipe:1', '-nostats'])] : [];

  return new Promise((resolve, reject) => {
    const child = spawn(path, [...prefix, ...args], { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
    const collected: Buffer[] = [];
    let size = 0;
    let stderr = Buffer.alloc(0);
    let failure: Error | undefined;

    const stop = (error: Error) => {
      failure ??= error;
      child.kill('SIGKILL');
    };
    const onAbort = () => stop(signal?.reason instanceof Error ? signal.reason : new Error('Aborted'));
    signal?.addEventListener('abort', onAbort, { once: true });
    const timer = timeoutMs > 0 ? setTimeout(() => stop(new ToolError(`${tool} took too long`, stderr.toString())), timeoutMs) : undefined;

    const readProgress = onProgress == null ? undefined : progressReader(onProgress);
    child.stdout.on('data', (chunk: Buffer) => {
      try {
        readProgress?.(chunk);
        onStdout?.(chunk);
      } catch (error) {
        stop(error instanceof Error ? error : new Error(String(error)));
      }
      if (readProgress != null || onStdout != null) return;
      size += chunk.length;
      if (size > STDOUT_LIMIT) stop(new ToolError(`${tool} wrote too much`, ''));
      else collected.push(chunk);
    });
    child.stderr.on('data', (chunk: Buffer) => {
      stderr = Buffer.concat([stderr, chunk]).subarray(-STDERR_LIMIT);
    });
    child.on('error', (error) => { failure ??= error; });
    // 'close', not 'exit': by then the files are released and can be removed.
    child.on('close', (code) => {
      clearTimeout(timer);
      signal?.removeEventListener('abort', onAbort);
      if (failure != null) reject(failure);
      else if (code === 0) resolve({ stdout: Buffer.concat(collected).toString(), stderr: stderr.toString() });
      else reject(new ToolError(`${tool} stopped with code ${code}`, stderr.toString()));
    });
  });
}
