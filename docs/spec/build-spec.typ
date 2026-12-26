#import "kit.typ": *
#set document(title: "EndoCare: build spec", author: "Dhharun")
#set page(paper: "a4", margin: (left: 18mm, right: 18mm, top: 14mm, bottom: 11mm))
#set text(font: "Google Sans", size: 10.5pt, fill: ink, lang: "en")
#set par(leading: 0.72em, spacing: 0.95em, justify: false)
#show link: it => text(fill: accent, it)
#show strong: set text(weight: "medium")
#show raw: set text(font: "JetBrains Mono", size: 9.3pt)
#let label(t) = block(above: 20pt, below: 7pt, text(size: 8.6pt, tracking: 0.09em, fill: accent, weight: "medium", upper(t)))
#let lyr(t, s) = [#text(weight: "medium", t) \ #text(size: 9.4pt, fill: mute, s)]
#set enum(numbering: n => text(fill: accent, weight: "medium")[#n], spacing: 0.55em, body-indent: 4pt, indent: 0pt)
#set list(marker: text(fill: accent)[–], spacing: 0.55em, body-indent: 4pt, indent: 0pt)
#let running = grid(columns: (1fr, auto), align: (left + bottom, right + bottom),
  text(size: 8.2pt, tracking: 0.08em, fill: mute, upper[Build spec · EndoCare · v1]),
  text(size: 8.4pt, fill: mute)[Dhharun · 26 December 2026])

#page(margin: (left: 24mm, right: 24mm, top: 30mm, bottom: 24mm))[
  #text(size: 9pt, tracking: 0.12em, fill: mute, upper[EndoCare · Build spec v1])
  #v(1fr)
  #block(width: 100%, text(font: display, size: 66pt, hyphenate: false)[#set par(leading: 0.16em); Every monitor \ in the theatre, \ one editor])
  #v(14pt)
  #block(width: 74%, text(size: 13pt, fill: mute)[#set par(leading: 0.6em); An app that records each screen in an operation theatre, plays them together, trims the video and keeps what was cut. A short brief, then the engineering spec.])
  #v(1.4fr)
  #text(size: 11pt)[Dhharun] \
  #text(size: 10pt, fill: mute)[26 December 2026]
]

#running
#v(4pt)
#text(font: display, size: 32pt)[The product: what does what]
#v(2pt)
#text(size: 12pt)[*How it works.* Staff type in the patient's details and EndoCare makes the patient's folder. They press record, and every channel in the room is saved through the capture card as its own MP4. The foot pedal marks stills. Afterwards they open the case, and all the channels play side by side on one clock. They cut the parts they don't need. Cut parts wait in the trash under the patient's name and come back with one click. If the recording was left running, EndoCare finds the idle ending and suggests the cut. Stills are ready for the report. The original recording never changes.]
#v(4pt)
#text(size: 12pt)[#text(fill: accent, weight: "medium")[Open to change:] *base* (a fork of LosslessCut) · *capture card* (one 4-input PCIe card, to confirm) · *live view* (small live tiles while recording) · *cuts* (apply to every channel) · *folder names* (hospital number) · *VisualScopy* (keeps running beside us at first).]
#label[What each part does]
#table(columns: (37mm, 1fr, 45mm), stroke: none, inset: (x: 0pt, y: 3.4pt), column-gutter: 12pt,
  th[Part], th[Does], th[Built from],
  lyr[Recorder][Theatre PC, one process a channel], [Reads each card input, writes full-quality video, and feeds a small live picture to the screen. One dead input never stops the others.], [#gh("FFmpeg/FFmpeg"), run as a separate program],
  lyr[Intake][Theatre PC], [The single way in for every file: from the recorder, a watched folder, a bulk import or our API. Checks it, fingerprints it, files it under a patient.], [#gh("paulmillr/chokidar"), #gh("tus/tus-node-server"), ffprobe],
  lyr[Review and editor][Theatre PC or a desk PC], [Any number of channels on one clock. Play, pause, step a frame, cut, restore, save a still, export.], [Our fork of #gh("mifi/lossless-cut") (Electron, React, TypeScript)],
  lyr[Idle finder][After each recording], [Looks for a still or blank ending and suggests where to cut. A person decides.], [Our own code, working prototype in the repo],
  lyr[Case store][Encrypted local disk], [One folder a patient, one `case.json` a procedure. A small index makes search fast and can be rebuilt.], [Plain files, #gh("WiseLibs/better-sqlite3")],
  lyr[Local API][Same PC, off the network by default], [Every action the screen can take, open to other hospital software.], [#gh("expressjs/express"), #gh("colinhacks/zod"), both already in the fork],
)

#pagebreak()
#running
#v(10pt)
#columns(2, gutter: 10mm)[
  #label[Decided]
  - *Fork LosslessCut.* It already plays, trims without quality loss and saves stills. We add channels, patients, the trash and recording.
  - *Channels are a list,* set for each department. Four is only what endoscopy has.
  - *We record from the card ourselves.* Watching the old software's folder is the fallback.
  - *A cut is a line in a list.* The recording is written once and never edited.
  - *Trash is never emptied automatically.*
  - *A person confirms* every automatic trim.
  - *Everything stays on site.* No cloud, no telemetry.
  - *Open source, under GPL-2.0,* because the fork is. Whoever gets the app gets the source.

  #label[Who owns what]
  Names to be assigned on day one.
  - *Capture engineer:* recorder, devices, pedal.
  - *Editor engineer:* review screen, cuts, export.
  - *Platform engineer:* intake, API, store, installer.
  - *Hospital contact:* access, samples, sign-off.

  #label[Find out this week]
  + *Which card, and what outputs?* Photograph the card, the monitors' backs and the cables.
  + *What format are today's files?* Get one real file and run `ffprobe` on it.
  + *Where does VisualScopy save?* The folder decides whether bulk import works on day one.
  + *What do monitors 2 to 4 show,* and must they always be recorded?
  + *Who may approve plugging in?* The hospital's biomedical engineer must agree first.

  #colbreak()
  #label[Left open for later]
  *Report writing* beyond saving stills. *DICOM and PACS,* if the hospital has them. *Sound.* *Teaching exports* with names masked. *Tablet review* over the hospital network.

  #label[Six weeks from kick-off]
  *Week 1* Fork running, site visit, one live channel. \
  *Week 2* Case store, intake, bulk import. \
  *Week 3* Review screen, one clock, cuts, trash. \
  *Week 4* Four channels on the real card, pedal. \
  *Week 5* Idle finder on real samples, export. \
  *Week 6* Dry runs in theatre; go or no-go. \
  #text(fill: mute)[The start date is to confirm.]

  #label[It passes if]
  - *Two hours, four channels,* recorded with no gap.
  - Channels stay within *100 ms* of each other.
  - *Zero* seconds of a procedure lost to a trim.
  - Pulling the plug loses *under 5 seconds.*
  - Staff trim a case and save a still *without help.*

  #label[Guardrails]
  Never write to a finished recording, and never offer to delete one. Never put a patient's name in a file path. Never empty the trash on a timer. Never guess which card input is which: if one is missing, say so. Procedures are performed from the theatre's own monitors, never from our screen.
]

#include "spec.typ"
