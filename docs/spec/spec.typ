#import "kit.typ": *
#set page(margin: (left: 22mm, right: 22mm, top: 18mm, bottom: 16mm),
  footer: context [
    #set text(size: 7.6pt, fill: mute)
    EndoCare · engineering spec v1.0 #h(1fr) #counter(page).display()
  ])
#set text(size: 10.5pt)
#set par(leading: 0.72em, spacing: 1em, justify: false)
#show heading.where(level: 1): it => block(above: 34pt, below: 10pt, sticky: true)[
  #text(size: 8.2pt, tracking: 0.09em, fill: accent, weight: "medium", upper[Section #counter(heading).display()]) \
  #text(font: display, size: 23pt, weight: "regular", it.body)
]
#show heading.where(level: 2): it => block(above: 16pt, below: 6pt, sticky: true, text(font: labelf, size: 12pt, weight: "regular", it.body))
#set heading(numbering: "1.1")
#set enum(spacing: 0.75em)
#set list(spacing: 0.75em)
#show list: it => block(breakable: false, it)
#show enum: it => block(breakable: false, it)
#show raw.where(block: true): it => block(breakable: false, width: 100%, fill: soft, radius: 3.4mm, inset: 4mm, { set par(leading: 0.55em); set text(size: 8.6pt); it })

#text(size: 8.2pt, tracking: 0.08em, fill: mute, upper[Engineering spec · 26 December 2026 · author Dhharun])
#v(2pt)
#text(font: display, size: 30pt)[EndoCare, v0.1.0]
#v(2pt)
What we are building, how it is built, and how we know it works. Decisions here are final for v0.1.0 unless marked open or to confirm.

= The whole system on one page
Four ways in, one intake, one folder for each patient, one editor. The blue path is a normal case.

#dia(171,
  (
    m1: (0, 0, 33, 13, [Endoscopy], [monitor 1], "soft"),
    m2: (44, 0, 33, 13, [Channel 2], [to confirm], "soft"),
    m3: (88, 0, 33, 13, [Channel 3], [to confirm], "soft"),
    m4: (132, 0, 33, 13, [Channel 4], [add or remove], "ghost"),
    card: (52, 27, 62, 14, [Capture card], [one input for each channel], "ink"),
    ped: (0, 27, 33, 14, [Foot pedal], [marks a still], "soft"),
    rec: (52, 55, 62, 16, [Recorder], [one FFmpeg process a channel], "key"),
    live: (132, 55, 33, 16, [Live tiles], [small, never blocks], "soft"),
    f1: (0, 58, 33, 12, [Watched folder], [VisualScopy], "soft"),
    f2: (0, 75, 33, 12, [Bulk import], [drag in or USB], "soft"),
    f3: (0, 92, 33, 12, [Local API], [other software], "soft"),
    intake: (52, 85, 62, 16, [Intake], [check, fingerprint, file], "key"),
    store: (52, 115, 62, 18, [Patient folder], [recordings, stills, case.json], "ink"),
    idle: (132, 116, 33, 16, [Idle finder], [suggests a cut], "soft"),
    edit: (52, 147, 62, 16, [Review and editor], [all channels on one clock], "key"),
    trash: (0, 148, 33, 14, [Trash], [restore any cut], "soft"),
    out: (132, 148, 33, 14, [Export], [video and stills], "soft"),
  ),
  (
    ("m1", "b", "card", "t", (to: -20, key: true)), ("m2", "b", "card", "t", (to: -7)), ("m3", "b", "card", "t", (to: 7)), ("m4", "b", "card", "t", (to: 20, dash: true)),
    ("card", "b", "rec", "t", (key: true)), ("ped", "b", "rec", "l", (to: -3)), ("rec", "r", "live", "l"),
    ("rec", "b", "intake", "t", (key: true)),
    ("f1", "r", "intake", "l", (to: -4)), ("f2", "r", "intake", "l"), ("f3", "r", "intake", "l", (to: 4)),
    ("intake", "b", "store", "t", (key: true)), ("store", "r", "idle", "l"), ("idle", "b", "edit", "t", (to: 22)),
    ("store", "b", "edit", "t", (key: true)), ("edit", "l", "trash", "r"), ("edit", "r", "out", "l", (to: 0, fo: 3, key: true)),
  ))
#cap[Everything below the monitors runs on one PC in the theatre. The card takes a second output or a splitter, so the surgeon's own screens are untouched.]

= What we were asked for
The written list from the hospital is the authority. Two needs came from the conversation in the theatre.

#spec-table((40mm, 1fr, 22mm),
  th[Asked for], th[How we meet it], th[Section],
  [*Patient details make a folder*], [A short form creates the patient and the folder. Every file in the case lands there.], [9],
  [*Store files from the capture card*], [Our recorder reads the card directly.], [6],
  [*Add or remove channels*], [Room settings hold a list of channels: name, input, order.], [6],
  [*Show several channels, and edit*], [A grid that follows the list, on one clock.], [7],
  [*Trim, and keep what was trimmed*], [Cuts are entries in a list. The trash shows them under the patient's name, with restore.], [7],
  [*Stills for reports*], [Full-size JPGs from the pedal or from any frame.], [7],
  [*Trim the idle ending* (spoken)], [The idle finder suggests; a person accepts.], [8],
  [*No proprietary editor* (spoken)], [Every video part is open source.], [11],
)

== Not in v0.1.0
- *Cloud storage or remote access.* Patient video stays in the building.
- *Titles, music, transitions.* This is a trimming tool.
- *Diagnosis of any kind.* No AI reading of images. That would change what the law calls this product.
- *Replacing the theatre's monitors.* Our live view is for checking that recording works.

#pagebreak()
= Starting from LosslessCut
EndoCare is a fork of #link("https://github.com/mifi/lossless-cut")[github.com/mifi/lossless-cut], version 3.70.3. It is a desktop app that trims a video by copying the part you keep, so nothing is re-encoded.

#dia(82,
  (
    k: (0, 0, 48, 13, [Keep], [works today], "ink"),
    c: (59, 0, 48, 13, [Change], [there, but not right for us], "key"),
    a: (118, 0, 48, 13, [Add], [not there at all], "key"),
    k1: (0, 22, 48, 12, [Player and frame step], none, "soft"), k2: (0, 37, 48, 12, [Trim without re-encoding], none, "soft"),
    k3: (0, 52, 48, 12, [Full-size stills], none, "soft"), k4: (0, 67, 48, 12, [Undo and shortcuts], none, "soft"),
    c1: (59, 22, 48, 12, [One player], [becomes a grid], "ask"), c2: (59, 37, 48, 12, [Project file], [becomes case.json], "ask"),
    c3: (59, 52, 48, 12, [Black detection], [becomes the idle finder], "ask"), c4: (59, 67, 48, 12, [Remote control], [becomes the local API], "ask"),
    a1: (118, 22, 48, 12, [Card recorder], none, "soft"), a2: (118, 37, 48, 12, [Patients and folders], none, "soft"),
    a3: (118, 52, 48, 12, [Trash and restore], none, "soft"), a4: (118, 67, 48, 12, [Channel settings], none, "soft"),
  ),
  (("k", "b", "k1", "t"), ("c", "b", "c1", "t", (key: true)), ("a", "b", "a1", "t", (key: true))))

== Run it today
```sh
gh repo fork mifi/lossless-cut --clone
cd lossless-cut
yarn && yarn install-electron
yarn download-ffmpeg-win32-x64    # needs 7-Zip on the PATH
yarn dev
```
#cap[These are the steps in the project's own guide. We have read the code but not built it yet.]

== Where to make the changes
#spec-table((58mm, 1fr),
  th[File, under src/], th[What changes],
  [`renderer/src/App.tsx`], [2,892 lines around one video player. The channel grid starts here, and it is *the biggest job in the fork.*],
  [`renderer/src/Timeline.tsx`], [Draw one row for each channel, with cuts through all of them.],
  [`renderer/src/edlStore.ts`], [Saves cuts beside the video today. Point it at `case.json`.],
  [`renderer/src/hooks/` \ `useFfmpegOperations.ts`], [Trim and export. Run it once for each channel.],
  [`main/ffmpeg.ts`], [Has black, silence and scene detection. Add the idle finder.],
  [`main/httpServer.ts`], [78 lines, on this PC only, with no login. Grow it into the local API.],
)

== Two defaults to change first
+ *Remove "trash the source file".* LosslessCut can delete the original after an export. Take that choice out of the app.
+ *Turn off `make_zero` in exports.* It is on by default. In our test it left two channels *2 seconds apart* after the same cut.

#pagebreak()
= A case, from patient to report
Six steps for staff. The only automatic decision is a suggestion, and it waits for a person.

#dia(143,
  (
    a: (0, 0, 46, 15, [Enter patient], [number, name, procedure], "soft"),
    b: (60, 0, 46, 15, [Folder is made], [case opens], "soft"),
    c: (120, 0, 46, 15, [Press record], [all channels start], "key"),
    d: (120, 30, 46, 15, [Procedure], [pedal marks stills], "key"),
    e: (54, 30, 50, 15, [Stopped by staff?], none, "ask"),
    f: (0, 30, 40, 15, [Files are sealed], [read-only, fingerprint], "soft"),
    g: (0, 62, 40, 15, [Look for idle end], none, "soft"),
    k: (60, 57, 46, 13, [Keeps recording], [warns on screen], "ghost"),
    h: (54, 80, 50, 15, [Idle ending found?], none, "ask"),
    i: (120, 80, 46, 15, [Suggest a cut], [shows both sides], "key"),
    j: (118, 106, 50, 15, [Accept it?], none, "ask"),
    l: (54, 106, 50, 15, [Review and trim], [all channels together], "key"),
    m: (0, 106, 40, 15, [Trash], [under the patient's name], "soft"),
    n: (54, 130, 50, 13, [Export and stills], [ready for the report], "ink"),
  ),
  (
    ("a", "r", "b", "l", (key: true)), ("b", "r", "c", "l", (key: true)), ("c", "b", "d", "t", (key: true)), ("d", "l", "e", "r", (key: true)),
    ("e", "l", "f", "r", (key: true)), ("e", "b", "k", "t", (dash: true)), ("k", "l", "f", "b", (dash: true, to: 10)), ("f", "b", "g", "t", (key: true, fo: -10, to: -10)),
    ("g", "b", "h", "l", (key: true)), ("h", "r", "i", "l", (key: true)), ("i", "b", "j", "t", (key: true)), ("h", "b", "l", "t"),
    ("j", "l", "l", "r", (key: true)), ("l", "l", "m", "r"), ("l", "b", "n", "t", (key: true)),
  ),
  extra: { note(42, 31.5, [yes], c: accent, w: 10); note(82, 48.5, [forgot], w: 14); note(107, 81.5, [yes], c: accent, w: 10); note(81, 98, [no], w: 8); note(106, 107.5, [either], w: 12); note(41, 65.5, [when stopped], w: 19) })
#cap[Accepting adds the idle part to the trash. Declining keeps it. Either way the recording itself is unchanged.]

#pagebreak()
= Getting video in
*This is the question for the developers: record, import, watch or receive?* The answer is all four, through one door. Each path ends in the same intake, so a file is treated the same way however it arrived.

#dia(88,
  (
    a: (0, 0, 46, 16, [Record], [from the capture card], "key"),
    b: (0, 23, 46, 16, [Bulk import], [files, folders, USB drive], "soft"),
    c: (0, 46, 46, 16, [Watched folder], [copies new files], "soft"),
    d: (0, 69, 46, 16, [Local API], [resumable upload], "soft"),
    p: (66, 4, 40, 14, [Probe], [is it whole? what codec?], "soft"),
    q: (66, 25, 40, 14, [Fingerprint], [SHA-256, skip repeats], "soft"),
    r: (66, 46, 40, 14, [Match a patient], [staff confirm], "ask"),
    s: (66, 67, 40, 14, [Make it playable], [only if needed], "soft"),
    t: (126, 34, 40, 18, [Patient folder], [original kept as it came], "ink"),
  ),
  (
    ("a", "r", "p", "l", (to: -3, key: true)), ("b", "r", "p", "l", (to: -1)), ("c", "r", "p", "l", (to: 1)), ("d", "r", "p", "l", (to: 3)),
    ("p", "b", "q", "t", (key: true)), ("q", "b", "r", "t", (key: true)), ("r", "b", "s", "t", (key: true)), ("s", "r", "t", "b", (key: true)),
  ))

#spec-table((32mm, 1fr, 34mm),
  th[Way in], th[How it works], th[When],
  [*Record*], [Our recorder writes the file. No upload and no server: a standard card shows up in Windows as a video device that software can read.], [Main path, week 4],
  [*Bulk import*], [Drop in many files or a folder. Reads MP4, AVI and WMV, because the old software can write all three. Shows a list, and staff assign a patient.], [First to ship, week 2],
  [*Watched folder*], [Copies new files from the VisualScopy folder once they stop growing. Never moves or changes them.], [Week 2, once we know the folder],
  [*Local API*], [Another program sends a file in pieces and can resume after a dropped connection.], [Week 2, off by default],
)

== Is there an endpoint we can already call?
*None found.* The app in use sounds like #link("https://visualscopy.com/download")[VisualScopy] (to confirm on site). Its download page and #link("https://www.indiamart.com/proddetail/visualscopy-hd-7921035397.html")[reseller listing] mention no API. The listing does mention *export by FTP*. If the installed version has it, it can send files to a folder that we watch.

#block(breakable: false)[
== Questions for the developers
+ *Does the hospital run a PACS or DICOM server?* If so, that is a standard endpoint, and we add a fifth way in.
+ *Does the endoscopy processor save to a network share or USB?* If so, the watched folder covers it.
+ *Four files or one combined picture?* One file showing four screens would remove the need to sync.
+ *Will another PC send us files?* If not, the network side of the API stays off.
+ *How many old recordings should we bring in,* and do their names say which patient they belong to?
]

= The recorder
One process for each channel. Each writes a file that survives a crash, and becomes an MP4 when recording stops.

#dia(66,
  (
    a: (0, 14, 30, 16, [Card input], [1080p, 30 fps], "ink"),
    b: (45, 14, 34, 16, [FFmpeg], [one a channel], "key"),
    c: (95, 26, 34, 15, [Encode H.264], [on the graphics chip], "soft"),
    d: (95, 2, 34, 15, [Shrink], [480 × 270, 10 fps], "soft"),
    e: (142, 26, 24, 15, [MKV], [crash-safe], "soft"),
    f: (142, 2, 24, 15, [Live tile], none, "soft"),
    g: (137, 51, 29, 13, [MP4, sealed], [read-only], "ink"),
    h: (45, 51, 34, 13, [Pedal press], [saves the time], "soft"),
  ),
  (
    ("a", "r", "b", "l", (key: true)), ("b", "r", "c", "l", (key: true, fo: 3)), ("b", "r", "d", "l", (fo: -3)), ("c", "r", "e", "l", (key: true)), ("d", "r", "f", "l"),
    ("e", "b", "g", "t", (key: true, to: 2.5)), ("h", "r", "g", "l"),
  ))

```sh
# One channel: full-quality file plus a small live picture
ffmpeg -f dshow -rtbufsize 256M -video_size 1920x1080 -framerate 30 \
  -i video="DEVICE PATH" \
  -c:v h264_qsv -b:v 8M -g 30 -f matroska rec-001.mkv \
  -vf scale=480:270,fps=10 -f mjpeg pipe:1

# On stop: repackage without re-encoding, then set read-only
ffmpeg -i rec-001.mkv -c copy -movflags +faststart rec-001.mp4
```
#cap[The second command was run here. The first has the right shape but has not yet met a real card: that is week 1.]

== Why MKV first
We killed a recording after 12 seconds. *A plain MP4 was lost completely. The MKV gave back 9.6 seconds.* On start, EndoCare looks for any leftover MKV and finishes it.

== How many channels, what hardware
#spec-table((22mm, 1fr, 34mm, 34mm),
  th[Channels], th[Hardware], th[Disk, one hour], th[Encode test],
  [*1*], [One USB capture box], [3.6 GB], [2.5 s],
  [*2*], [Two boxes on separate USB controllers, or a dual card], [7.2 GB], [not run],
  [*4*], [One 4-input PCIe card, such as #link("https://www.magewell.com/tech-specs/pro-capture-quad-hdmi")[Magewell Quad HDMI]], [14.4 GB], [4.2 s],
  [*8*], [Two 4-input cards], [28.8 GB], [6.7 s],
)
#cap[Disk is at 8 Mbit/s a channel, a setting we chose. The encode test is the time to encode 20 seconds of made-up 1080p video on every channel at once, on a development laptop with Intel Quick Sync. The theatre PC will differ.]

== Rules the recorder follows
- *Inputs are matched by serial number, then by device path,* never by name or order. Four identical inputs look the same to Windows.
- *A missing input says so on screen.* The rest keep recording.
- *A keyframe every second,* so a trimmed export can start within a second of the cut.
- *Every file stores its start time* from the PC's clock. That is how the channels line up later.
- *Low disk blocks a new case* before it begins, not halfway through.

= The review screen and editor
The screen is a grid of channels over one timeline. LosslessCut shows one video, so this grid is new.

#let tile(x, y, w, h, t, on: false) = place(top + left, dx: x * 1mm, dy: y * 1mm, box(width: w * 1mm, height: h * 1mm, radius: 2mm, fill: if on { rgb("#34383d") } else { rgb("#4a4f55") }, stroke: if on { 1.4pt + accent } else { none }, inset: 2mm, align(left + bottom, text(size: 8pt, fill: white, t))))
#let bar(x, y, w, h, c, r: 1mm) = place(top + left, dx: x * 1mm, dy: y * 1mm, rect(width: w * 1mm, height: h * 1mm, fill: c, radius: r))
#block(width: 100%, height: 112mm, breakable: false, fill: soft, radius: 5mm, above: 12pt, below: 8pt, {
  note(6, 5, text(font: labelf, size: 11pt, fill: ink)[Case 1042], w: 60, a: left)
  note(6, 10.5, [Upper endoscopy · sample patient], w: 70, a: left)
  place(top + left, dx: 135mm, dy: 5mm, box(width: 25mm, height: 8mm, fill: accent, radius: 4mm, align(center + horizon, text(font: labelf, size: 9pt, fill: white)[Export])))
  tile(6, 17, 57, 29, [Endoscopy], on: true); tile(65, 17, 57, 29, [Channel 2])
  tile(6, 48, 57, 29, [Channel 3]); tile(65, 48, 57, 29, [Channel 4])
  note(127, 17, text(font: labelf, size: 9.6pt, fill: ink)[Trash], w: 34, a: left)
  for (i, t) in (([12:10 to 12:52], [cut by staff]), ([41:20 to 44:05], [idle ending])).enumerate() {
    note(127, 24 + i * 13, text(fill: ink, t.at(0)), w: 34, a: left); note(127, 28 + i * 13, [#t.at(1) · #text(fill: accent)[Restore]], w: 36, a: left)
  }
  note(127, 53, text(font: labelf, size: 9.6pt, fill: ink)[Stills], w: 34, a: left)
  for i in range(3) { bar(127 + i * 11.5, 59, 10, 7.5, rgb("#4a4f55")) }
  note(127, 69, [3 ready for the report], w: 36, a: left)
  for i in range(4) { let y = 84 + i * 4.4; bar(6, y, 40, 3, rgb("#9fb4c2")); bar(46, y, 4, 3, white); bar(50, y, 91, 3, rgb("#9fb4c2")); bar(141, y, 19, 3, white) }
  bar(82, 81.5, 0.6, 21, accent, r: 0mm); bar(80.8, 80.5, 3, 3, accent, r: 1.5mm)
  note(6, 104.5, [Back · Play · Forward · Frame by frame], w: 70, a: left); note(110, 104.5, [Set in · Set out · Cut · Still], w: 50, a: right)
})
#cap[Layout sketch, with sample data. White gaps on the timeline are cuts. They run through every channel, because all four show the same moment.]

== One clock, and channels that follow it
The app keeps the time. Each video is a follower with its own start offset. Several times a second, each follower checks how far off it is.

#dia(35,
  (
    a: (0, 10, 34, 15, [Case clock], [the app keeps time], "key"),
    b: (52, 10, 40, 15, [How far off?], none, "ask"),
    c: (112, 0, 54, 10, [Under 30 ms: leave it], none, "soft"),
    d: (112, 12.5, 54, 10, [Under 1 s: play 5% faster or slower], none, "soft"),
    e: (112, 25, 54, 10, [Over 1 s: jump to the right time], none, "soft"),
  ),
  (("a", "r", "b", "l", (key: true)), ("b", "r", "c", "l"), ("b", "r", "d", "l"), ("b", "r", "e", "l")))

== The seven operations
#spec-table((24mm, 1fr),
  [*Open*], [Load one video for each channel, in the room's order.],
  [*Play, seek*], [Move the clock. Playback skips the parts that are cut.],
  [*Step*], [Move one frame on the chosen channel. The others follow.],
  [*Cut*], [Add `{in, out}` to the list. Nothing on disk changes except `case.json`.],
  [*Restore*], [Mark the cut as restored. It returns to the timeline.],
  [*Still*], [Save the current frame, full size, as a JPG. One channel or all of them.],
  [*Export*], [Copy the kept ranges into new files. The recording stays as it was.],
)

== What export really does
Copying video without re-encoding can only begin on a keyframe. We asked for a cut at 9.4 s; the file *still held video from 9.0 s,* hidden from normal players. So export has two modes:
- *Fast:* no quality loss, takes seconds, may carry up to one hidden second before the cut. This is LosslessCut's own method. Right for the patient's own folder.
- *Exact:* re-encodes, starts on the exact frame and holds nothing else. *Always used when a file leaves the hospital.*

= The idle finder
Twice a second it shrinks the picture and asks how much has changed. If the picture is still or blank right up to the end of the file, for 20 seconds or more, it suggests a cut.

#let d = json("idle.json")
#block(width: 100%, height: 56mm, breakable: false, above: 12pt, below: 4pt, {
  let (W, H, y0) = (166, 34, 8)
  let sx(t) = t / d.duration * W
  let sy(v) = y0 + H - v / 0.75 * H
  bar(sx(24), y0, sx(26), H, soft, r: 0mm)
  bar(sx(77), y0, sx(43), H, tint, r: 0mm)
  let pts = d.s.slice(1).enumerate().map(((i, v)) => (sx((i + 1) / 2) * 1mm, sy(v) * 1mm))
  place(top + left, curve(stroke: (paint: ink, thickness: 1pt, join: "round"), curve.move(pts.first()), ..pts.slice(1).map(p => curve.line(p))))
  place(top + left, line(start: (sx(77) * 1mm, 5mm), end: (sx(77) * 1mm, (y0 + H) * 1mm), stroke: 1.5pt + accent))
  note(sx(24), 1.5, [A pause of 26 s: left alone], w: sx(26), c: ink)
  note(sx(77) + 1.5, 1.5, text(font: labelf, size: 9pt)[Suggested cut, 77 s], w: 50, c: accent, a: left)
  note(sx(72) + 9, y0 + 14, [Blank from 72 s to the end], w: 50, c: ink)
  for t in (0, 30, 60, 90, 120) { note(calc.min(calc.max(sx(t) - 8, 0), W - 16), y0 + H + 2, [#t s], w: 16, a: if t == 0 { left } else if t == 120 { right } else { center }) }
})
#cap[A real run of the prototype on a made-up clip. The line shows how much of the picture changed. The cut sits 5 seconds after the picture went blank, as a margin.]

#dia(41,
  (
    a: (0, 0, 38, 14, [Still to the end?], none, "ask"),
    b: (50, 0, 32, 14, [20 s or more?], none, "ask"),
    c: (94, 0, 32, 14, [Read cleanly?], none, "ask"),
    d: (138, 0, 28, 14, [Suggest], [5 s margin], "key"),
    e: (50, 28, 76, 12, [Leave the recording alone], none, "ghost"),
  ),
  (("a", "r", "b", "l", (key: true)), ("b", "r", "c", "l", (key: true)), ("c", "r", "d", "l", (key: true)), ("a", "b", "e", "l"), ("b", "b", "e", "t", (to: -18)), ("c", "b", "e", "t", (to: 18))),
  extra: { note(38, 0.5, [yes], w: 12, c: accent); note(82, 0.5, [yes], w: 12, c: accent); note(126, 0.5, [yes], w: 12, c: accent); note(8, 23, [no], w: 10); note(67, 17.5, [no], w: 10); note(111, 17.5, [no], w: 10) })

- *It catches* a black or blue screen, a frozen picture, and a scope lying still.
- *It misses* a scope out of the body that is still moving, a very noisy picture, and a screen with something large blinking on it. Staff trim those by hand in v0.1.0.
- *In 20 made-up clips it never cut procedure footage.* It missed 3 idle endings, which is the safe way to fail.
- *With several channels,* the ending counts as idle only if the endoscope channel is idle. A vitals or report screen can look idle all day, so this is switched on for each channel.
- *Clips we made are not evidence about a real theatre.* We need at least ten recordings that were left running, with patient details removed, before anyone relies on this.

#pagebreak()
= How a case is stored
Plain files in plain folders. If EndoCare vanished tomorrow, the hospital could still open every video.

#dia(74,
  (
    a: (0, 0, 40, 16, [Department], [name, channels], "soft"),
    b: (63, 0, 40, 16, [Patient], [hospital number, name], "soft"),
    c: (63, 26, 40, 16, [Case], [one procedure], "key"),
    d: (0, 26, 40, 16, [Channel], [name, input, order], "soft"),
    e: (0, 57, 40, 16, [Recording], [file, start offset], "soft"),
    f: (63, 57, 40, 16, [Cut], [in, out, by, restored], "soft"),
    g: (126, 57, 40, 16, [Still], [file, channel, time], "soft"),
    h: (126, 26, 40, 16, [Audit log], [who, what, when], "soft"),
  ),
  (("a", "b", "d", "t"), ("b", "b", "c", "t", (key: true)), ("d", "b", "e", "t"), ("c", "b", "e", "t", (fo: -12, to: 12)), ("c", "b", "f", "t", (key: true)), ("c", "b", "g", "t", (fo: 12)), ("c", "r", "h", "l"), ("d", "r", "c", "l")))

#grid(columns: (1fr, 1fr), column-gutter: 5mm,
```
EndoCare/Endoscopy/2026/
  P-1042/
    2026-12-26_1405/
      case.json
      recordings/
        01-endoscopy.mp4
        02-channel-2.mp4
      stills/
        01_00-41-10.jpg
      exports/
```,
```json
{ "patient": "P-1042",
  "recordings": [
    { "channel": "ch1", "offset": 0.0,
      "file": "01-endoscopy.mp4",
      "sha256": "..." } ],
  "cuts": [
    { "in": 2480, "out": 2645,
      "by": "idle",
      "acceptedBy": "...",
      "restoredAt": null } ] }
```)

*The trash is the list of cuts that have not been restored,* shown under the patient's name. No second copy of the video is made, so a crash during a trim cannot damage a recording. It also means *trimming frees no disk space.* If the hospital needs the space back, that is a separate, approved deletion.

== The life of a case
#dia(47,
  (
    a: (0, 14, 26, 14, [Open], none, "soft"),
    b: (38, 14, 30, 14, [Recording], none, "key"),
    c: (80, 14, 26, 14, [Sealed], [read-only], "ink"),
    d: (118, 14, 48, 14, [In review], [cut, restore, still], "key"),
    e: (38, 35, 30, 12, [Recovering], [after a crash], "ghost"),
    f: (118, 35, 48, 12, [Exported], none, "soft"),
  ),
  (("a", "r", "b", "l", (key: true)), ("b", "r", "c", "l", (key: true)), ("c", "r", "d", "l", (key: true)), ("b", "b", "e", "t", (dash: true)), ("e", "r", "c", "b", (dash: true)),
   ("d", "b", "f", "t", (key: true, fo: -10, to: -10)), ("f", "t", "d", "b", (fo: 10, to: 10)), ("c", "t", "a", "t", (kmin: 13))),
  extra: note(32, -1, [more video for the same case], w: 42))

#pagebreak()
= The local API
LosslessCut has a small experimental API for remote control. We replace it with one built around cases. It listens *only on the same PC* until an administrator turns on the network, which then needs HTTPS and a token for each device.

#spec-table((72mm, 1fr),
  [`GET  /v1/rooms` · `PUT /v1/rooms/:id`], [Read or change a room's channels.],
  [`GET  /v1/devices`], [Card inputs that Windows can see, with serial numbers.],
  [`POST /v1/cases` · `GET /v1/cases?q=`], [Create a case, which makes the folder. Search cases.],
  [`POST /v1/cases/:id/record/start`], [Start every channel. `/stop` ends and seals them.],
  [`POST /v1/cases/:id/files`], [Send a video in pieces, using the open #link("https://tus.io")[tus] protocol.],
  [`POST /v1/imports` · `GET /v1/imports/:id`], [Import a folder in bulk. Follow its progress.],
  [`POST /v1/cases/:id/stills`], [Save a frame: channel and time.],
  [`GET  /v1/cases/:id/suggestions`], [What the idle finder proposes.],
  [`POST /v1/cases/:id/cuts`], [Add a cut. `/cuts/:cutId/restore` brings it back.],
  [`POST /v1/cases/:id/exports`], [Export, `fast` or `exact`.],
  [`GET  /v1/events`], [Live updates: recording, signal lost, low disk, import done.],
)
There is no `DELETE` for a recording or for the trash.

= Open source, and what it asks of us
*The fork makes EndoCare GPL-2.0.* The hospital may use and change it freely. EndoCare can be sold, but every customer who gets the app must be offered its full source code. It cannot become a closed product.

#spec-table((38mm, 24mm, 1fr),
  th[Taking], th[Licence], th[For],
  [*#gh("mifi/lossless-cut")*], [GPL 2.0 only], [The base of the app: player, timeline, trim, stills.],
  [*#gh("FFmpeg/FFmpeg")*], [GPL build], [Record, repackage, export. The fork downloads a GPL build and runs it as its own program.],
  [*#gh("electron/electron"), #gh("facebook/react")*], [MIT], [The Windows app and its screens. Already in the fork.],
  [*#gh("expressjs/express"), #gh("colinhacks/zod")*], [MIT], [The local API and its checks. Already in the fork.],
  [*#gh("tus/tus-node-server")*], [MIT], [Uploads that survive a dropped connection.],
  [*#gh("paulmillr/chokidar")*], [MIT], [Watching a folder.],
  [*#gh("WiseLibs/better-sqlite3")*], [MIT], [Search index and audit log.],
)
#spec-table((38mm, 24mm, 1fr),
  th[Leaving], th[Licence], th[Why],
  [*#gh("Vanilagy/mediabunny")*], [MPL 2.0], [In reserve. If EndoCare must ever be closed source, we rewrite the editor on this instead of the fork.],
  [*#gh("OpenCut-app/OpenCut")*], [MIT], [Being rewritten; its timeline is a placeholder today.],
  [*#gh("mltframework/shotcut"), #gh("KDE/kdenlive")*], [GPL 3.0], [Full editors that blend every track into one video.],
  [*#gh("remotion-dev/remotion")*], [Its own], [Not open source. Paid above three employees.],
)
*Three rules follow.* Keep LosslessCut's copyright and licence notices, and mark what we changed. Offer the FFmpeg source with the app too. Don't add Apache-2.0 or GPL-3.0 libraries to the app, because they don't mix with GPL-2.0-only code. H.264 patents are separate: get them checked before a sale.

= Security and patient privacy
This is our engineering reading and assumes the hospital is in India. It is not legal advice.
- *Paths carry the hospital number only.* Names live inside the app, where a login protects them. The trash still shows the patient's name, as asked.
- *Named logins,* a screen that locks itself, and an encrypted disk and backup.
- *Every action is logged* and the log only grows: who opened, cut, restored, exported.
- *Deleting needs a written hospital rule* and two people. We found no Indian rule about trimmed footage, so we treat it as part of the recording.
- *India's data protection duties (DPDP Act) start on 13 May 2027.* We build to them now.
- *Probably not a medical device,* because it stores and trims and makes no diagnosis. That changes if anyone operates while looking at our screen. Get an opinion before selling it.
- *Electrical safety comes first.* A PC wired to theatre equipment may need isolation. The hospital's biomedical engineer signs off before anything is plugged in.

= Testing
#spec-table((38mm, 1fr),
  th[Checked already], th[Result],
  [*Crash while recording*], [MKV gave back 9.6 of 12 seconds. A plain MP4 gave back nothing.],
  [*Trim without re-encoding*], [Works. Carries the video back to the last keyframe, 0.4 s in our run.],
  [*Four channels encoding*], [Nearly five times faster than real time on a laptop with Quick Sync.],
  [*Idle ending*], [20 made-up clips: *no procedure footage cut,* 3 idle endings missed. Splitting and rejoining lost no frames.],
)
#spec-table((38mm, 1fr),
  th[Still to test], th[How],
  [*The fork builds*], [Week 1, day one. Then run the project's own `yarn check` on every change.],
  [*A real capture card*], [One USB box in week 1, then the 4-input card.],
  [*Channels in step*], [Feed one running clock into all four inputs and compare the pictures. Pass is 100 ms.],
  [*Two-hour recording*], [Four channels, count every frame, watch disk and heat.],
  [*Playback on the theatre PC*], [Four full-size videos at once. If it stutters, play smaller copies.],
  [*Every import format*], [Real MP4, AVI and WMV files from the old software.],
  [*Staff use*], [#gh("microsoft/playwright") for the screens; two staff, no training, one case each.],
)

= Release plan
#let wk = (166 - 40) / 6
#let row(i, t, a, n, key: false) = { note(0, 9.8 + i * 9.5, text(size: 9.4pt, fill: ink, t), w: 40, a: left); bar(40 + (a - 1) * wk, 8 + i * 9.5, n * wk - 1.5, 6.5, if key { accent } else { rgb("#c9d6df") }, r: 3.25mm) }
#block(width: 100%, height: 68mm, breakable: false, above: 12pt, below: 8pt, {
  for w in range(6) { note(40 + w * wk, 0, [Week #(w + 1)], w: wk - 1.5) }
  row(0, [Fork, visit, bench], 1, 1, key: true); row(1, [Store and import], 2, 1); row(2, [Editor and trash], 3, 2); row(3, [Four-channel recorder], 3, 2, key: true)
  row(4, [Idle finder, export], 5, 1); row(5, [Dry runs in theatre], 6, 1, key: true)
})

#spec-table((26mm, 1fr),
  th[End of], th[It must work],
  [*Week 1*], [Our fork builds and trims one real video. One live channel records for 30 minutes. All five open questions answered.],
  [*Week 2*], [A folder of old recordings imports in bulk, and each lands under the right patient.],
  [*Week 3*], [Four files play in step. A cut can be made and restored.],
  [*Week 4*], [Four live inputs record for two hours. The pedal saves stills.],
  [*Week 5*], [The idle finder runs on real samples with no procedure footage suggested for cutting.],
  [*Week 6*], [Five dry-run cases beside VisualScopy. Then go or no-go.],
)
*Rollback is simple.* VisualScopy keeps recording on its own feed throughout. If EndoCare fails, switch it off and nothing is lost.

= Release notes, v0.1.0
#block(breakable: false)[
== New
- Records any number of channels into one patient folder.
- Plays every channel together, on one timeline.
- Cuts, with a trash that restores in one click.
- Stills from the pedal or from any frame.
- Suggests a cut when the recording was left running.
- Imports MP4, AVI and WMV in bulk.
]
#block(breakable: false)[
== Known limitations
- The idle finder can't recognise a scope that is out of the body but still moving.
- Trimming doesn't free disk space.
- Fast exports may hide up to one second before a cut.
- No sound, no DICOM, no report writer.
]
#block(breakable: false)[
== Requires
- Windows 10 or 11, 64-bit, with a graphics chip that encodes H.264.
- A capture card that Windows sees as a video device, with one input for each channel.
- A second video output or a splitter for each monitor. No copy-protected HDMI.
- About 15 GB of free disk for each hour of four-channel recording.
]

= Risks
#spec-table((46mm, 1fr),
  th[Risk], th[What we do],
  [*The card can't be shared*], [Assume two programs can't read one input. Split the signal and give EndoCare its own card.],
  [*A monitor has no spare output*], [Use a splitter, with the biomedical engineer's agreement.],
  [*A real cut is missed or wrong*], [The recording never changes. Every cut can be restored.],
  [*The PC is too weak for four videos*], [Play smaller copies while editing. Export from the originals.],
  [*The fork falls behind LosslessCut*], [Put new code in our own files, and bring in its updates once a month.],
  [*We need a closed product later*], [The fork can't be one. Decide before week 3, when the grid work starts.],
  [*The disk fills up*], [Warn early, block new cases, and agree on a retention rule in week 1.],
  [*Wrong patient*], [Staff confirm the patient on every import, and the name stays on screen while recording.],
)
