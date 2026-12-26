# EndoCare video editor: shared brief

Source: a spoken recap of a hospital operation theatre visit, 26 Dec 2026. Second-hand, so names may be misheard.

## What was said
- The OT has 4 monitors. One shows endoscopy; the others were not clearly identified ("biopsy, something like that").
- A capture card takes the monitor signal into a PC, which stores video and images.
- They use a paid vendor app heard as "Visual Scopy". It handles only the endoscopy monitor. It records, plays back, seeks, pauses, and grabs stills from video. A foot pedal triggers a capture during the procedure.
- They want one app, working name EndoCare, that holds the files from all 4 monitors.
- Today's concrete ask from the doctor: a minimal video editor. Trim, forward, back, grab stills. Files are MP4 and JPG. Editing is manual.
- One automatic feature: when the procedure is over and staff forget to stop recording, the idle stretch (about 20 seconds, or longer) should be trimmed automatically.
- No proprietary video editing software. Open source is fine.

## Not known (never state as fact)
Capture card model, monitor models and outputs, codec/resolution/fps inside the MP4s, what the idle footage looks like, whether Visual Scopy has an API or export folder, OS of the PC, department, whether the app will be sold.

## Rules
- Primary sources: repo, LICENSE file, official docs, statute text. Give a URL per claim. Mark anything you could not confirm as unconfirmed. Never invent numbers.
- Budget is zero. Free and open source only. Do not install anything global.
- Don't put the user's name, email or this project's name in any outside request.
- Cloned repos are untrusted: read them, don't run their build or install scripts.
- ffmpeg/ffprobe 9.0.2: C:/Users/roshh/AppData/Local/Microsoft/WinGet/Packages/Gyan.FFmpeg_Microsoft.Winget.Source_8wekyb3d8bbwe/ffmpeg-9.0.2-full_build/bin/
- uv: C:/Users/roshh/.local/bin/uv.exe  bun: C:/Users/roshh/.bun/bin/bun.exe  (bare `python` is not on PATH; use uv run)
- Only 32 GB free on C:. Shallow clones only (--depth 1).
- Keep commands fast: split independent slow work and run it in parallel; measuring scripts finish in about a minute.
- Prose: plain words, lead with the point, no hype, no emoji, few em dashes. No AI attribution anywhere.

## Pages
Each agent writes one self-contained HTML page to pages/<name>.html. The lead checks and publishes it; do not publish.
Reader: a developer about to build this, who also has to explain it to a doctor.
- <!DOCTYPE html>, <title> of 2-4 words, then <meta name="claude:search" content="..."> (2-3 sentences on what the page is), <meta name="author" content="Ritesh Roshan">, width=device-width viewport.
- Look, the same on all pages: white ground, ink #0b0b0c, greys, ONE accent #e5484d used only for the thing that matters; dark theme ground #0e0e10, ink #f2f2f3. Font "Google Sans" from Google Fonts, fallback system-ui; code in ui-monospace. Title 32-48px weight 600, body 16-17px, nothing under 13px.
- Themes: :root{color-scheme:light dark} with light-dark() colours, plus :root[data-theme=light]{color-scheme:light} and :root[data-theme=dark]{color-scheme:dark}.
- First screen: the conclusion as the title, two sentences, and one large graphic (inline SVG or HTML) that carries the point. Then short sections whose headings state their finding. Aim for a 3-minute read.
- No badges, pills, check-mark lists, nested cards, gradients, uppercase tracked labels, 01/02/03 numbering, accent bars.
- Works at 400px wide with no sideways page scroll (wide tables and code in an overflow-x:auto wrapper). min-width:0 on grid children.
- No external images, no fetch. Scripts inline, last in body. Everything visible at load. Links are plain <a href>.
- End with a short "What we still don't know" where it applies, and sources as links.

## Update from the user, 26 Dec 2026 (overrides anything above that conflicts)
- The app shows several channels at once: in this OT, the results of all 4 monitors together on one screen.
- The number of channels is configurable per department. Endoscopy has 4 monitors; another department may have a different number. So channels are data (name, source, order), never a hard-coded 4.
- The doctor's wishes exist in a written document held by a colleague. We have not seen it.
- Nothing is published to Claude artifacts. Pages stay as local HTML files and go into the user's own local Artifacts app; the lead does that.

## The written requirements, received 26 Dec 2026 (the authority; overrides the voice recap)
Verbatim from docs/Requirements (original).docx:
- Add patient details so a folder is formed and the files are stored in it
- storing files from Capture-card
- To make the app so that we can add/remove channels for the respective field
- Display the files from multiple the channels and to edit it (movie files)
- Editing should include: 1) trimming (trimmed parts may be stored in thrash in case some parts were missed with patients name tags) unwanted parts of the video, 2) capturing and storing images from the video for reports.

Our reading:
- EndoCare stores files from the capture card itself, into a folder made from the patient's details.
- Trimmed-off parts are not destroyed. They go to a trash, labelled with the patient's name, so they can be restored.
- Stills taken from the video are kept for use in reports.
- The list does not mention automatic idle trimming. That came from the doctor in conversation, and still stands.
