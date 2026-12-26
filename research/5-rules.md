# Licences and patient data

As of 26 December 2026. This is a developer's reading, not legal advice.
Assumption: the hospital is in India. Nothing in the visit recap or the written requirements says so.

## Conclusions

1. Internal use of any of these licences asks for almost nothing. Handing a copy to the hospital (if you are not its employee or working for it as its own contractor) is distribution, and copyleft terms then apply towards the hospital. They give it a right to source, not a duty to publish to the world.
2. Ship an LGPL FFmpeg build and run it as a separate ffmpeg.exe. Trimming needs no encoder (stream copy). Recording from the capture card does need one unless the card delivers compressed video: use the Windows or graphics hardware encoder.
3. The main DPDP duties start 13 May 2027. SPDI Rules 2011 and CERT-In Directions 2022 apply now to those they cover.
4. Recording, filing, trimming and stills, with no diagnostic claim, look to be outside medical device rules. Recording from the card does not clearly change that, provided EndoCare is not the screen anyone operates or monitors the patient from. Uncertain.
5. Delete nothing. A trim is an entry in a list; the trash is the view of those entries.
6. Folders and files are named by a hospital number or app ID. The patient's name is shown inside the app.

## Folders, trash, stills, capture

### Patient name or number in folder and file names
- Use a random record ID, or hospital number plus date: `records/7F3K9Q/2026-12-26_ch1_01.mp4`. Keep name, hospital number and details in the app's encrypted database.
- Why: paths show up in logs, recent-file lists, thumbnails, backup listings and email attachments; two patients share names; names get corrected; some characters are illegal on Windows.
- Law and standards: rule 6(1)(a) lists "masking or the use of virtual tokens mapped to that personal data" among security measures. EHR Standards 2016 counts both name and medical record number as identifying information, so a number-named folder is still personal data and still needs protection.
- The requirement asks for name tags on trash. Show the name (and hospital number) on each trash item on screen. Do not put it in the filename.
- Collect only what filing and reports need. Do not collect Aadhaar unless the hospital decides to; the 2016 EHR text that prefers it predates current limits (not researched).

### Trash: how long, and who may empty it
- No rule about trimmed footage was found. Treat it as part of the recording, with the same retention period.
- With an edit list, "trash" holds no separate copy: it lists the removed ranges of the untouched original, and restore removes the entry. If the hospital wants physical clips, they are extra copies under the same rules.
- May be kept: as long as the record is lawfully kept. Under DPDP s.8(7), from May 2027, data is erased once the purpose ends unless a law requires retention, so "keep for ever" needs a stated reason (the EHR Standards give one, lifetime preservation, but are a standard and not a statute).
- Must be kept: at least one year from May 2027 (rule 8(3), and rule 6(1)(e)); longer where record rules apply (DGHS 10 years inpatient, 5 outpatient); until closed for legal cases.
- Who may empty it: nobody from the ordinary screen. No "Empty trash" button and no automatic expiry. Purge only under a written retention schedule, by a role the hospital names (for example medical records officer), with a second approver, a log entry and a legal-hold block. The names of that role and approver are the hospital's decision, not a legal requirement found.

### Stills used in reports
- A still is personal data and, once in a report, part of the medical record. Keep it as long as the report.
- Store with it: source file hash, time in the video, who took it, patient record ID.
- DPDP s.8(3): data used for a decision about the patient or disclosed to another fiduciary must be complete, accurate and consistent. In practice: confirm the patient before recording and show name and number on the report.
- The patient's own report keeps identifiers. Teaching, publication or vendor use needs the de-identified export and consent or another basis.
- Do not enhance, measure or label findings automatically. That is the line towards a medical device.

### Recording from the capture card and the device question
- CDSCO's exclusion for "transfer, storage, archive data, convert, format, communication, simple search, compression" covers what a recorder does.
- A one-way video tap does not "operate, modify the state of, or control" the endoscope or report on its hardware (guidance s.4.11(ii)). Keep it one-way.
- The guidance names "real-time patient monitoring" as a function that may make an information or image system a device. A live view that surgeons work from would be that risk, and latency would matter for safety. Procedure monitors stay on the endoscope processor; capture uses a pass-through or splitter; EndoCare's screen is for recording and review.
- Capture makes EndoCare the first copy of the record. Show a clear recording indicator, warn on no signal and low disk, write in segments so a crash loses little, set a keyframe about every second so lossless trims land close.
- Hardware connected to equipment in the theatre raises electrical safety. Not researched; ask the biomedical engineer before plugging anything in.

## Part one: licences

| Licence | Inside one hospital | Given to another hospital | Sold closed-source | Over a network |
|---|---|---|---|---|
| MIT | nothing extra | keep copyright and licence notice | allowed, keep notice | no extra duty |
| Apache-2.0 | nothing extra | licence copy, NOTICE, mark changed files | allowed, same conditions | no extra duty |
| MPL-2.0 | nothing extra | source of MPL files (with your edits) to recipients | allowed; your own separate files stay closed | no extra duty |
| LGPL 2.1 | nothing extra | library source, licence, notice; user can relink or swap the library | allowed on those terms | no extra duty |
| GPLv2 | nothing extra | complete corresponding source, or a written offer valid 3 years | a combined work cannot be closed; charging is fine | no extra duty |
| GPLv3 | nothing extra | complete corresponding source; installation information for locked consumer "User Products" | as GPLv2 | network use alone is not conveying |
| AGPLv3 | nothing extra if unmodified or nobody interacts remotely | as GPLv3 | as GPLv3 | if modified and users interact over a network, offer them the source |

Licence text:
- MIT: "The above copyright notice and this permission notice shall be included in all copies or substantial portions of the Software." https://raw.githubusercontent.com/opencut-app/opencut/main/LICENSE
- Apache-2.0 s.4(a)-(d). https://www.apache.org/licenses/LICENSE-2.0.txt
- MPL-2.0 s.3.2(a): executable distribution means the covered software "must also be made available in Source Code Form"; s.3.3 allows a Larger Work under your terms; s.1.10 makes modifications file-level. https://www.mozilla.org/en-US/MPL/2.0/
- LGPL 2.1 s.6: your terms must "permit modification of the work for the customer's own use and reverse engineering for debugging such modifications". https://www.gnu.org/licenses/old-licenses/lgpl-2.1.html
- GPLv2 s.3(a),(b); "The act of running the Program is not restricted". https://www.gnu.org/licenses/old-licenses/gpl-2.0.html
- GPLv3 s.0: "Mere interaction with a user through a computer network, with no transfer of a copy, is not conveying." s.6. https://www.gnu.org/licenses/gpl-3.0.html
- AGPLv3 s.13: "if you modify the Program, your modified version must prominently offer all users interacting with it remotely through a computer network ... an opportunity to receive the Corresponding Source". https://www.gnu.org/licenses/agpl-3.0.html
- GPL FAQ on internal use: "No, in that case the organization is just making the copies for itself." https://www.gnu.org/licenses/gpl-faq.html#InternalDistribution and #GPLRequireSourcePostedPublic

GPLv2-only code (LosslessCut) cannot be combined with Apache-2.0 or GPLv3 code: https://www.gnu.org/licenses/license-list.html#apache2 (page not fetched).

### Projects, LICENSE files read directly

| Project | Licence | Note | Source |
|---|---|---|---|
| LosslessCut | GPL-2.0 ("GPL-2.0-only" in package.json) | fetches "gpl-shared" FFmpeg builds | https://github.com/mifi/lossless-cut/blob/master/LICENSE |
| OpenCut | MIT | being rewritten; old code at opencut-classic (archived, MIT) | https://github.com/opencut-app/opencut/blob/main/LICENSE |
| Mediabunny | MPL-2.0 | TypeScript media library | https://github.com/Vanilagy/mediabunny/blob/main/LICENSE |
| Shotcut | GPLv3 | README: "GPLv3" | https://github.com/mltframework/shotcut/blob/master/COPYING |
| Kdenlive | GPLv3 | src/main.cpp: "GPL-3.0-only OR LicenseRef-KDE-Accepted-GPL" | https://github.com/KDE/kdenlive/blob/master/COPYING |

### FFmpeg

- LGPL 2.1+ by default. `--enable-gpl` makes the build GPL (libx264 and others); `--enable-nonfree` makes it unredistributable. https://github.com/FFmpeg/FFmpeg/blob/master/LICENSE.md
- The local winget build (gyan 9.0.2 full) is GPL v3 or later with libx264. Not the one to bundle.
- BtbN publishes `lgpl` variants (https://github.com/BtbN/FFmpeg-Builds). Its scripts disable x264 for lgpl and leave OpenH264, NVENC headers and libvpl on. Check the shipped file with `ffmpeg -L` and `-encoders`.
- Compliance checklist (no gpl/nonfree, dynamic DLLs, exact source and configure line, credit in About and EULA, no reverse-engineering ban): https://ffmpeg.org/legal.html
- Separate process against linking: simple fork and exec without intimate communication gives separate programs; a judgement, not a bright line (https://www.gnu.org/licenses/gpl-faq.html#GPLPlugins). The FFmpeg binary you ship still carries its own terms and source duty.

### H.264 encoders and patents

| Encoder | Copyright licence | Patent cover |
|---|---|---|
| none (`-c copy`) | n/a | no encoding; cuts on keyframes |
| h264_mf (Media Foundation) | part of Windows | unconfirmed |
| h264_nvenc, h264_qsv | hardware; FFmpeg side not GPL | unconfirmed |
| OpenH264 | BSD-2-Clause | Cisco covers only its own binary, downloaded separately by the end user, who can disable it, with credit text; a source build (as inside FFmpeg builds) is not covered. https://www.openh264.org/BINARY_LICENSE.txt , https://www.openh264.org/faq.html |
| libx264 | GPL | none included |

Via LA AVC pool (https://www.via-la.com/licensing-programs/avc-h-264/): first 100,000 units a year per legal entity at $0, then $0.20, then $0.10 above 5 million. End users are covered for "personal and consumer (including internal business) purposes without remuneration but not for other uses" (https://via-la.com/wp-content/uploads/2025/09/avcweb.pdf). Reported 2026 changes concern streaming fees (https://www.streamingmedia.com/Articles/ReadArticle.aspx?ArticleID=173935). Secondary source: last US pool patent expires 29 November 2027 (https://www.forasoft.com/learn/video-encoding/articles/h264-avc-explained). Indian patent expiry not checked.

## Part two: patient video

### DPDP status on 26 December 2026
Rules G.S.R. 846(E), rule 1: rules 1, 2, 17-21 on publication (13 Nov 2025); rule 4 one year later; rules 3, 5-16, 22, 23 eighteen months later. https://www.meity.gov.in/static/uploads/2025/11/53450e6e5dc0bfa85ebd78686cadad39.pdf
Act: https://www.meity.gov.in/static/uploads/2024/06/2bf1f0e9f04e6fb4f8fef35e82c42aa5.pdf

- In force: Board and procedural provisions; Consent Manager provisions (Nov 2026).
- Not in force: ss.3-17 duties. Date 13 May 2027, computed. Section-by-section staging from secondary copies of G.S.R. 843(E) (https://dpdprules.org/act/3); gazette not opened.
- Secondary sources report: a January 2026 consultation on shortening to 12 months, not notified; corrigendum G.S.R. 892(E) (Dec 2025); Removal of Difficulties Order S.O. 5458(E) (Oct 2026, two wording fixes). e-Gazette not checked for later changes.

From 13 May 2027:
- Personal data: "any data about an individual who is identifiable by or in relation to such data" (s.2(t)).
- Basis: consent or a listed legitimate use (ss.4, 7).
- s.8(5), rule 6: encryption/masking/tokens, access control, access logs and review, backups, one-year retention of logs and data, processor contracts.
- rule 7: breach notice to patients and Board without delay; detailed report within 72 hours.
- ss.8(7), 12: erasure unless a law requires retention.
- rule 8(3): keep personal data, traffic data and logs at least one year from processing.
- Children: clinical establishments have a health-services exemption (Fourth Schedule).
- Penalty ceilings: Rs 250 crore (security safeguards), Rs 200 crore (breach notice).

Applying now, to bodies they cover:
- SPDI Rules 2011: medical records are sensitive personal data; written consent to purpose (rule 5), reasonable security (rule 8). https://www.wipo.int/wipolex/en/legislation/details/15063 (secondary reading; whether this hospital is a "body corporate" is open).
- CERT-In Directions, 28 April 2022: body corporates and government organisations report listed incidents within 6 hours and keep ICT logs 180 days within India. https://www.cert-in.org.in/PDF/CERT-In_Directions_70B_28.04.2022.pdf

### Medical devices
- CDSCO Guidance on Medical Device Software, CDSCO/MD/GD/MDSW/01/2026 (21 July 2026 per search listings): https://cdsco.gov.in/opencms/export/sites/CDSCO_WEB/Pdf-documents/Guidance-document-on-Medical-Device-Software-under-MDR-2017.pdf . It states it is for awareness, not legal use.
- Definition: software intended for diagnosis, prevention, monitoring, treatment, investigation of anatomy or physiology and similar (ss.4.9, 4.11).
- s.5.2, not covered: storage, archive, convert, communication, search, compression software; cosmetic or compatibility changes of representation; digital pathology image management (display, annotate, store, share). "Image analysis/modification as an aid in diagnosis" may make such a system a device.
- Trimming is not named. Auto trim of idle time is housekeeping and probably changes nothing if it claims nothing clinical and a person confirms. Picking clinically important moments, detecting findings, measuring, diagnostic enhancement, controlling hardware or serving as the procedure display probably would change it.
- If it were a device: classes A to D, licensing under MDR-2017, IEC 62304, ISO 14971.
- No in-house use exemption found in the guidance.

### Retention
- DGHS letter 10-3/68-MH, 31 August 1968: inpatient 10 years, medico-legal registers 10, outpatient 5 (quoted by IMA: https://www.ima-india.org/ima/archive-page-details.php?pid=483).
- MCI Regulations 2002, 1.3.1: indoor patient records 3 years (same page). Reported still operative as NMC's 2023 regulations are in abeyance.
- EHR Standards 2016 (not a statute): records "must compulsorily be preserved and not destroyed during the life-time of the person, ever." https://www.nrces.in/download/files/pdf/EMR-EHR_Standards_for_India_as_notified_by_MOHFW_2016_0.pdf
- State Clinical Establishments rules differ. Legal cases: keep until closed.
- Whether raw endoscopy video is part of the record is not settled by anything found. Assume yes until the hospital says otherwise in writing.

## Engineering rules
1. Never write to a finished recording: hash it (SHA-256), make it read-only, open it read-only.
2. Folder and file names carry a record ID, never a name.
3. An edit is an entry: source hash, in and out points, who, when. Exports are new files that name their source.
4. Trash shows removed ranges tagged with the patient on screen; restore is one click; no empty button, no expiry.
5. Auto trim only proposes; a named person accepts, adjusts or rejects; default keeps everything.
6. Purge only under the hospital's written schedule: named role, second approver, logged, legal hold blocks it.
7. Append-only audit log (login, open, record, edit, restore, export, purge), kept at least a year; synced clock.
8. Named logins, auto-lock.
9. Encrypt disk and backups (BitLocker or device encryption where the edition has it); test a restore.
10. No cloud upload, telemetry or online AI; runs without a network.
11. Frames may carry burned-in name, ID and date. De-identified export: mask the area (re-encodes), clean filename, no audio, human check.
12. Capture is one-way and not the clinical display; recording indicator, signal and disk warnings, segmented writing, short keyframe interval.
13. Test with synthetic video (`-f lavfi -i testsrc`) and invented names. No patient file on a developer machine.
14. Bundle LGPL FFmpeg as a separate exe with licence texts, matching source and an About screen.

## For a lawyer or the hospital
1. Are you employee, contractor or vendor? Will the app go to other hospitals or be sold?
2. Retention period for video and stills; is raw and trimmed footage part of the record; who may purge and who approves?
3. Government, trust or private hospital, and which state?
4. What consent covers recording today, and teaching use?
5. Which hospital number to use.
6. Intended-purpose statement (no diagnosis, not the procedure display); a regulatory opinion if sold.
7. H.264 patent position if sold or if video is charged for.
8. What monitors burn into the picture, whether sound is recorded, and biomedical sign-off for the capture hardware.

## Unconfirmed
Act commencement staging; late amendments; corrigendum contents; CDSCO guidance date; patent cover for Media Foundation, NVENC, QSV; Indian H.264 patent expiry; NMC abeyance; electrical safety requirements (not researched).
