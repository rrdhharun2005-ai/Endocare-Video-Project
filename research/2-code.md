# Inside the editors

The irreducible EndoCare editor is a list of files on one shared clock and a list of cuts. The original recordings are never changed, so the trash is that list and restoring is one edit. Only OpenCut plays several videos at once, and as a compositor, so the synced channel grid (about 180 lines) is ours to write.

## Repos read (shallow clones, 26 Dec 2026, read only, never built or run)

| Repo | Commit | Licence | Disk | Lines counted |
|---|---|---|---|---|
| [mifi/lossless-cut](https://github.com/mifi/lossless-cut) 3.70.3 | `89a3d70d40ef6deaae8b7e72c283917b2289374e` | GPL-2.0 | 14 MB | 26,970 non-test TS/TSX in `src` |
| [Vanilagy/mediabunny](https://github.com/Vanilagy/mediabunny) | `b9841632e89f9258e7d54039c18d239767e627ea` | MPL-2.0 | 144 MB | 66,317 TS in `src` |
| [ozmartian/vidcutter](https://github.com/ozmartian/vidcutter) | `62d9b0657fd841c74a8d5bb184512ddaddacbce2` | GPL-3.0 | 33 MB | 8,452 Python (without generated resources and pympv) |
| [OpenCut-app/opencut-classic](https://github.com/OpenCut-app/opencut-classic) (archived) | `cf5e79e919144200294fb9fed22a222592a0aeea` | MIT | 15 MB | 91,028 TS/TSX in `apps/web/src`, 4,378 Rust |
| [OpenCut-app/OpenCut](https://github.com/OpenCut-app/OpenCut) (rewrite) | `e668010778568641babef2cc40be4703ae6916d6` | MIT | 1.3 MB | 8,516 Rust/TS |

Swap: the current OpenCut repo says it "is being rewritten from the ground up" and its timeline panel only draws the word "Timeline" (`apps/desktop/src/panels/timeline.rs`). The working editor is `opencut-classic`, so that is what is quoted.

Paths below are relative to each repo root. LC = lossless-cut, VC = vidcutter, MB = mediabunny, OC = opencut-classic.

## 1. A segment is two times in seconds

LC
`src/renderer/src/types.ts:52-56`
```
export interface SegmentBase {
  start: number,
  end?: number | undefined,
  name?: string | undefined,
}
```
The UI adds an id, a name, a colour and `selected` (same file, lines 67-73). `end` missing means a marker.

VC keeps a list per clip, `[start, end, thumbnail, file, chapter]`:
`vidcutter/videocutter.py:1253`
```
self.clipTimes.append([starttime, '', self.captureImage(self.currentMedia, starttime), '', None])
```
OC, a real multi-track editor, needs placement as well as trim:
`apps/web/src/timeline/types.ts:105-112`
```
interface BaseTimelineElement {
  id: string;
  name: string;
  duration: MediaTime;
  startTime: MediaTime;
  trimStart: MediaTime;
  trimEnd: MediaTime;
  sourceDuration?: MediaTime;
```

LC saves its cuts in a small project file beside the media and leaves the media alone:
`src/renderer/src/edlStore.ts:90-95`
```
const projectData: LlcProject = {
  version: 2,
  mediaFileName: basename(mediaFilePath),
  cutSegments: mapSaveableSegments(cutSegments),
};
await writeFile(savePath, JSON5.stringify(projectData, null, 2));
```
and can compute the gaps between segments, which is exactly "what was trimmed off" (`src/renderer/src/segments.ts:159`, `invertSegments`).

## 2. Trim without re-encoding is `-ss`, `-i`, `-t`, `-c copy`

LC puts the seek before the input (keyframe mode, on by default, `src/main/configStore.ts:104`):
`src/renderer/src/hooks/useFfmpegOperations.ts:338-343`
```
: [
  ...(ssBeforeInput ? [...cutFromArgs, ...seekCompensationArgs] : []),
  '-i', copyFileStreamsFiltered[0]!.path,
  ...(!ssBeforeInput ? cutFromArgs : []),
  ...cutToArgs,
];
```
and by default adds `-avoid_negative_ts make_zero` (`src/main/configStore.ts:127`, applied at `useFfmpegOperations.ts:312`).

VC is the whole idea in one line:
`vidcutter/libs/videoservice.py:302-303`
```
args = '-v error -ss {} -t {} -i "{}" -c copy {}-avoid_negative_ts 1 -y "{}"' \
       .format(frametime, duration, source, stream_map, output)
```
MB copies packets, starting at a key packet:
`src/conversion.ts:1621-1622`
```
let startPacket = await sink.getKeyPacket(this._startTimestamp, { verifyKeyPackets: true })
  ?? await sink.getFirstKeyPacket({ verifyKeyPackets: true });
```
with an explicit choice of which way to miss:
`src/conversion.ts:404-409`
```
* - `'expand'`: Include at least all media in the requested range. This may require expanding the media region due
* to key frames and packet boundaries, and thus may include media outside of your trim range. The region is always
* minimally expanded to satisfy the copy criteria.
* - `'shrink'`: Only include media that lies entirely within the requested trim range. This may require shrinking
* the media region due to key frames and packet boundaries, and thus may exclude media inside of your trim range.
* The region is always minimally shrunk to satisfy the copy criteria.
```

## 3. Keyframes limit the cut, and smart cut re-encodes only the head

A copied video stream can only start decoding at a keyframe. LC finds them with ffprobe:
`src/renderer/src/ffmpeg.ts:91`
```
const { stdout } = await runFfprobe(['-v', 'error', ...getReadIntervalsArgs({ from, to, startTime }), '-show_packets', '-select_streams', String(streamIndex), '-show_entries', 'packet=pts_time,flags', '-of', 'json', filePath], { logCli: false });
```
Smart cut re-encodes from the requested start to the next keyframe, copies the rest, and concatenates:
`src/renderer/src/hooks/useFfmpegOperations.ts:732-737`
```
const frameDuration = getFrameDuration(detectedFps);
// Subtract one frame so we don't end up with duplicates when concating, and make sure we don't create a 0 length segment
const encodeCutToSafe = Math.max(desiredCutFrom + frameDuration, losslessCutFrom - frameDuration);

console.log('Cutting/encoding smart part', { from: desiredCutFrom, to: encodeCutToSafe });
await cutEncodeSmartPartWrapper({ cutFrom: desiredCutFrom, cutTo: encodeCutToSafe, outPath: smartCutEncodedPartOutPath });
```
The encoded head seeks twice:
`src/renderer/src/hooks/useFfmpegOperations.ts:558-561`
```
'-ss', formatFfmpegNumber(seekFrom), // if we don't -ss before -i, seeking will be slow for long files, see https://github.com/mifi/lossless-cut/issues/126#issuecomment-1135451043
'-i', filePath,
'-ss', formatFfmpegNumber(cutFrom - seekFrom), // Also needed (even if 0), else the output seems to start with an empty black after merging with the encoded part
'-t', formatFfmpegNumber(cutTo - cutFrom),
```
The bitrate is guessed at 1.2 times the source (`src/renderer/src/smartcut.ts:72`), and it refuses files with more than one video stream (`smartcut.ts:55`). VC does the same in three pieces, head, copied middle and tail (`libs/videoservice.py:329-387`).

### Measured: stream copy moves each channel by a different amount

Two synthetic 30 fps H.264 files, keyframes at 0, 5, 10, 15 s (A) and 0, 2, 7, 12, 17 s (B). ffmpeg 9.0.2, `-ss 9 -i x.mp4 -t 4 -c copy`. First frame found by matching frame hashes against the source.

| Output | First frame played | Duration reported |
|---|---|---|
| A, default | 9.000 s | 4.10 s |
| B, default | 9.000 s | 4.10 s |
| A, with `-avoid_negative_ts make_zero` | 5.000 s | 8.07 s |
| B, with `-avoid_negative_ts make_zero` | 7.000 s | 6.07 s |

With `make_zero`, A gains 4 s and B gains 2 s, so two files that were in step are now 2 s apart. Without it ffmpeg hides the extra frames from its own decoder; whether a browser or other player does the same is unconfirmed. So an export must record each output file's real start.

## 4. A still is one canvas draw

LC, from the frame on screen:
`src/renderer/src/hooks/useFrameCapture.ts:17-23`
```
const canvas = document.createElement('canvas');
canvas.width = video.videoWidth;
canvas.height = video.videoHeight;

canvas.getContext('2d')!.drawImage(video, 0, 0);

const dataUri = canvas.toDataURL(`image/${format}`, quality);
```
or with ffmpeg:
`src/main/ffmpeg.ts:505-507`
```
'-ss', String(timestamp),
'-i', videoPath,
'-frames:v', '1',
```
The canvas path is the default, and the reason is written down:
`src/main/configStore.ts:155`
```
captureFrameMethod: 'videotag', // we don't default to ffmpeg because ffmpeg might choose a frame slightly off
```
On the synthetic file above, the ffmpeg path at 9.5 s returned frame 285, the expected one. That is one constant-frame-rate file, not a guarantee. VC uses the same ffmpeg form (`libs/videoservice.py:178`).

## 5. Seeking is one assignment; frame step is arithmetic

LC rounds to a frame number, adds one, divides by fps (assuming 30 if unknown):
`src/renderer/src/App.tsx:400-406`
```
const fps = detectedFps || 30;

// try to align with frame
const currentTimeNearestFrameNumber = getFrameCountRaw(fps, videoRef.current.currentTime);
invariant(currentTimeNearestFrameNumber != null);
const nextFrame = currentTimeNearestFrameNumber + direction;
seekAbs(nextFrame / fps);
```
To keep scrubbing smooth it does not start a seek while one is running:
`src/renderer/src/hooks/useVideo.ts:39-43`
```
const smoothSeek = useCallback((seekTo: number) => {
  if (seekingRef.current) {
    seekToRef.current = seekTo;
  } else {
    videoRef.current!.currentTime = seekTo;
```
The arithmetic assumes a constant frame rate. What the capture PC writes is unknown.

VC leaves it to mpv: `frame-step`, `frame-back-step`, `seek absolute+exact` (`libs/mpvwidget.py:223-230`).

## 6. Several videos in sync

**LosslessCut is weak here.** It has one main `<video>` (`src/renderer/src/App.tsx:2585`). It can take extra files as extra streams into one output, each with an `-itsoffset`, all sharing one `-ss`/`-t`:
`src/renderer/src/hooks/useFfmpegOperations.ts:329-336`
```
const itsOffsetArgs = fileParams?.offset ? ['-itsoffset', formatFfmpegNumber(fileParams.offset)] : [];

return [
  ...cutFromArgs,
  ...itsOffsetArgs,
  '-i', path,
  ...cutToArgs,
];
```
That is muxing, not a multi-view player. It does hold the one idea worth copying: its fallback preview makes a second player follow the main one. Over 1 s apart it jumps:
`src/renderer/src/MediaSourcePlayer.tsx:272-276`
```
const playbackDiff = masterVideo.currentTime - slaveVideo.currentTime;
if (Math.abs(playbackDiff) > 1) {
  console.log(`Playback ${playbackDiff > 0 ? 'behind' : 'ahead'} master player time by ${playbackDiff}s, jumping to desired time`);
  // eslint-disable-next-line no-param-reassign
  slaveVideo.currentTime = masterVideo.currentTime;
```
Under that it nudges the playback rate (`diff` is main minus follower, in seconds):
`src/renderer/src/util/previewSync.ts:10-16`
```
if (wallDiff > 0.3) return 1.5;
if (wallDiff < -0.3) return 0.75;
if (wallDiff > 0.1) return 1.05;
if (wallDiff < -0.1) return 0.95;
// hysteresis: keep correcting until almost in sync, but stop if we overshoot
if (Math.abs(wallDiff) >= 0.03 && (wallDiff > 0 ? currentFactor > 1 : currentFactor < 1)) return wallDiff > 0 ? 1.05 : 0.95;
return 1;
```

**VidCutter** shows one mpv widget at a time (`videocutter.py:252`); several files are joined one after another.

**Mediabunny** is a library. Each file is its own input and `trim` applies to one conversion. No multi-file player was found.

**OpenCut classic** is the only one built for stacked tracks. Its clock is the wall clock, not any video:
`apps/web/src/core/managers/playback-manager.ts:217-222`
```
const elapsedSeconds =
  (performance.now() - this.playbackStartWallTime) / 1000;
const rawTime = addMediaTime({
  a: this.playbackStartTime,
  b: mediaTimeFromSeconds({ seconds: elapsedSeconds }),
});
```
Each media file has its own decoder sink (`services/video-cache/service.ts:21`), and layers are resolved in parallel (`services/renderer/resolve.ts:94-95`) onto one canvas. That suits compositing and is more than a side-by-side grid needs.

How many MP4s the OT PC can decode at once is unconfirmed and has to be tried on it.

## 7. Auto trim: black, silence and scene detection exist, freeze does not

LC turns ffmpeg filter logs into segments:
`src/main/ffmpeg.ts:414`
```
'-filter:v', `blackdetect=${mapFilterOptions(filterOptions)}`,
```
`src/main/ffmpeg.ts:435`
```
'-filter:a', `silencedetect=${mapFilterOptions(filterOptions)}`,
```
`src/main/ffmpeg.ts:316`
```
'-filter:v', `select='gt(scene,${minChange})',metadata=print:file=-:direct=1`, // direct=1 to flush stdout immediately
```
Defaults: black 2.0 s, silence 2.0 s at -60 dB, scene change 0.3 (`src/renderer/src/ffmpegParameters.ts:4-43`). A search of LC, VC and OC for `freezedetect` returns nothing. The shared runner (`src/main/ffmpeg.ts:345-394`) is the reusable shape: run a filter to `-f null -`, parse lines, emit `{start, end}`. Which detector fits depends on what idle footage looks like, which is unknown. The code is GPL-2.0, so copying it brings that licence.

## 8. The parts that matter are about 2% of the code

| Part | Lines |
|---|---|
| LC `losslessCutSingle` (useFfmpegOperations.ts 256-508) | 253 |
| LC `cutEncodeSmartPart` (same file, 511-579) | 69 |
| LC `smartcut.ts` | 93 |
| LC detection (main/ffmpeg.ts 301-438) | 138 |
| LC seek and step (useVideo.ts, shortStep) | about 60 |
| LC still capture | about 25 |
| LC `previewSync.ts` | 17 |
| **Total of 26,970** | **about 655 (2.4%)** |

VC: capture, cut, smart cut, keyframes and stepping are about 160 of 8,452 lines (1.9%). `videoservice.py` as a whole is 704.

## 9. The irreducible EndoCare editor

```ts
type Department = { id: string; name: string; channels: { id: string; name: string; order: number }[] }
type Patient    = { id: string; name: string; folder: string }
type Case       = {                       // one procedure, saved as case.json
  id: string; patientId: string; departmentId: string; startedAt: string
  tracks: { channelId: string; file: string; offset: number }[]  // offset: case time of the first frame
  cuts:   { id: string; in: number; out: number; by: 'user' | 'idle'; at: string; restoredAt?: string }[]
  stills: { id: string; channelId: string; t: number; file: string }[]
}
// local = caseTime - track.offset      kept  = whole case minus active cuts
// trash = cuts without restoredAt, shown under the patient's name
```

```
<patient id>_<name>/<case date>/
  case.json
  video/<channel>.mp4     written once, then never changed
  stills/<channel>_<time>.jpg
  export/
```

**A cut applies to all channels.** The channels are views of one event on one clock. A channel can be hidden or left out of an export, but has no cuts of its own. For auto trim, a stretch is idle only when the channels that count (at least the endoscope) are all idle; which ones count is a question for the doctor.

**The trash should be a list, not files.** The written requirement is that trimmed parts are kept "in thrash" with the patient's name in case something was missed. A list does that:

| | Cuts in a list, original kept | Trimmed pieces written as trash files |
|---|---|---|
| Trim | append one row | one ffmpeg run per channel per cut, then rewrite the original |
| Restore | set `restoredAt` | join the pieces back for every channel |
| Exactness | exact | copy cuts land on keyframes, so pieces overlap or channels slip (section 3) |
| Failure halfway | nothing lost | a patient recording can be left part written |
| Disk | nothing freed | nothing freed until the original is deleted |

This matches what LC does: the media stays, cuts live in a sidecar file, and removed parts are the inverse of the kept ones. LC's own "trash" is the operating system's, for whole files (`src/main/index.ts:380`, `shell.trashItem`); it has no patient label and no partial restore. The one thing a list does not do is free disk space. If space matters, that should be a separate, deliberate "delete original after export" step, with a retention period the hospital chooses.

Stills are real JPG files, so they survive whatever is later cut.

Operations:

1. `openCase()`: build one video per track, in channel order.
2. `seek(t)`, `play()`, `pause()`: the app owns the clock (as OC does); each video follows it with LC's jump-or-nudge rule. Playback skips active cuts.
3. `step(±1)`: one frame of the focused channel, then seek all.
4. `cut(in, out)`, `restore(cutId)`: edit the list only.
5. `suggestCuts()`: the idle detector proposes, a person accepts.
6. `still(channel | all)`: canvas draw to `stills/`, add a row.
7. `export()`: for each kept range and channel, find the keyframe at or before the range start, run `ffmpeg -ss <that> -i src -t <len> -c copy`, and note the real start beside the file. One joined, frame-exact file needs re-encoding.

Save `case.json` by writing a temporary file and renaming it over the old one, so a crash cannot leave half a file.

Estimated size (judgement from the sizes above, not measured):

| Piece | Lines |
|---|---|
| Patient form, folders, case load and save | 130 |
| Department channel settings | 40 |
| Clock, sync, skipping cuts | 120 |
| Channel grid | 60 |
| Timeline with cuts and marks | 170 |
| Trash view and restore | 50 |
| Transport, keys, pedal | 70 |
| Stills | 50 |
| Export (keyframe probe, ffmpeg) | 110 |
| **Total** | **about 800; plan for 700 to 1,000** |

Not counted: recording from the capture card (requirement 2, which this editor assumes has already written the files), idle detection, report layout, styling, user accounts, packaging.

## What we still don't know

- Whether the four monitors arrive as four files or one combined picture. If one file, the sync work disappears.
- How file offsets would be known: capture timestamps, or a person aligning one visible event. Whether separate captures drift over a long procedure.
- Codec, frame rate (constant or variable), keyframe spacing and audio in the real MP4s.
- How many streams the OT PC can play at once.
- Whether "trash" is also meant to free disk space, and how long recordings must be kept.

## Sources

- https://github.com/mifi/lossless-cut/tree/89a3d70d40ef6deaae8b7e72c283917b2289374e
- https://github.com/Vanilagy/mediabunny/tree/b9841632e89f9258e7d54039c18d239767e627ea
- https://github.com/ozmartian/vidcutter/tree/62d9b0657fd841c74a8d5bb184512ddaddacbce2
- https://github.com/OpenCut-app/opencut-classic/tree/cf5e79e919144200294fb9fed22a222592a0aeea
- https://github.com/OpenCut-app/OpenCut/tree/e668010778568641babef2cc40be4703ae6916d6
