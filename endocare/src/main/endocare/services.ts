// The parts of the main process and what each promises the others. ipc.ts wires them together.
import type {
  AuditEntry, CaptureDevice, CaseFile, CaseSummary, Department, EndoCareEvents, ExportMode, ExportRecord, IdleState, Integrity,
  NewCase, PickResult, RecordingStatus, Settings, Still, Track, TrashEntry,
} from '../../common/endocare/types.ts';

/** An error whose message was written for the person at the screen. Anything else is logged and shown as a general failure. */
export class UserError extends Error {
  override name = 'UserError';
}

export type Emit = <K extends keyof EndoCareEvents>(event: K, payload: EndoCareEvents[K]) => void;

export interface CaseFolders { root: string, recordings: string, stills: string, exports: string }

export interface Store {
  settings: () => Settings
  saveDepartments: (departments: Department[]) => Promise<Settings>
  /** Switches to another folder and re-reads the cases in it */
  setStorageRoot: (root: string) => Promise<Settings>

  list: () => Promise<CaseSummary[]>
  trash: () => Promise<TrashEntry[]>
  create: (input: NewCase) => Promise<CaseFile>
  get: (caseId: string) => Promise<CaseFile>
  /** Absolute folders of a case. Built from the index, never from the caller's text. */
  folders: (caseId: string) => Promise<CaseFolders>
  /**
  The only way to change a case. Calls for one case run one after another; `change` edits a copy, which is checked,
  written to a temp file, flushed, renamed over case.json and then logged. If anything throws, nothing changed.
  */
  update: (caseId: string, log: { action: string, detail: string }, change: (draft: CaseFile) => void) => Promise<CaseFile>
  /** Append-only, hash-chained. Never put a patient's name in detail. */
  log: (entry: { action: string, caseId: string | null, detail: string }) => Promise<void>
  audit: (caseId: string | null) => Promise<{ entries: AuditEntry[], intact: boolean }>
}

export interface JobContext { signal: AbortSignal, progress: (fraction: number, label: string) => void }

export interface Media {
  /** Checks each file really is a video FFmpeg can read, and swaps its path for a token that works once within the hour. */
  offer: (paths: string[]) => Promise<PickResult>
  /** Copies into `folder`, hashes, makes a playable copy if needed. Returns tracks for the caller to store. On failure or abort, leaves nothing behind. */
  importFiles: (folder: string, files: { token: string, channelId: string, channelName: string }[], job: JobContext) => Promise<Track[]>
  /** Turns a finished recording already in `folder` into a track */
  describe: (folder: string, file: string, channel: { id: string, name: string }, offset: number, source: Track['source']) => Promise<Track>
  still: (recording: string, fileTime: number, output: string) => Promise<void>
  /** Path of a cached JPEG of an early frame, made on first use inside cacheDir */
  poster: (recording: string, cacheKey: string) => Promise<string>
  findIdleEnd: (folders: CaseFolders, tracks: Track[], options: Settings['idle'], job: JobContext) => Promise<IdleState>
  exportCase: (folders: CaseFolders, file: CaseFile, options: { mode: ExportMode, trackIds: string[] }, job: JobContext) => Promise<ExportRecord>
  verify: (folders: CaseFolders, tracks: Track[], job: JobContext) => Promise<Integrity[]>
}

export interface Recorder {
  devices: () => Promise<CaptureDevice[]>
  status: () => RecordingStatus | null
  start: (caseId: string, folder: string, department: Department) => Promise<RecordingStatus>
  /** Remembers the moment. Returns the status with the new count. */
  mark: () => RecordingStatus
  /** Stops every channel, remuxes MKV to MP4, and hands back the tracks and the marked times (case time). */
  stop: () => Promise<{ caseId: string, tracks: Track[], marks: number[] }>
  /** Finishes MKV files left behind by a crash or power cut. */
  recover: (folder: string, department: { channels: { id: string, name: string }[] }) => Promise<Track[]>
  /** Called when the app quits: stop cleanly, keep the files. */
  dispose: () => Promise<void>
}

export type NewStill = Pick<Still, 'trackId' | 't'>;
