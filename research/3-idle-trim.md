# Idle auto trim

A still-picture rule finds most "forgot to stop recording" tails and, on 20 synthetic clips, never cut real footage. It cannot see a scope that is out of the body and still moving. Synthetic clips are not evidence about real theatre footage.

## What idle can look like

| idle looks like | cheap signal | caught? |
|---|---|---|
| signal lost: black or blue screen | picture not changing | yes in tests |
| frozen frame | picture not changing | yes |
| scope withdrawn, lying still | picture not changing | yes, unless the noise is heavy |
| analog-style snow | none used | no, left in |
| blinking or animated overlay on an idle picture | picture not changing | no if the overlay is large |
| scope out of the body, still moving in a lit room | none | no. Needs a trained classifier |

## Method

1. ffmpeg decodes the video to 64x36 grey frames, two per second.
2. A frame is still when at most 2 of 2304 cells moved more than 6 grey levels, compared with both the previous frame and the first frame of the run. The second test stops a slow withdrawal passing as stillness.
3. Only a still run of 20 s or more that reaches the end of the file is cut, 5 s after it starts. Long still runs elsewhere are printed, never cut.
4. It does nothing if the file does not decode cleanly, if the decoded length disagrees with the header, if nearly the whole file is still, or if the tail is shorter than 20 s.
5. `--write` splits at the first keyframe at or after the suggested cut, without re-encoding, using ffmpeg's segment muxer. Kept part and trash part are decoded and their frame hashes must equal the original's, or nothing is written. A JSON record beside the trash part holds patient label, source, times, reason and the hash. `--restore` joins the two and checks the hashes again. The original is never written to.

The limit of 2 cells was tightened after probing: at 0.5% (about 11 cells) a 12 px moving tool in a 640 px frame was treated as idle and the clip would have been cut. The price is that a large blinking overlay and heavy noise now leave idle footage in.

## Results

`uv run prototype/test_idle_trim.py --speed`, ffmpeg 9.0.2, 640x360 25 fps clips.

| case | real footage (s) | length (s) | cut at (s) | real footage lost (s) | verdict |
|---|---|---|---|---|---|
| black tail | 30 | 70 | 35.0 | 0.0 | pass |
| blue no-signal tail | 30 | 70 | 35.0 | 0.0 | pass |
| frozen last frame | 30 | 70 | 35.0 | 0.0 | pass |
| scope still, sensor noise | 30 | 70 | 35.0 | 0.0 | pass |
| scope still, heavy noise | 30 | 70 | kept whole | 0.0 | missed |
| frozen, blinking overlay | 30 | 70 | kept whole | 0.0 | missed |
| analog-style snow | 30 | 70 | kept whole | 0.0 | missed |
| out of body, still moving | 30 | 70 | kept whole | 0.0 | left in, as expected |
| no idle at all | 60 | 60 | kept whole | 0.0 | pass |
| still pause mid-procedure | 75 | 75 | kept whole | 0.0 | pass |
| mid pause, then black tail | 72 | 120 | 77.0 | 0.0 | pass |
| 15 s idle tail (under 20 s) | 30 | 45 | kept whole | 0.0 | pass |
| 8 s clip with black end | 4 | 8 | kept whole | 0.0 | pass |
| whole file black | 0 | 60 | kept whole | 0.0 | pass |
| very slow withdrawal at end | 70 | 70 | kept whole | 0.0 | pass |
| still view, 8 px tool moving | 70 | 70 | kept whole | 0.0 | pass |
| still view, 12 px tool moving | 70 | 70 | kept whole | 0.0 | pass |
| still view, 24 px tool moving | 70 | 70 | kept whole | 0.0 | pass |
| very dim but moving view | 70 | 70 | kept whole | 0.0 | pass |
| damaged (truncated) file | 30 | 70 | kept whole | 0.0 | pass |

(The test output labels the combined case "mid pause, then frozen tail"; its tail is black.)

Speed: 120 s of 1080p25 H.264 analysed in 1.4 to 1.7 s (72 to 86 times real time) on this 16-thread PC. The clip was an ffmpeg test pattern, so real footage may be slower. Writing a split also decodes the source and both parts at full size; that was not timed.

### Splitting and restoring

| check | result |
|---|---|
| five clips that had a cut, plus one with audio | kept + trashed frames equal the original, 0 lost, 0 doubled, restore matches |
| where the split landed | 0.9 to 1.0 s after the suggestion (next keyframe, GOP 2 s here) |
| audio packets, one clip | 1685 + 1597 = 3282, restored 3282 |
| open-GOP encoding | refused: parts do not add up, nothing written |
| a single keyframe in the file | refused: no place to split without re-encoding |

No overlap between kept and trash, and no gap. The kept part is longer than suggested by up to one keyframe interval. Audio is checked here by packet count only; the tool itself verifies video frames only.

## Limits

- All thresholds were chosen on synthetic clips. Real sensor noise, compression, on-screen clocks and capture card "no signal" cards may move the results either way.
- A moving tool smaller than about 8 px in 640 (1 percent of width) was not tested as protected; at the looser limit it was cut. Very fine motion can still read as still.
- A very dim view (brightness at 4 percent in a probe) read as a blank, idle screen.
- A tail that is still but carries speech on the audio track is treated as idle.
- A legitimately still channel (a report or vitals screen) looks idle. Turn the feature on per channel.
- Channels are analysed one at a time. If the four must stay in sync, cut all at the latest suggested time. Not built.
- Restore needs the kept and trash files at the paths in the record.

## Published work and data

| work | what it offers | licence |
|---|---|---|
| [OoBNet, Lavanchy et al., Sci Rep 2023](https://doi.org/10.1038/s41598-023-36453-1), [code and weights](https://github.com/CAMMA-public/out-of-body-detector) | out-of-body classifier, ROC AUC 99.97% on its internal test set; laparoscopic surgery, not flexible endoscopy; training data not shared | [CC BY-NC-SA 4.0](https://github.com/CAMMA-public/out-of-body-detector/blob/main/LICENSE), non-commercial |
| [Zohar et al., MIDL 2020](https://proceedings.mlr.press/v121/zohar20a.html) | semi-supervised out-of-body segments in surgical video | no code found |
| [Wang et al., arXiv 2303.18106](https://arxiv.org/abs/2303.18106) | few-label out-of-body detection, robotic surgery | no code checked |
| [SurgAnon, arXiv 2612.18295](https://arxiv.org/abs/2612.18295), [code](https://github.com/suyashkumar234/SurgAnon) | preprint, robotic surgery | [MIT](https://github.com/suyashkumar234/SurgAnon/blob/main/LICENSE) for the code; weights terms unconfirmed |
| [Kelner et al., arXiv 2306.06960](https://arxiv.org/abs/2306.06960) | colonoscopy parsing including inside or outside the body | no code found |
| [Kim et al., Sci Rep 2024](https://doi.org/10.1038/s41598-023-51056-6) | colonoscopy "outside of the body" class; end point found within 3.26 s on average | data on request |
| [HyperKvasir](https://datasets.simula.no/hyper-kvasir/) | GI images and videos, useful as "inside" examples; no out-of-body label seen in its description | [CC BY 4.0](https://osf.io/mh9sj/) |
| [Cholec80 via TF-Cholec80](https://github.com/CAMMA-public/TF-Cholec80) | laparoscopic videos | [repo licence CC BY-NC-SA 4.0](https://github.com/CAMMA-public/TF-Cholec80/blob/master/LICENSE) |

I found no open dataset of out-of-body or idle frames for flexible GI endoscopy. That search was short, so treat it as unconfirmed. The next step for the moving-out-of-body case is to label the hospital's own tails; OoBNet can be tried as a yardstick only if non-commercial terms are acceptable.

## Sample footage to ask the hospital for

With ethics or department approval, de-identified, copied off the PC by their staff:

1. 10 to 20 whole recordings from the endoscopy channel, original files, not re-exported, including several where recording was left running.
2. 2 or 3 recordings from each of the other three monitors.
3. 2 minutes each of: scope on the trolley with the processor on; scope unplugged or processor off; cable to the capture card pulled; the processor's freeze button held.
4. For each file, the time the procedure really ended, marked by someone who knows.
5. Whether a clock or patient name is burnt into the picture, and whether audio is recorded.
6. `ffprobe -show_streams` output for one file, or the file itself, for codec, resolution, frame rate and keyframe interval.

## Run it

PowerShell, from the project folder:

    $env:FFMPEG_DIR = "$env:LOCALAPPDATA\Microsoft\WinGet\Packages\Gyan.FFmpeg_Microsoft.Winget.Source_8wekyb3d8bbwe\ffmpeg-9.0.2-full_build\bin"
    uv run prototype\idle_trim.py prototype\samples\pause_then_black_tail.mp4
    uv run prototype\idle_trim.py VIDEO.mp4 --write --patient "Test Patient 001"
    uv run prototype\idle_trim.py trash\RECORD.json --restore
    uv run prototype\test_idle_trim.py --speed
