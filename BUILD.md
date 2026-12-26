# EndoCare build brief (all agents read this first)

EndoCare records every monitor in a hospital endoscopy theatre, plays the channels back together, trims without touching the original, and keeps what was trimmed. It is a fork of LosslessCut (GPL-2.0-only) at `C:\Users\roshh\Desktop\vidreta\endocare`. EndoCare code lives only in: `src/common/endocare/`, `src/main/endocare/`, `src/preload/endocare.ts`, `src/renderer/endocare/`, `script/endocare/`, `security/`. Do not edit LosslessCut's own files; importing its pure helpers is fine.

Read first: `src/common/endocare/types.ts` (the contract), `schemas.ts`, `timeline.ts`, `src/main/endocare/services.ts`, and `ipc.ts` (how the parts are used). These are the lead's files. If the contract is wrong or missing something you need, make the smallest working choice on your side and say so in your report; don't edit it.

## Never
- write to, move or delete a finished recording; delete an original after export
- put a patient's name in a path, log line or error (the hospital number is used in paths)
- empty the trash, or cut an idle ending, without a person asking
- build a shell string: spawn with an argument list only
- open a network port or make a network request
- `git commit`, `git push`, or any other git write. Don't install anything, globally or in the project. No new dependencies.
- add AI attribution anywhere

## Working on this PC
- Windows 11, Git Bash. No `yarn` on PATH: use `node .yarn/releases/yarn-4.18.0.cjs`, or `node node_modules/<pkg>/...`, `node_modules/.bin/<tool>`.
- FFmpeg: `export ENDOCARE_FFMPEG_DIR="$LOCALAPPDATA/Microsoft/WinGet/Packages/Gyan.FFmpeg_Microsoft.Winget.Source_8wekyb3d8bbwe/ffmpeg-9.0.2-full_build/bin"`
- Sample recordings (read only): `C:\Users\roshh\Desktop\vidreta\samples\*.mp4`, four 90 s 720p channels with a burned-in clock; `01-endoscopy` goes black for its last 25 s.
- Typecheck only the EndoCare code: `node_modules/.bin/tsc -p tsconfig.endocare.json`. Other agents are writing at the same time: ignore errors in files that aren't yours.
- Tests: vitest, next to the file (`x.test.ts`). Run only yours: `node_modules/.bin/vitest run src/main/endocare/x.test.ts`. Vitest runs outside Electron, so keep modules you test free of `import 'electron'` (take what you need as a parameter).
- Lint yours: `node_modules/.bin/oxlint <files>`.
- Disk is nearly full (24 GB): use a temp folder and clean up what you made. Stop only processes you started, by id.
- Each command under about a minute; run independent ones in parallel.

## Code
TypeScript strict (`exactOptionalPropertyTypes`, `noUncheckedIndexedAccess`, erasable syntax only, `import type`, `.ts` extensions). Small functions, honest names, comments only for a why that isn't obvious, no dead code, no TODOs, no stubs. Errors a person will see are `UserError` with calm, plain words that say what to do.

## Report back
At most 25 lines: files written, what you ran and its real result (failures too), contract problems, what is untested.

## Screens
The user asked for their Antigravity light theme: white, ink, quiet greys, Google Sans, hairlines; calm, kind and flawless, as if an Apple designer made it. `theme.css` holds the tokens, `ui/` the parts (Button, IconButton, Dialog, Field, Input, Select, Segments, Progress, Empty, Page, toasts with undo, format helpers, useJob), `App.tsx` the shell and routes. These are the lead's files; add what you need in your own folder with your own `.css` file.
- Only two weights exist, 400 and 500. Sizes from the tokens: 24 title, 18 dialog, 15 heading, 13 body, 12 small. Never below 12. Times use `className="time"`.
- Hierarchy by size, weight, space and grey, not by boxes. No cards inside cards, badges, pills with dots, gradients, coloured icons, tinted panels, check-mark lists or emoji. Red (`--live`) only for a running recording and errors.
- Icons from `react-icons/lu`, 16 px. Icon-only buttons need a label. Text buttons for anything a nurse must not guess at.
- Every state designed: loading (no flashing: show nothing for the first 200 ms), empty, error, long names, 1 to 16 channels, a 960x640 window, a 1920 wide one.
- Undo instead of "are you sure". Nothing is ever deleted, and the words say so.
- Motion 120 to 220 ms, only opacity and transform, and it respects reduced motion.
- Keyboard first: visible focus, sensible order, WCAG AA contrast (#86868b on white fails for small text that matters: use --secondary).
- Words: plain, warm, short, sentence case, no jargon ("codec", "remux", "metadata"), no exclamation marks. Say "cut", "trash", "picture", "channel", "case".
- The page runs under a strict CSP (no inline style tags or scripts, no eval, trusted types, no network) and has no Node. React's `style` prop is fine. No libraries that inject `<style>` (Radix dialogs and menus do: use native `<dialog>`, `popover`). The only way out is `window.endocare`.

## Seeing it run
`node script/endocare/drive.ts --out out-<yourname> --shots <folder> <steps.mjs>` builds into your own out folder, starts the app with a throwaway profile and storage, and hands your script a `page` with `eval`, `click`, `type`, `key`, `wait`, `shot`. Look at every screenshot with Read before you call anything done, and delete your out folder at the end.
