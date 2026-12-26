# Four monitor capture

Checked 26 Dec 2026. "Unconfirmed" means no source or test behind it.

## Answer
EndoCare records from the capture card itself, one file per channel, into the patient's folder. A channel is a row of data (name, source, order), so a room can have 1, 4 or 8. For four channels at 1080p30 the safe hardware is one 4-input PCIe card. Watching the vendor app's folder is only a first step or fallback. Assume two programs cannot open the same card input at once.

## Signal path
    processor or device --> (its own monitor)
          |  second output, or splitter / monitor loop-through
          v
    capture card input --> Windows driver --> EndoCare --> patient folder

Corrections to the recap, gently:
- The monitor is a screen. The picture normally starts at the processor (or other device) and the card takes a second output, a splitter or a monitor loop-through. Which of these this OT uses is unconfirmed.
- The card does not capture "when the pedal is pressed". It streams all the time; the pedal tells software to keep the current frame.
- No API is needed. A UVC device works with Windows' own driver and apps read it through DirectShow or Media Foundation. https://learn.microsoft.com/en-us/windows-hardware/drivers/stream/usb-video-class-driver-overview

Example of processor outputs (not known to be the one in this OT): Olympus CV-190 lists HD-SDI, SD-SDI, DVI, DV, RGB/YPbPr analog HD, composite, Y/C. https://medical.olympusamerica.com/sites/default/files/us/files/pdf/OAIGI0312BRO8800_CV190.pdf

## The vendor app: VisualScopy
"Visual Scopy" is very likely VisualScopy (Software India Technologies, Bareilly). That it is the installed one is unconfirmed until someone photographs the screen.
- Sold with a capture card and foot switch. https://www.indiamart.com/proddetail/visualscopy-blend-endoscopy-software-with-sd-capture-card-and-one-pedal-foot-switch-19822736288.html
- VisualScopy Prime asks for "2 free USB ports (for Footswitch & Capture Card)", Windows 10/11 64-bit or macOS 10.15+. https://visualscopy.com/download (text is in the page's script)
- The HD reseller listing says: JPEG stills; video "AVI/MP4/WMV9"; playback of WMV, AVI, ASF, MPG, MP4; export to pen drive, email, FTP, PDF, CD/DVD; foot pedal and endoscope freeze button capture. https://www.indiamart.com/proddetail/visualscopy-hd-7921035397.html
- Storage folder, DICOM, API: not found in the vendor's download page or that listing. Unconfirmed.
- So an importer must accept AVI and WMV too, not only MP4.

## Can two programs open one card at once?
Do not count on it.
- Windows can share a UVC camera with DirectShow apps only with a per-device opt-in (DShow Bridge). https://learn.microsoft.com/en-us/windows-hardware/drivers/stream/dshow-bridge-implementation-guidance-for-usb-video-class-devices
- Windows 11 has a per-camera "Allow multiple apps to use camera at the same time" switch; Magewell notes it may leave only one resolution. https://www.magewell.com/kb/usb-capture/troubleshooting?page=3
- Media Foundation has a read-only sharing mode, but both programs' APIs matter. Which API VisualScopy uses is unconfirmed.
- Pro Capture driver multi-app access: unconfirmed, test it.
To run beside VisualScopy, split the video and give EndoCare its own card.

## Recommendation
1. Bench: one USB HDMI/SDI dongle, record one non-endoscopy channel, kill the process on purpose, check the file.
2. Build the real thing: channel list, patient folder, record all channels, pedal stills, trim to trash.
3. Endoscopy: feed EndoCare through a splitter so VisualScopy keeps working, until the doctor is happy to switch.
Fallback if wiring is refused: watch VisualScopy's folder, copy (never move or edit) files once size is stable and ffprobe can read them, and ask staff which patient they belong to.

## Hardware by channel count
| Channels | Option |
|---|---|
| 1 | one USB capture device |
| 2 | two USB devices on two USB controllers, or a dual PCIe card |
| 4 | one quad PCIe card |
| 8 | two quad cards, or one 8-port SDI card |

| Example | Inputs | Bus | Notes | Source |
|---|---|---|---|---|
| Magewell USB Capture HDMI Gen 2 | 1 HDMI | USB 3.0 | DirectShow; up to 1080p60 input; driver-free | https://www.magewell.com/tech-specs/usb-capture-hdmi-gen-2 |
| Magewell Pro Capture Dual HDMI | 2 HDMI | PCIe 2 x4 | | https://www.magewell.com/tech-specs/pro-capture-dual-hdmi |
| Magewell Pro Capture Quad HDMI (11100) | 4 HDMI/DVI | PCIe 2 x4 | about 400 MB/s per channel; DirectShow; ~15 W | https://www.magewell.com/tech-specs/pro-capture-quad-hdmi |
| Magewell Pro Capture Quad SDI (11090) | 4 3G-SDI | PCIe 2 x4 | same | https://www.magewell.com/tech-specs/pro-capture-quad-sdi |
| DeckLink Duo 2 | 4 SDI (each in or out) | PCIe 2 x4 | Blackmagic driver | https://www.blackmagicdesign.com/products/decklink/techspecs/W-DLK-30 |
| DeckLink Quad HDMI Recorder | 4 HDMI | PCIe 3 x8 | protected HDMI not captured | https://www.blackmagicdesign.com/uk/store/record-capture-playback/decklink/W-DLK-36 |
| DeckLink Quad 2 | 8 3G-SDI | PCIe x8 | reseller spec | https://www.bhphotovideo.com/c/product/1186263-REG/blackmagic_design_bdlkdvqd2_decklink_quad_2_8_channel.html |

Prefer Magewell-style DirectShow cards: FFmpeg lists decklink as a non-free library, so a DeckLink build of FFmpeg cannot be redistributed. https://github.com/FFmpeg/FFmpeg/blob/master/configure

### Bandwidth
1920 x 1080 x 2 bytes (YUY2) = 4,147,200 bytes a frame. At 30 fps 124.4 MB/s, at 60 fps 248.8 MB/s. Four channels: 498 or 995 MB/s.
Magewell gives about 400 MB/s usable for USB 3.0 (https://www.magewell.com/kb/usb-capture/get-started?page=3), so one controller holds 3 channels at 30 fps or 1 at 60, and four dongles on one controller do not fit. Magewell advises one controller per device. https://magewell.com/kb/detail/002020012/usb-capture

### HDCP and electrical safety
- Capture devices do not record HDCP-protected HDMI. https://magewell.com/kb/detail/000050048/eco-capture . Whether any OT source uses HDCP is unconfirmed.
- A PC wired to medical equipment can become part of a medical electrical system under IEC 60601-1 (clause 16, not read here). HDMI, DVI and SDI are copper and do not isolate by themselves. Ask the hospital biomedical engineer before plugging anything in; typical measures are a medical isolation transformer and an optical video link. Vendor guide: https://scn.eu/en/guides/medical-panel-pc-iec-60601/

## Encoding and preview load (measured)
Laptop with Core Ultra 9 185H, Arc graphics, RTX 4050; FFmpeg 9.0.2; synthetic 1080p30 noisy test pattern, 20 s per channel, one process per channel, output discarded. No capture or screen drawing included. The OT PC will differ.

| Seconds of wall time for 20 s of video | 1 ch | 4 ch | 8 ch |
|---|---|---|---|
| libx264 veryfast, CPU | 3.0 | 10.1 | 15.9 |
| h264_qsv (Intel) | 2.5 | 4.2 | 6.7 |
| h264_nvenc (NVIDIA) | 1.5 | 4.9 | 9.4 |
| preview downscale to 960x540 | 0.9 | 1.4 | 2.6 |

Under 20 means faster than real time. CPU-only at 8 channels leaves only 1.25x headroom; use the hardware encoder. NVIDIA lists 12 concurrent sessions for GeForce. https://developer.nvidia.com/video-encode-and-decode-gpu-support-matrix-new

Live preview: do not decode the recording. Fork the raw frames before the encoder, downscale to tile size (1920x1080 screen: four 960x540 tiles; eight channels 480x270 or so) and drop to 10-15 fps if needed. If preview stalls it must never stall recording.

## Room and channel configuration
```json
{
  "department": "Endoscopy",
  "channels": [
    {
      "id": "ch1", "order": 1, "name": "Endoscope", "enabled": true,
      "device": { "kind": "dshow", "serial": null,
                  "path": "@device_pnp_\\\\?\\usb#vid_...#6&a248e15&0&0000#{...}\\global",
                  "label": "shown to humans only" },
      "mode": { "width": 1920, "height": 1080, "fps": 30, "pixelFormat": "yuyv422" },
      "encode": { "codec": "h264_qsv", "bitrate": "8M" }
    }
  ]
}
```
Add, remove, reorder and rename are edits to this array. Layout of the live grid follows the count.

### Telling identical cards apart
- Never use list order or friendly name. FFmpeg's -video_device_number picks by order among same names. https://ffmpeg.org/ffmpeg-devices.html
- DirectShow DevicePath is unique per device on the system (FFmpeg's "Alternative name"). https://learn.microsoft.com/en-us/windows/win32/directshow/selecting-a-capture-device
- Uniqueness is not persistence. With a real USB serial Windows keeps identity across ports; without one the instance follows the port. https://learn.microsoft.com/en-us/windows-hardware/drivers/usbcon/usb-device-specific-registry-settings
- So: store serial (if any) and path; match serial first, then path; label the sockets; if neither matches, show "channel missing" and an assign screen with live pictures. Never silently guess.
- Magewell units have serials and can be set to show the serial in the device name. https://www.magewell.com/files/documents/User_Manual/USB-Capture-Utility-V3-user-manual_en_US.pdf
- Multi-channel PCIe cards: channel is fixed by connector; how each appears in DirectShow and across driver updates is unconfirmed, test it.
- Browser-based capture (getUserMedia) gives an opaque deviceId, not a serial; keep device matching in native code (knowledge, unconfirmed here).

## Foot pedal
Three possibilities, find out which:
1. USB pedal acting as a keyboard or HID. Use Windows Raw Input, which can tell which device sent a key and, with RIDEV_INPUTSINK, hears it when the app is in the background. https://learn.microsoft.com/en-us/windows/win32/inputdev/about-raw-input . Learn the pedal by asking staff to press it. Raw Input listens; whether the keystroke can be hidden from other apps is unconfirmed.
2. Pedal or scope button wired to the processor (freeze/release). The PC sees nothing unless the video shows the freeze or a remote cable is added.
3. Trigger line on the card or a serial adapter: vendor-specific.
On press: write the full-resolution current frame as JPEG and log the time in case.json. One pedal: stills from a chosen channel, or from all. Ask the doctor.

## Open source to reuse
| Project | Licence | Use |
|---|---|---|
| FFmpeg | LGPL 2.1+, GPL 2+ with --enable-gpl (the Gyan full build on this laptop is GPL) | capture, encode, trim, stills; run as a separate process |
| GStreamer core and good plugins | LGPL 2.1+; check each plugin | in-process pipelines with preview tee |
| OBS Studio / libobs | GPL 2+ | bench testing; linking libobs makes EndoCare GPL |
| libdshowcapture | LGPL 2.1 | DirectShow capture library from the OBS project |

Sources: https://github.com/FFmpeg/FFmpeg/blob/master/LICENSE.md , https://github.com/GStreamer/gstreamer/blob/main/subprojects/gstreamer/COPYING , https://github.com/obsproject/obs-studio/blob/master/libobs/obs.h , https://github.com/obsproject/libdshowcapture/blob/master/COPYING

Shipping any binary means meeting its licence; codec patents are a separate matter (https://www.ffmpeg.org/legal.html). Magewell and Blackmagic SDKs and drivers are proprietary; this is not video editing software, but tell the doctor.

```bash
# list devices, then modes (syntax from FFmpeg docs; list_devices run here)
ffmpeg -list_devices true -f dshow -i dummy
ffmpeg -list_options true -f dshow -i video="DEVICE PATH OR NAME"

# one process per channel: record + preview (dshow input untested on a card;
# the two-output shape was run here with a test source)
ffmpeg -f dshow -rtbufsize 256M -video_size 1920x1080 -framerate 30 -pixel_format yuyv422 -i video="DEVICE PATH" \
  -c:v h264_qsv -b:v 8M -g 30 -f matroska rec-001.mkv \
  -vf scale=480:270,fps=10 -f mjpeg pipe:1

# after a clean stop (send q), remux without re-encoding (run here)
ffmpeg -i rec-001.mkv -c copy -movflags +faststart rec-001.mp4

# a still from a file (run here)
ffmpeg -ss 2 -i rec-001.mp4 -frames:v 1 -q:v 2 still.jpg

# GStreamer equivalent (not installed, untested)
gst-launch-1.0 -e mfvideosrc device-path="..." ! videoconvert ! mfh264enc ! h264parse ! matroskamux ! filesink location=rec.mkv
```
mfvideosrc docs: https://gstreamer.freedesktop.org/documentation/mediafoundation/mfvideosrc.html

## Crash safety (measured)
Recorded 720p30 with libx264, 2 s keyframes, killed with kill -9 after 12 s:

| File | Playable after kill | Recovered |
|---|---|---|
| ordinary MP4 | no, "moov atom not found" | nothing |
| fragmented MP4 | yes | 9.7 s after remux |
| hybrid_fragmented MP4 | yes | 9.7 s after remux |
| MKV | yes | 9.6 s after remux |

Record to MKV, remux to MP4 on stop, and on startup remux any leftover MKV. The missing tail is encoder buffering plus the unfinished piece. This test killed the process; a power cut can lose more, so use a UPS. https://ffmpeg.org/ffmpeg-formats.html

## Synchronising channels
Separate sources are not locked to each other. Start all channels together, stamp every file with the same PC clock (start time in case.json), and use wall-clock timestamps (-use_video_device_timestamps false). Play back by offset. Expected error of a few frames is unconfirmed; measure it by splitting one source with a running clock into all inputs. One process per channel, so one dead input does not stop the rest.

## Patient folder
```
EndoCare/
  Endoscopy/
    2026/
      <patientId>_<Surname-Given>/
        2026-12-26_1405/
          case.json
          channels/
            01-endoscope/
              rec-001.mp4
              rec-002.mp4          (after a stop or signal loss)
            02-<name>/
          stills/
            <patientId>_01-endoscope_140912-250.jpg
          trash/
            <Surname-Given>_<patientId>_01-endoscope_00-41-10_00-41-32.mp4
```
- Trim: write the kept part and each removed part (into trash/, with the patient name) as new files using -c copy, check all open and their durations add up, then delete the pre-trim file. Restore joins the pieces again. Cuts land on keyframes, hence 1 s keyframes (-g 30). Until this is proven in testing, keep the pre-trim original too.
- Trash is inside the case, carries the patient's name, and nothing empties it automatically.
- Clean names for Windows: no <>:"/\|?*, no reserved names (CON, NUL, COM1...), no trailing dot or space; keep paths short.
- Folder is keyed by patient ID; names repeat and get respelt.
- Patient names in paths are sensitive: disk encryption, a locked account, no cloud sync folder.

```json
{
  "caseId": "2026-12-26_1405",
  "patient": { "id": "", "name": "", "age": null, "sex": "" },
  "department": "Endoscopy",
  "startedAt": "2026-12-26T14:05:00+05:30",
  "channels": [ { "id": "ch1", "name": "Endoscope",
    "files": [ { "path": "channels/01-endoscope/rec-001.mp4", "startedAt": "", "durationMs": 0 } ] } ],
  "stills": [ { "path": "", "channel": "ch1", "atMs": 0, "by": "pedal" } ],
  "trash": [ { "path": "", "from": "", "inMs": 0, "outMs": 0, "reason": "manual | idle", "restoredAt": null } ]
}
```
Write it to a temp file, then rename over the old one.

## Storage per hour
GB per hour = Mbit/s x 3600 / 8 / 1000. The bitrate is a chosen setting, not a measurement of the OT's files.

| Bitrate per channel | 1 ch | 4 ch | 8 ch |
|---|---|---|---|
| 4 Mbit/s | 1.8 | 7.2 | 14.4 |
| 8 Mbit/s | 3.6 | 14.4 | 28.8 |
| 16 Mbit/s | 7.2 | 28.8 | 57.6 |

At 8 Mbit/s, 4 channels and 6 recorded hours a day is 86 GB a day. Uncompressed 1080p30 would be about 448 GB per hour per channel. Keeping originals in trash roughly doubles trimmed material. Show free space and refuse to start a case when low.

## Next visit: one page
Photograph
- Each of the 4 monitors while live, with a label of what it shows.
- Back of each monitor, the endoscopy processor and each other device: all ports and which have cables. Model plates.
- Every cable from source to PC; splitters, converters, adapters.
- The capture card or USB box, both sides, with model and serial.
- VisualScopy: main screen, About box with version, settings, save folder, one patient's files in Explorer (names covered).
- The foot pedal, its label, and where its cable ends.
- PC: Settings > System > About, Device Manager (cameras, sound/video controllers, USB controllers), back panel with free slots and ports.
- Power arrangement: isolation transformer, UPS, sockets.

Do (with permission, no patient)
- Press the pedal with Notepad open. Does a character appear?
- Properties of one recorded file: container, codec, resolution, fps, size, length.
- With VisualScopy open, try opening the card in the Windows Camera app.

Ask
- May we take a second video output or add a splitter? Who approves it (biomedical engineer)?
- What are monitors 2-4, do they need recording, always or only sometimes?
- One pedal press: still from which channel?
- Stop and start: per case by hand? How often forgotten, and what does the screen show then?
- How long are cases, how many a day, how long must files be kept?
- Where should folders live, who may delete, is backup needed?
- Is VisualScopy staying?
- Audio needed?
- Can we see the written requirements' author for questions?

## Unconfirmed
Installed product is VisualScopy; its folder, DICOM and API; card, monitor and processor models; connector types; splitter or loop-through; PC and free slots; pedal type; HDCP; PCIe card multi-app access and device naming; sync error; dshow commands on real hardware; load on the OT PC; IEC 60601-1 clause text.
