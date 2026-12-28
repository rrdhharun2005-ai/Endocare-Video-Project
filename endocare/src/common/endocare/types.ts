// The contract between the EndoCare window and the main process.
// Types and names only: the sandboxed preload imports this file, so it must not import anything.

export interface Patient {
  hospitalNumber: string
  name: string
  age: number | null
  sex: 'F' | 'M' | 'Other' | null
}

/** One input: a monitor, scope or camera. Channels belong to a department and any number is allowed. */
export interface Channel {
  id: string
  name: string
  /** DirectShow device path or name. null until someone picks one, or a "simulated:<n>" test picture. */
  device: string | null
}

/** Something a department does. It records the channels chosen here, or all of them when none is. */
export interface Procedure {
  id: string
  name: string
  channelIds: string[]
}

export interface Department {
  id: string
  name: string
  channels: Channel[]
  /** Only in the online app */
  procedures?: Procedure[] | undefined
}

export interface Settings {
  storageRoot: string
  departments: Department[]
  idle: { minSeconds: number, marginSeconds: number }
}

/** One recording. The file is written once, hashed, and never changed again. */
export interface Track {
  id: string
  channelId: string
  channelName: string
  /** File name inside recordings/ */
  file: string
  /** Set when the original can't play in the app (AVI, WMV): an MP4 copy inside recordings/ */
  playbackFile: string | null
  /** Case time at which this file starts, so file time = case time - offset */
  offset: number
  duration: number
  width: number
  height: number
  fps: number
  codec: string
  bytes: number
  sha256: string
  source: 'recorded' | 'imported'
}

/** Case time, on every channel at once. In the trash while restoredAt is null. */
export interface Cut {
  id: string
  in: number
  out: number
  by: 'user' | 'idle'
  acceptedBy: string
  createdAt: string
  restoredAt: string | null
}

export interface Still {
  id: string
  trackId: string
  /** Case time */
  t: number
  /** File name inside stills/ */
  file: string
  createdAt: string
  removedAt: string | null
}

export interface ExportRecord {
  id: string
  mode: ExportMode
  createdAt: string
  /** File names inside exports/ */
  files: string[]
}

export interface IdleState {
  status: 'unchecked' | 'none' | 'suggested' | 'accepted' | 'dismissed'
  in: number | null
  out: number | null
  reason: string | null
}

export interface CaseFile {
  version: 1
  id: string
  patient: Patient
  department: { id: string, name: string }
  procedure: string
  doctor: string
  createdAt: string
  tracks: Track[]
  cuts: Cut[]
  stills: Still[]
  exports: ExportRecord[]
  idle: IdleState
}

export interface CaseSummary {
  id: string
  patient: Patient
  departmentId: string
  departmentName: string
  procedure: string
  doctor: string
  createdAt: string
  duration: number
  trackCount: number
  stillCount: number
  trashCount: number
  /** Track whose first frame stands for the case, if it has one */
  posterTrackId: string | null
}

export interface TrashEntry {
  caseId: string
  patient: Patient
  departmentName: string
  caseCreatedAt: string
  item: { kind: 'cut', cut: Cut } | { kind: 'still', still: Still }
}

export interface NewCase {
  patient: Patient
  departmentId: string
  procedure: string
  doctor: string
}

/** A file the person chose. The window only ever sees this token, never the path. */
export interface PickedFile {
  token: string
  name: string
  bytes: number
  duration: number
  width: number
  height: number
  codec: string
  /** ISO time the recorder wrote into the file or, failing that, the file's own time */
  startedAt: string | null
}

export interface Rejected { name: string, reason: string }
export interface PickResult { files: PickedFile[], rejected: Rejected[] }

export type ExportMode = 'fast' | 'exact';

export interface CaptureDevice { id: string, name: string, simulated: boolean }

export interface RecordingChannel {
  channelId: string
  channelName: string
  state: 'starting' | 'recording' | 'stopped' | 'failed'
  seconds: number
  bytes: number
  error: string | null
}

export interface RecordingStatus {
  caseId: string
  startedAt: string
  state: 'recording' | 'finishing'
  channels: RecordingChannel[]
  stillCount: number
}

export interface Integrity { trackId: string, ok: boolean, reason: string | null }

export interface AuditEntry { at: string, who: string, action: string, caseId: string | null, detail: string }

export type JobKind = 'import' | 'export' | 'idle' | 'verify';

export interface AppInfo {
  version: string
  operator: string
  ffmpeg: string | null
  freeBytes: number
  recordingCaseId: string | null
}

/** Everything the window may ask for. Each call is checked against a schema in the main process. */
export interface EndoCareApi {
  getInfo: () => Promise<AppInfo>
  getSettings: () => Promise<Settings>
  saveDepartments: (departments: Department[]) => Promise<Settings>
  /** Opens a folder dialog. Resolves to the settings, changed or not. */
  chooseStorageRoot: () => Promise<Settings>

  listCases: () => Promise<CaseSummary[]>
  createCase: (input: NewCase) => Promise<CaseFile>
  getCase: (caseId: string) => Promise<CaseFile>
  updatePatient: (caseId: string, input: { patient: Patient, procedure: string, doctor: string }) => Promise<CaseFile>
  revealCase: (caseId: string) => Promise<void>

  /** Opens a file dialog */
  pickVideos: () => Promise<PickResult>
  /** jobId is chosen by the window so it can match progress events */
  importVideos: (caseId: string, jobId: string, files: { token: string, channelId: string }[]) => Promise<CaseFile>
  setTrackOffset: (caseId: string, trackId: string, offset: number) => Promise<CaseFile>

  addCut: (caseId: string, cut: { in: number, out: number }) => Promise<CaseFile>
  restoreCut: (caseId: string, cutId: string) => Promise<CaseFile>
  trashCutAgain: (caseId: string, cutId: string) => Promise<CaseFile>
  listTrash: () => Promise<TrashEntry[]>

  /** Full-resolution frames taken from the recordings, one per track that has a picture at t */
  takeStills: (caseId: string, t: number, trackIds: string[]) => Promise<CaseFile>
  removeStill: (caseId: string, stillId: string) => Promise<CaseFile>
  restoreStill: (caseId: string, stillId: string) => Promise<CaseFile>

  findIdleEnd: (caseId: string, jobId: string) => Promise<CaseFile>
  answerIdle: (caseId: string, answer: 'accept' | 'dismiss') => Promise<CaseFile>

  exportCase: (caseId: string, jobId: string, options: { mode: ExportMode, trackIds: string[] }) => Promise<CaseFile>
  revealExport: (caseId: string, exportId: string) => Promise<void>
  cancelJob: (jobId: string) => Promise<void>
  verifyCase: (caseId: string, jobId: string) => Promise<Integrity[]>
  listAudit: (caseId: string | null) => Promise<{ entries: AuditEntry[], intact: boolean }>

  listDevices: () => Promise<CaptureDevice[]>
  startRecording: (caseId: string) => Promise<RecordingStatus>
  /** Marks a still on every recording channel. Same call for the button, the key and the foot pedal. */
  markStill: () => Promise<RecordingStatus>
  stopRecording: () => Promise<CaseFile>
}

export interface EndoCareEvents {
  progress: { jobId: string, kind: JobKind, fraction: number, label: string }
  recording: RecordingStatus | null
  preview: { channelId: string, jpeg: Uint8Array }
  settings: Settings
}

export interface Person { id: string, name: string, email: string, role: 'admin' | 'staff', invited: boolean }

/** Only in the online app, where staff sign in and share their team's cases */
export interface OnlineApi {
  me: Person
  teamName: string
  listStaff: () => Promise<Person[]>
  addStaff: (person: Omit<Person, 'id' | 'invited'>) => Promise<void>
  removeStaff: (id: string) => Promise<void>
  signOut: () => Promise<void>
}

/** What the preload puts on window.endocare. Failed calls reject with an Error whose message is fit to show. */
export interface EndoCareBridge extends EndoCareApi {
  online?: OnlineApi
  /** Files dropped on the window. The preload resolves the path, the page can't. */
  pickDropped: (files: File[]) => Promise<PickResult>
  on: <K extends keyof EndoCareEvents>(event: K, listener: (payload: EndoCareEvents[K]) => void) => () => void
}

export const methods = [
  'getInfo', 'getSettings', 'saveDepartments', 'chooseStorageRoot',
  'listCases', 'createCase', 'getCase', 'updatePatient', 'revealCase',
  'pickVideos', 'importVideos', 'setTrackOffset',
  'addCut', 'restoreCut', 'trashCutAgain', 'listTrash',
  'takeStills', 'removeStill', 'restoreStill',
  'findIdleEnd', 'answerIdle',
  'exportCase', 'revealExport', 'cancelJob', 'verifyCase', 'listAudit',
  'listDevices', 'startRecording', 'markStill', 'stopRecording',
] as const satisfies (keyof EndoCareApi)[];

export const events = ['progress', 'recording', 'preview', 'settings'] as const satisfies (keyof EndoCareEvents)[];

export const scheme = 'endocare';
export const pageUrl = `${scheme}://app/index.html`;

/** Media is addressed by id. The main process turns ids into files. */
export const trackUrl = (caseId: string, trackId: string) => `${scheme}://media/${caseId}/track/${trackId}`;
export const posterUrl = (caseId: string, trackId: string) => `${scheme}://media/${caseId}/poster/${trackId}`;
export const stillUrl = (caseId: string, stillId: string) => `${scheme}://media/${caseId}/still/${stillId}`;
