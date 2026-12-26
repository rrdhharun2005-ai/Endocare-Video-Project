# /// script
# requires-python = ">=3.10"
# ///
"""Find the idle tail of a recording and, on request, split it off without re-encoding.

A sample is idle when the picture is not changing. That catches black and blue
"no signal" screens, frozen frames and a scope lying still. It does not catch a
scope that is out of the body and still moving. Only an idle run that reaches the
end of the file is ever cut; everything else is just reported.

--write makes two new files, the kept part and the removed part (in a trash
folder, with a JSON record), split at a keyframe so that together they hold every
video frame of the original exactly once. --restore joins them again.
"""

from __future__ import annotations

import argparse
import hashlib
import json
import os
import re
import shutil
import subprocess
import sys
import tempfile
from datetime import datetime
from pathlib import Path

WIDTH, HEIGHT = 64, 36
PIXELS = WIDTH * HEIGHT
FPS = 2
LEVELS = 6  # a cell changed if its grey level moved more than this (of 255)
MAX_CHANGED = 0.001  # still: at most 2 of the 2304 cells changed
MIN_KEPT = 10.0  # never leave a copy shorter than this


def tool(name: str) -> str:
    folder = os.environ.get("FFMPEG_DIR")
    found = shutil.which(name, path=folder) if folder else shutil.which(name)
    if not found:
        sys.exit(f"{name} not found; put it on PATH or set FFMPEG_DIR")
    return found


def duration_of(path: Path) -> float:
    """Length of the video stream, falling back to the container's."""
    out = subprocess.run(
        [tool("ffprobe"), "-v", "error", "-select_streams", "v:0",
         "-show_entries", "stream=duration:format=duration", "-of", "json", str(path)],
        capture_output=True, text=True, check=True,
    ).stdout
    info = json.loads(out)
    stream = (info.get("streams") or [{}])[0].get("duration")
    return float(stream or info["format"]["duration"])


def frames(path: Path):
    """Yield small grey frames, FPS per second. Raise if the decoder complains."""
    cmd = [
        tool("ffmpeg"), "-v", "error", "-nostdin", "-i", str(path), "-map", "0:v:0",
        "-vf", f"fps={FPS},scale={WIDTH}:{HEIGHT}:flags=area,format=gray",
        "-f", "rawvideo", "-",
    ]
    with tempfile.TemporaryFile() as errors:
        with subprocess.Popen(cmd, stdout=subprocess.PIPE, stderr=errors) as proc:
            while len(frame := proc.stdout.read(PIXELS)) == PIXELS:
                yield frame
        errors.seek(0)
        message = errors.read().decode(errors="replace").strip()
    if proc.returncode or message:
        raise RuntimeError(message or f"ffmpeg exited with {proc.returncode}")


def changed(a: bytes, b: bytes) -> float:
    return sum(abs(x - y) > LEVELS for x, y in zip(a, b)) / PIXELS


def is_blank(frame: bytes) -> bool:
    """Nearly one level everywhere: black, blue, or a plain "no signal" card."""
    middle = sorted(frame)[PIXELS // 2]
    return sum(abs(p - middle) <= 8 for p in frame) / PIXELS >= 0.95


def measure(path: Path) -> list[dict]:
    """One record per sample. A still run is measured against its first frame
    as well as the previous one, so a slow drift cannot pass as stillness."""
    samples, previous, anchor = [], None, None
    for index, frame in enumerate(frames(path)):
        step = changed(frame, previous) if previous else 1.0
        drift = changed(frame, anchor) if anchor else 1.0
        still = step <= MAX_CHANGED and drift <= MAX_CHANGED
        if not still:
            anchor = frame
        samples.append(
            {"t": index / FPS, "changed": step, "still": still, "blank": is_blank(frame)}
        )
        previous = frame
    return samples


def idle_runs(samples: list[dict], min_idle: float) -> list[dict]:
    runs, start = [], None
    for index, sample in enumerate([*samples, {"still": False}]):
        if sample["still"]:
            # The first still sample matches the one before it, so idle began there.
            start = max(index - 1, 0) if start is None else start
        elif start is not None:
            length = (index - start) / FPS
            if length >= min_idle:
                blank = sum(s["blank"] for s in samples[start:index]) / (index - start)
                runs.append({
                    "start": start / FPS,
                    "end": index / FPS,
                    "to_end": index == len(samples),
                    "reason": "blank screen" if blank > 0.9 else "picture not changing",
                })
            start = None
    return runs


def analyse(path: Path, min_idle: float = 20.0, margin: float = 5.0) -> dict:
    result = {"file": str(path), "cut": None, "gaps": [], "samples": []}
    try:
        duration = result["duration"] = duration_of(path)
        samples = result["samples"] = measure(path)
    except (RuntimeError, subprocess.CalledProcessError, KeyError, ValueError) as error:
        return result | {"why": f"could not read the video cleanly: {error}"}

    if abs(len(samples) / FPS - duration) > 2:
        return result | {"why": "decoded length does not match the file's length"}

    runs = idle_runs(samples, min_idle)
    result["gaps"] = [r for r in runs if not r["to_end"]]
    tail = next((r for r in runs if r["to_end"]), None)
    if not tail:
        return result | {"why": f"no idle stretch of {min_idle:g}s or more at the end"}

    cut = tail["start"] + margin
    if tail["start"] < MIN_KEPT:
        return result | {"why": "almost the whole file is idle; a person should look"}
    if cut >= duration - 1:
        return result | {"why": "nothing left to remove after the safety margin"}
    return result | {
        "cut": cut,
        "tail": tail,
        "why": f"{tail['reason']} from {tail['start']:.1f}s to the end; "
               f"{margin:g}s margin kept",
    }


def run_ffmpeg(*args: str) -> str:
    return subprocess.run(
        [tool("ffmpeg"), "-v", "error", "-nostdin", *args],
        capture_output=True, text=True, check=True,
    ).stdout


def frame_hashes(path: Path) -> list[str]:
    """One hash per decoded video frame, in display order."""
    out = run_ffmpeg("-i", str(path), "-map", "0:v:0", "-fps_mode", "passthrough",
                     "-f", "framemd5", "-")
    return [line.rsplit(",", 1)[1].strip() for line in out.splitlines() if line[0] != "#"]


def keyframe_at_or_after(path: Path, seconds: float) -> tuple[int, float] | None:
    """Packet number and time of the first keyframe from `seconds` on."""
    out = subprocess.run(
        [tool("ffprobe"), "-v", "error", "-select_streams", "v:0",
         "-show_entries", "packet=pts_time,flags", "-of", "csv=p=0", str(path)],
        capture_output=True, text=True, check=True,
    ).stdout
    packets = [line.split(",") for line in out.split()]
    first = min(float(p[0]) for p in packets)
    for number, (pts, flags, *_) in enumerate(packets):
        if "K" in flags and float(pts) - first >= seconds:
            return number, float(pts) - first
    return None


def split(source: Path, kept: Path, trash: Path, patient: str, cut: float, reason: str) -> dict:
    """Write the kept part, the removed part and its record. Never overwrites."""
    label = re.sub(r"[^\w-]+", "_", patient).strip("_")
    if not label:
        raise ValueError("a patient label is needed to file the removed part")
    keyframe = keyframe_at_or_after(source, cut)
    duration = duration_of(source)
    if not keyframe or keyframe[1] > duration - 0.5:
        raise RuntimeError("no keyframe after the cut point; splitting needs re-encoding")
    number, at = keyframe
    removed = trash / f"{label}__{source.stem}__from_{at:.0f}s{source.suffix}"
    record_path = removed.with_suffix(".json")
    for target in (kept, removed, record_path):
        if target.exists():
            raise FileExistsError(f"{target} already exists")
    trash.mkdir(parents=True, exist_ok=True)

    with tempfile.TemporaryDirectory(dir=trash) as folder:
        parts = [Path(folder) / f"part{i}{source.suffix}" for i in (0, 1)]
        run_ffmpeg("-i", str(source), "-map", "0:v:0", "-map", "0:a?", "-c", "copy",
                   "-f", "segment", "-segment_frames", str(number), "-reset_timestamps", "1",
                   str(Path(folder) / f"part%d{source.suffix}"))
        original, head, tail = (frame_hashes(p) for p in (source, *parts))
        if head + tail != original:
            raise RuntimeError("the two parts do not add up to the original; nothing written")
        record = {
            "patient": patient,
            "source": str(source.resolve()),
            "kept": str(kept.resolve()),
            "removed": str(removed.resolve()),
            "removed_from": round(at, 3),
            "removed_to": round(duration, 3),
            "suggested_cut": round(cut, 3),
            "reason": reason,
            "frames_kept": len(head),
            "frames_removed": len(tail),
            "frames_sha256": digest(original),
            "created": datetime.now().astimezone().isoformat(timespec="seconds"),
        }
        # copy across drives if need be, without ever replacing a file
        with parts[0].open("rb") as src, kept.open("xb") as dst:
            shutil.copyfileobj(src, dst)
        parts[1].rename(removed)
    record_path.write_text(json.dumps(record, indent=2), encoding="utf-8")
    return record | {"record": str(record_path)}


def digest(hashes: list[str]) -> str:
    return hashlib.sha256("".join(hashes).encode()).hexdigest()


def restore(record_path: Path, target: Path) -> None:
    """Join the kept and removed parts into a new file and check every frame."""
    record = json.loads(record_path.read_text(encoding="utf-8"))
    if target.exists():
        raise FileExistsError(f"{target} already exists")
    with tempfile.TemporaryDirectory(dir=target.parent) as folder:
        listing = Path(folder) / "parts.txt"
        quoted = (record[k].replace("'", "'\\''") for k in ("kept", "removed"))
        listing.write_text("".join(f"file '{q}'\n" for q in quoted), encoding="utf-8")
        joined = Path(folder) / f"joined{target.suffix}"
        run_ffmpeg("-f", "concat", "-safe", "0", "-i", str(listing), "-map", "0", "-c", "copy",
                   str(joined))
        if digest(frame_hashes(joined)) != record["frames_sha256"]:
            raise RuntimeError("restored frames differ from the original; nothing written")
        joined.rename(target)


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("video", type=Path, help="recording, or a trash record with --restore")
    parser.add_argument("--write", action="store_true", help="split off the idle tail")
    parser.add_argument("--patient", help="label for the removed part (needed with --write)")
    parser.add_argument("--out", type=Path, help="default: <name>.trimmed.mp4, or .restored.mp4")
    parser.add_argument("--trash", type=Path, help="default: a trash folder beside the video")
    parser.add_argument("--restore", action="store_true", help="join a trimmed pair again")
    parser.add_argument("--min-idle", type=float, default=20.0, help="seconds (default 20)")
    parser.add_argument("--margin", type=float, default=5.0, help="seconds kept (default 5)")
    parser.add_argument("--json", action="store_true", help="print everything, with samples")
    args = parser.parse_args()
    if not args.video.is_file():
        parser.error(f"no such file: {args.video}")
    if args.min_idle < 5 or args.margin < 1:
        parser.error("--min-idle must be at least 5 and --margin at least 1")
    if args.write and not args.patient:
        parser.error("--write needs --patient")
    failures = (OSError, ValueError, KeyError, RuntimeError, subprocess.CalledProcessError)

    if args.restore:
        kept = Path(json.loads(args.video.read_text(encoding="utf-8"))["kept"])
        target = args.out or kept.with_name(kept.name.replace(".trimmed", ".restored"))
        try:
            restore(args.video, target)
        except failures as error:
            sys.exit(f"not restored: {error}")
        print(f"restored {target}")
        return

    result = analyse(args.video, args.min_idle, args.margin)
    if args.json:
        print(json.dumps(result))
    else:
        for gap in result["gaps"]:
            print(f"idle gap (not cut): {gap['start']:.1f}s to {gap['end']:.1f}s, {gap['reason']}")
        if result["cut"] is None:
            print(f"leave as is: {result['why']}")
        else:
            print(f"suggest: in 0.0s, out {result['cut']:.1f}s of {result['duration']:.1f}s")
            print(f"reason: {result['why']}")

    if args.write and result["cut"] is not None:
        target = args.out or args.video.with_name(f"{args.video.stem}.trimmed{args.video.suffix}")
        try:
            record = split(args.video, target, args.trash or args.video.parent / "trash",
                           args.patient, result["cut"], result["why"])
        except failures as error:
            sys.exit(f"not written: {error}")
        print(f"wrote {target} (ends at keyframe {record['removed_from']:.2f}s)", file=sys.stderr)
        print(f"trash: {record['removed']} and {record['record']}", file=sys.stderr)


if __name__ == "__main__":
    main()
