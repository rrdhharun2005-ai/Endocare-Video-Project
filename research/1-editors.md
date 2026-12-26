# Which open source editor or library to build on

Checked 26 Dec 2026 with `gh api`, the LICENSE files, project docs and one local test.

## Recommendation
Write a small editor of our own over **Mediabunny** (MPL-2.0). Play N channels with native `<video>` elements driven by one clock, cut each file by stream copy, grab stills through a canvas. Do not fork an editor.

**Fallback:** the same app and UI, with cutting (and proxy conversion for formats the browser cannot decode) done by a bundled native **LGPL build of FFmpeg** (`-c copy`).

Why:
- The requirements (patient folders, capture-card recording, add/remove channels, N videos together, trim with a restorable trash, stills) are mostly app features. No editor checked has the patient folders, the trash or a channel list.
- None of the editors checked plays N independent recordings in sync and saves each one trimmed, without re-encoding. Timeline editors compose N tracks into one rendered video; lossless cutters open one video.
- Every strong lossless cutter is GPL. Mediabunny keeps our code closeable and costs nothing.

What would change our mind:
- The camera or capture-card files use a codec Chromium cannot decode (codec is unknown): use the FFmpeg fallback, or libmpv for playback.
- N full-HD streams stutter or drift on the OT PC (not tested): move playback to libmpv or GStreamer.
- The doctor wants one composite video, titles or transitions: hand that job to Shotcut or Kdenlive as separate installed programs.
- Only one channel were needed and GPL were fine: fork LosslessCut.

## Test run today
Mediabunny 1.66.8, four 20 s H.264 files (640x360, 25 fps, keyframe every 2 s), same trim 3 s to 11 s on all four, `copy: {mode: 'forced'}`, Bun (which has no WebCodecs, so no re-encode was possible).
- All four converted, no tracks discarded, 96 ms in total.
- Output 1: duration 8.08 s; 226 packets stored, 201 frames shown. All 226 packet hashes exist in the source, so nothing was re-encoded.
- The 25 extra packets (1 s before the cut, back to the keyframe) are still inside the file, hidden by an edit list. A player that ignores edit lists would show them.
- The guide warns that setting `trim.start` forces a transcode (https://mediabunny.dev/guide/converting-media-files). In 1.66.8 it did not. `src/conversion.ts` takes the copy path for MP4. Pin the version and keep this as a test.
- Script: scratchpad, not kept. Real OT files are untested.

## The written requirements against the choice
| Requirement | Who provides it |
|---|---|
| Patient details make a folder | Our code (any route) |
| Store files from the capture card | Our code. Browser capture plus Mediabunny `MediaStreamVideoTrackSource` (https://mediabunny.dev/guide/media-sources), which encodes live. Card model and driver unknown, so unconfirmed |
| Add or remove channels | Our code: channels are data (name, source, order) |
| Show multiple channels, trim | Our player; Mediabunny cuts each file |
| Trimmed parts go to a trash with patient name | Our code. Simplest: keep the original, write the trimmed copy, move the original to the patient's trash |
| Stills for reports | Canvas grab from the video element, or Mediabunny `CanvasSink` |
| Auto-trim idle tail (from the doctor) | Our code; detection is a separate matter |

## Route A: fork a whole editor
| Project | Licence | Stars | Last commit / release | Stack | Size (Windows) | Cut without re-encode | N synced videos / trim together |
|---|---|---|---|---|---|---|---|
| [LosslessCut](https://github.com/mifi/lossless-cut) | GPL-2.0-only | 47,601 | 16 Dec 2026 / v3.70.2, 28 Oct 2026 | Electron, React, TS, FFmpeg | 144 MB 7z | Yes, its main job | No: one player / no |
| [OpenCut](https://github.com/OpenCut-app/OpenCut) (rewrite) | MIT | 101,105 | 24 Sep 2026 / v0.3.0, 15 Apr 2026 | TS, Rust | no desktop asset in release | Unconfirmed | README says being rewritten |
| [OpenCut classic](https://github.com/OpenCut-app/opencut-classic) | MIT | 311 | archived, 17 May 2026 / none | Next.js, Mediabunny | web app | No: export renders a canvas | Manual tile layout / one composite |
| [Shotcut](https://github.com/mltframework/shotcut) | GPL-3.0 | 16,057 | 26 Dec 2026 / v26.11.15 | C++, Qt, MLT | 136 MB exe | Not found (unconfirmed) | Multitrack, manual layout / one composite |
| [Kdenlive](https://github.com/KDE/kdenlive) | GPL-3.0 | 6,405 (mirror) | 26 Dec 2026 / tag v26.12.0 | C++, Qt, KDE, MLT | 131 MB exe | Not found (unconfirmed) | Has a multicam tool that switches tracks / one composite |
| [OpenShot](https://github.com/OpenShot/openshot-qt) | GPL-3.0-or-later (app), LGPL-3.0 ([libopenshot](https://github.com/OpenShot/libopenshot)) | 6,983 | 25 Dec 2026 / v4.3.0, 7 Dec 2026 | Python, Qt, C++ | 238 MB exe | Not found (unconfirmed) | Manual layout / one composite |
| [Avidemux](https://github.com/mean00/avidemux2) | GPL-2.0 | 1,021 | 23 Dec 2026 / 2.8.1, Sep 2022 | C, C++, Qt | 38 MB exe (2.8.1) | Yes, copy mode | No / no |
| [VidCutter](https://github.com/ozmartian/vidcutter) | GPL-3.0 | 2,008 | 23 Oct 2026 / 6.0.5.1, Jun 2021 | Python, Qt, FFmpeg, mpv | 175 MB exe | Yes | No / no |
| [Kinovea](https://github.com/Kinovea/Kinovea) | GPL-2.0 | 549 | 10 Dec 2026 / 2025.2 | C#, Windows | not measured | Unconfirmed | Two only, synced ([features](https://www.kinovea.org/features.html)) / no |
| [Olive](https://github.com/olive-editor/olive) | GPL-3.0 | 9,179 | Dec 2024 / 0.2.0-nightly | C++, Qt | not measured | Not found | dropped |

Embedding or stripping down:
- LosslessCut: the best single-video base. Its player is one `<video>` element and `App.tsx` is about 2,900 lines, so N channels means rewriting the core. It has a CLI and HTTP API ([docs](https://losslesscut.app/docs/api)).
- Shotcut, Kdenlive, OpenShot: large desktop programs; stripping them to a few buttons in C++ or Python is more work than writing the small app.
- OpenCut classic: MIT and web, but archived, and a full Next.js product.
- Avidemux, VidCutter: single-video desktop tools.

Dropped: Olive (no commits since Dec 2024). Flowblade (GPL-3.0, Linux-oriented editor). Blender (GPL, far too large). [omniclip](https://github.com/omni-media/omniclip) (MIT, last commit Aug 2025). [etro](https://github.com/etro-js/etro) (GPL-3.0, compositing). [OpenVideo react-video-editor](https://github.com/openvideodev/react-video-editor) (own licence, paid above 3 employees).

## Route B: our own editor over a library
| Library | Licence | Stars | Last commit / release | Stack | Size | Cut without re-encode | N videos | Closed or sold app |
|---|---|---|---|---|---|---|---|---|
| [Mediabunny](https://github.com/Vanilagy/mediabunny) | MPL-2.0 | 7,703 | 16 Dec 2026 / v1.66.8, 15 Dec | TS, no dependencies | 749 KB min, about 195 KB gzip (full) | Yes (tested) | Cuts each file; UI is ours | Fine; publish changes to its own files only ([MPL FAQ](https://www.mozilla.org/en-US/MPL/2.0/FAQ/)) |
| [FFmpeg](https://github.com/FFmpeg/FFmpeg) | LGPL-2.1+, GPL if built with `--enable-gpl` ([LICENSE.md](https://github.com/FFmpeg/FFmpeg/blob/master/LICENSE.md)) | 70,530 | 26 Dec 2026 / 9.1 (20 Nov 2026) | C, run as a process | Gyan essentials (GPL) 37 MB 7z | Yes, `-c copy` at keyframes | Cuts each file; no UI | Use an LGPL build and meet LGPL terms |
| [MLT](https://github.com/mltframework/mlt) | LGPL-2.1 (some modules GPL) | 1,905 | 24 Dec 2026 / v7.42.0 | C | not measured | No, it renders | Composites | LGPL terms; check modules |
| [libmpv](https://github.com/mpv-player/mpv) | GPL-2.0+, LGPL-2.1+ with `-Dgpl=false` ([Copyright](https://github.com/mpv-player/mpv/blob/master/Copyright)) | 38,783 | 25 Dec 2026 / v0.42.0 | C | 38 MB LGPL zip (compressed, aarch64); x64 GPL 62 MB | Player only | `--lavfi-complex` can stack files | LGPL build |
| [GStreamer](https://github.com/GStreamer/gstreamer) | LGPL mostly (per plugin) | 3,401 (mirror) | 24 Dec 2026 | C | not measured | Unconfirmed | Capable pipeline; more work | Check each plugin |
| [ffmpeg.wasm](https://github.com/ffmpegwasm/ffmpeg.wasm) | MIT wrapper, **core GPL-2.0-or-later** ([package.json](https://github.com/ffmpegwasm/ffmpeg.wasm/blob/main/packages/core/package.json)) | 18,117 | 21 Dec 2026 / v0.13.0 | WASM | not measured | Yes | Cuts each | GPL applies; no reason to use it over native |
| [Remotion](https://github.com/remotion-dev/remotion) | Own licence, **not open source** ([LICENSE.md](https://github.com/remotion-dev/remotion/blob/main/LICENSE.md)) | 81,589 | 25 Dec 2026 / v4.0.551 | React | large monorepo | No, renders | Composes N | Free only for individuals, for-profits up to 3 employees, non-profits, evaluation. Otherwise paid. Dropped |
| WebCodecs ([spec](https://github.com/w3c/webcodecs)) | browser API | n/a | n/a | in browser | 0 | Not a container library; needs a demuxer/muxer | n/a | Free |

Other WebCodecs tools: [mp4box.js](https://github.com/gpac/mp4box.js) (BSD-3, lower level), [mp4-muxer](https://github.com/Vanilagy/mp4-muxer) (MIT, superseded by Mediabunny by the same author), [Diffusion Studio core](https://github.com/diffusionstudio/core) (MPL-2.0, compositing engine, last commit Nov 2025).

## Licence in one line each (another document covers law)
- GPL: if a combined or modified app is handed to another organisation, they are owed the source under GPL. Use inside one organisation is not distribution ([GPL FAQ](https://www.gnu.org/licenses/gpl-faq.html#InternalDistribution)).
- MPL-2.0, LGPL, MIT: our own code can stay closed, subject to their terms.

## Sync
Native playback of N `<video>` elements with a master clock and drift correction is good for review, not guaranteed frame-exact: `requestVideoFrameCallback` gives no strict guarantee ([MDN](https://developer.mozilla.org/en-US/docs/Web/API/HTMLVideoElement/requestVideoFrameCallback)). Each recording needs a stored start time so channels that started at different moments line up. With stream copy, each file can carry a different amount of hidden lead-in, set by its own keyframes; record with a short keyframe interval (1 s) to keep it small.

## Unconfirmed
- Capture card, codec, resolution, frame rate, PC: all unknown.
- Smoothness and drift of 4+ HD streams on the OT PC.
- "No re-encode: not found" for Shotcut, Kdenlive, OpenShot, Kinovea means not found in what was checked, not proven absent.
- Edit-list handling in the players the hospital uses.
- Mediabunny copy trim on files with audio, B-frames or long keyframe intervals (test had none of audio or a long interval).
- MLT module licences and GStreamer plugin licences were not audited.
