# EndoCare

Records every monitor in an endoscopy theatre, plays the channels back together, trims without touching the original recording, and keeps what was trimmed.

It is a working demo with made-up patients. It has never been connected to a real capture card and is [not ready for hospital use](#why-this-isnt-production-yet).

## Try it in the browser

**https://rrdhharun2005-ai.github.io/Endocare-Video-Project/**

The real screens over sample videos. Nothing is uploaded and a reload starts afresh. Export, file checks and real capture devices need the installed app.

## Online beta

**https://endocare-omega.vercel.app/** is EndoCare as a website. Anyone can register, with an email and password or with Google, and start an organisation. Only the people it invites see its cases. Each organisation sets up its own departments, procedures and channels.

It records any input the browser sees as a camera, straight to this computer's disk first and then to private storage. It has been tested with Chrome's simulated cameras only, never with a capture card.

| Part | Where |
|---|---|
| Pages and API | Vercel, from `src/online` and `src/server` |
| Database | Neon Postgres. The schema is in [endocare/db](endocare/db), with row level security between organisations |
| Login and its emails | Neon Auth |
| Videos and pictures | Neon Object Storage, a private bucket called `media` |

To deploy, sign in with `vercel login`, link the folder with `vercel link`, and set `DATABASE_URL`, `AUTH_URL`, `SITE_URL`, `STORAGE_URL`, `STORAGE_REGION`, `STORAGE_KEY_ID` and `STORAGE_SECRET` in Vercel. Then in `endocare`:

```bash
OWNER_DATABASE_URL=<owner connection string> node script/endocare/migrate.ts
STORAGE_URL=<the same address as in Vercel> node script/endocare/buildVercel.ts
vercel deploy --prebuilt --prod
```

`src/server/api.test.ts` tests the API against a throwaway Neon branch: `DATABASE_URL=<app role on that branch> yarn test run src/server`.

## Install it with one line

On 64-bit Windows 10 or 11, open PowerShell and paste:

```powershell
irm https://raw.githubusercontent.com/rrdhharun2005-ai/Endocare-Video-Project/main/setup.ps1 | iex
```

This clones the repository into `EndoCare-Video-Project` in your user folder, installs everything, builds the app, adds two made-up cases and opens it. It needs about 2 GB of space. If Git or Node.js is missing, it installs them with winget. Read [setup.ps1](setup.ps1) first if you like.

To open it again, double-click `Open EndoCare.cmd` in that folder. To update, run the line again. To remove it, delete the folder.

## What it does

- Files each case in its own folder, named by hospital number and never by the patient's name
- Records from any number of channels per department, up to 16
- Plays all channels on one clock and cuts them together
- Moves cuts to a trash with the patient's name, where they can be restored
- Takes pictures from every channel with a button, a key or a foot pedal that acts as a keyboard
- Notices when nothing happens at the end of a recording and offers to trim it
- Exports MP4 files, either fast or exact

## What is in here

| Folder | What it holds |
| --- | --- |
| [endocare](endocare) | The app, a fork of [LosslessCut](https://github.com/mifi/lossless-cut) at commit 89a3d70d |
| [docs](docs) | Build spec and requirements |
| [research](research), [pages](pages) | Notes on editors, capture, idle trimming and medical rules |
| [prototype](prototype) | The first idle-ending finder, in Python |
| [samples](samples) | Made-up recordings used by the demo |
| [oss](oss) | Copies of the open source projects we studied, each under its own licence |

For developers: `src/{common,main,renderer}/endocare` is the app, `src/web` is the browser demo, `src/online` and `src/server` are the online beta, and [the security checklist](endocare/security/CHECKLIST.md) lists what was attacked and what is still a risk.

## Licence

EndoCare is GPL-2.0-only, like LosslessCut, which is copyright Mikael Finstad. FFmpeg is a separate program under the GPL.

## Why this isn't production yet

The demo works. That tells you very little. 149 tests pass, and every recorded frame in them came from FFmpeg's test pattern generator, which never drops a frame, unplugs itself or renegotiates its format. Capture cards can do all three. A colonoscopy happens once, so a recorder that works 99% of the time is broken.

1. **The capture path has never run.** The entire DirectShow input is one line: `-f dshow -rtbufsize 256M -use_wallclock_as_timestamps 1 -i video=<device>`. It has never opened a real device. It doesn't ask for a resolution or frame rate, so we get whatever the card defaults to. It captures no audio.
2. **Nothing has run for hours.** Test recordings lasted seconds. Memory growth, thermal throttling and FFmpeg stalls only show up with time.
3. **Sync is proven for playback, not capture.** Playback drift is 1 ms over 15 s. Start offsets were up to 70 ms apart on simulated sources. Real cards have independent clocks, and we store one constant offset per channel. Wall-clock timestamps should bound the drift, but nobody has measured it.
4. **Throughput is unknown.** 4 channels at 720p30 are fine and 7 overloaded the dev machine. Only NVENC has been used for recording. QSV, AMF, MF and libx264 are untested there.
5. **Failure handling is half tested.** We killed FFmpeg and recovered the MKVs. We never pulled the power. Free space is checked once, at 5 GB, before recording starts. Nothing watches it afterwards.
6. **The security boundary is the Windows account.** There is no login and no encryption. `case.json` is unsigned, so an outside edit goes undetected. The audit log is hash-chained but has no key, so anyone with write access can rebuild it. FFmpeg parses untrusted files with the user's full rights. Details: [security/CHECKLIST.md](endocare/security/CHECKLIST.md).
7. **One disk, one copy.** There is no backup.
8. **The installer has never been run.** It is also unsigned.

### What to do, in order

1. Plug in the real card. Log the negotiated format, fps and dropped frames.
2. Film one running clock on every channel for 4 hours. Compare the first and last frames. That measures drift, stability and throughput in one run.
3. Pull the power mid-recording. Fill the disk mid-recording. Unplug a cable mid-recording. Look at what survives.
4. Then build login, backup and a live disk-space check.
5. Run it in shadow mode next to the existing recorder until it has gone 50 cases without losing one. The number is a proposal; agree on it with the hospital.

Don't add features until step 3 passes. The current bottleneck is contact with reality, not code.
