# EndoCare security checklist

Living list. Last checked 26 December 2026 on one Windows 11 PC, on Electron 45.8.2. It says what was looked at and what was found. It is not a statement that the app is secure.

Run the checks (FFmpeg in `ENDOCARE_FFMPEG_DIR`):

```
node_modules/.bin/vitest run src/main/endocare/security.test.ts
node node_modules/electron-vite/bin/electron-vite.js build -c endocare.vite.config.ts
node script/endocare/check.ts
node .yarn/releases/yarn-4.18.0.cjs npm audit --all --recursive --json > audit.json
node script/endocare/sbom.ts --audit audit.json
```

## Threat model

What is being protected: patients' recordings, stills and details; the fact that a recording is the one that was made; a recording in progress.

| Way in | What stands there now | Items |
| --- | --- | --- |
| Window to main process (IPC) | Sandboxed page, fixed method list, sender, frame and URL checked, zod schema per method | tested |
| `endocare://` addresses and byte ranges | Ids only, one-level page folder, strict range pattern | tested |
| Hostile video given to FFmpeg | Argument list only, container and protocol whitelists, size and length limits, timeouts. FFmpeg itself is not sandboxed | R-04 |
| Hostile video played by Chromium | Chromium sandbox | O-01 |
| `case.json`, `settings.json` edited or planted | Schema, bare file names, ids from an index | R-03, O-05 |
| Storage folder on a shared or removable drive | Links and junctions skipped or refused | O-04, R-03, R-06 |
| Dropped and picked paths | The page never sees a path; UNC, device, link and folder paths refused | tested |
| Command line switches | Debugging switches refused when packaged; other switches are not | R-07 |
| Other Windows users, stolen PC, backup | Windows account and disk encryption only | R-01, R-02, R-08 |
| Supply chain | Lockfile, immutable install, no install scripts for dependencies | O-01, O-02, O-03 |
| LosslessCut code in the repository | Not in the EndoCare build (checked by `check.ts`); still in `package.json` packaging | O-02 |

## Open

Nothing from the first pass is still open in the code. See the accepted risks and the list of what has not been tested.

## Fixed and tested

| Id | Severity | What it was | Fix now in the code | How verified |
| --- | --- | --- | --- | --- |
| F-01 | High | A hospital number or department typed in another letter case made a new case unreadable: Windows ignores case, the containment check did not. | `store.ts` `isInside` compares without case | Test `a hospital number typed in another case still opens`. The fault was seen in an earlier version of the file and fixed before the test first ran. |
| F-02 | Medium | A picture over 16384 wide or a recording over a week was accepted, copied, then refused by the case file, leaving copies behind. | `media/import.ts` `check` refuses both | Two tests, failed before, pass now. |
| F-03 | Medium | Stills after a recording started one FFmpeg per mark per channel at once (200 in the test); a repeated channel id took as many pictures. | `ipc.ts`: four at a time, ids made unique | Two tests, failed before, pass now. |
| F-04 | Low | Two imports sent together could both use one chosen file. | `media/import.ts` claims tokens before the first wait | Test, failed before, passes now. |
| F-05 | Low | Windows device names (`NUL.mp4`) were accepted as file names in a case file. | `schemas.ts` `reservedOnWindows` | Test, failed before, passes now. |
| O-01 | High | Electron 45.0.0 had an older Chromium and two published advisories. | Electron 45.8.2 | Version read from the installed build; all tests and the window attacks rerun on it. |
| O-02 | High | There was no EndoCare installer, so the hardening switches had never been used. | `electron-builder.endocare.yml`, `script/endocare/package.ts`; no node_modules or LosslessCut window ships | Built. Fuses read back from `EndoCare.exe`. Packaged app starts; with a debugging port it exits, and run-as-Node is ignored. The installer itself has not been run. |
| O-03 | Medium | FFmpeg was downloaded without checking it. | SHA-256 pinned for Windows x64 in `script/downloadFfmpeg.ts` | Hash compared with the one GitHub publishes. The edited script has not been run. macOS and Linux are not pinned. |
| O-04 | Low | File links inside a case folder were followed. | `lstat` and `isFile()` in `protocol.ts` and `media.ts` | From reading: making a file link needs a Windows privilege this PC lacks, so its test is skipped. Export is not covered. |
| O-05 | Low | A huge `case.json` was read whole. | `store.ts` skips files over 20 MB | From reading; no test. |
| O-06 | Low | Licence notices were missing. | `licenses` folder in the installed app | Files seen in the build. Electron's own notices ship beside the program. Not legal advice. |
| O-07 | Low | One damaged case stopped crash recovery for the rest. | `ipc.ts` `recoverRecordings` handles each case by itself | Test failed before, passes now. |
| O-08 | Low | One failed still lost the whole set. | `ipc.ts` `saveStills` keeps those that worked and logs the rest | From reading; no test. |
| O-09 | Low | Vite 7.3.7 advisory (build only). | Vite 7.3.8 | Version read after the update. |

## Accepted risks (the owner should confirm each)

| Id | Severity | Risk | What to do about it |
| --- | --- | --- | --- |
| R-01 | High | There is no login in the app. It relies on the Windows account: whoever is signed in can see every case. | One account per person or role, screen lock, short idle time. |
| R-02 | High | The app does not encrypt recordings or case files. A stolen PC or drive gives them away. | Turn on BitLocker for every drive that holds them. This PC runs Windows Home, which has only device encryption: check it is on. |
| R-03 | Medium | `case.json` carries no signature. Someone who can write the folder can change a patient's details, cuts, or a recording together with its hash, and nothing notices. | Test `an edit to case.json made outside the app is not detected`. Restrict folder permissions. A later fix: record each write's `case.json` hash in the audit log and compare on read. |
| R-04 | Medium | FFmpeg reads hostile files with the user's full rights. A memory fault in FFmpeg would be code running as that user. | Keep FFmpeg current; import only from trusted sources. |
| R-05 | Medium | No automatic backup. One disk failure loses everything. | Scheduled, encrypted backup, and try restoring it. |
| R-06 | Medium | Audit log tampering is detectable in part, not preventable. Truncation is not noticed if `audit-head.json` is gone, on another PC, or if the storage path is spelled differently; lines appended by hand can pass; write access to both files allows a full rewrite. Two PCs sharing one folder can also lose each other's changes: the queues are per process. | One PC per storage folder; restrict permissions. |
| R-07 | Low | Only debugging switches are refused. Anyone who can start the app with other switches can already read the files. | None. |
| R-08 | Medium | The build is unsigned. Nothing proves an installer or the FFmpeg beside it is the one that was built, and a per-user install folder is writable by that user. | Install for all users; compare hashes with the SBOM; sign when there is a certificate. |
| R-09 | Low | A fast export may keep up to about a second of removed video before a cut, and exports carry sound and whatever is burned into the picture, names included. | The export dialog says so for cuts. Use exact export when the cut matters; look at the file before sharing it. |
| R-10 | Low | A cut made while an export runs is not applied to that export. | Export again. |
| R-11 | Low | Error stacks go to the console and can contain folder paths, which include hospital numbers. There is no log file. | None for now. |

## Tried and held

From inside the running window (`script/endocare/attack.mjs`, 14 checks): network requests, reading files, eval, HTML injection, a patient name containing HTML, unknown and path-like ids, made-up file tokens, FFmpeg options in a device name, navigation away, the camera, and replacing the bridge were all refused.

From `security.test.ts` (seeded): 7,500 changed argument lists stayed inside the contract with no prototype pollution; no pattern took over 250 ms on 100,000 characters; wrong sender, frame, URL and missing window were refused on every method, and error replies held no path, stack or patient name; 3,000 odd `endocare://` addresses reached no file outside the page folder and only well-formed lookups; byte ranges stayed inside the file; planted file names with `..`, drive letters, UNC, streams, trailing dots and spaces were refused; junctions in place of a case or its `recordings/` were refused; playlists, concat scripts, SVG, SDP, DASH and subtitle files renamed to `.mp4` were refused and no connection reached a local listener; truncated, over-wide and over-long files were refused; 30 cuts during an export were all kept; stopping twice filed each recording once.

gitleaks 8.30.1 found no secrets in EndoCare's folders. `check.ts` found no forbidden construct and no LosslessCut window or HTTP server in the main bundle. The SBOM has no runtime package with a licence that can't join GPL-2.0-only, and the audit names none of its components (Electron's advisories are in O-01).

## Not tested

- The real capture card, or any DirectShow device; a device with a hostile name.
- The installer, a changed ASAR file, and recording inside the packaged app. A packaged start with a debugging port opens the port for a moment before the app exits.
- Escaping the Chromium sandbox.
- MP4 files with external data references, and fuzzing of FFmpeg's or Chromium's decoders.
- File links (no privilege here), a real network share, two PCs on one folder, a full disk, a power cut.
- Alternative entry points of a stolen or shared PC: firmware, boot, memory and swap file.
- The CI workflow has never run. Nothing has been pushed.
