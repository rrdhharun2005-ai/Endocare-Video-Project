# /// script
# requires-python = ">=3.10"
# ///
"""Synthetic tests for idle_trim. Builds small clips with ffmpeg, prints a table.

    uv run prototype/test_idle_trim.py [--keep DIR] [--speed]

Synthetic clips show the logic works as written. They say nothing about how it
behaves on real theatre footage.
"""

from __future__ import annotations

import argparse
import hashlib
import shutil
import subprocess
import sys
import tempfile
import time
from pathlib import Path

from idle_trim import analyse, frame_hashes, restore, split, tool

SIZE, RATE = "640x360", 25
MASK = "drawbox=x=0:y=0:w=110:h=ih:color=black:t=fill,drawbox=x=530:y=0:w=110:h=ih:color=black:t=fill"


def ffmpeg(*args: str) -> None:
    subprocess.run([tool("ffmpeg"), "-v", "error", "-nostdin", "-y", *args], check=True)


def encode(target: Path, *args: str) -> Path:
    ffmpeg(*args, "-c:v", "libx264", "-preset", "veryfast", "-crf", "23",
           "-pix_fmt", "yuv420p", "-r", str(RATE), "-g", "50", str(target))
    return target


class Clips:
    def __init__(self, folder: Path):
        self.folder = folder
        self.tissue = self.texture("tissue", "90+60*sin(X/23+sin(Y/31))*cos(Y/19)+30*sin((X+Y)/11)")
        self.room = self.texture("room", "140+70*sin(X/57)*sin(Y/43)+40*gt(sin(X/29),0.6)")

    def texture(self, name: str, luma: str) -> Path:
        path = self.folder / f"{name}.png"
        ffmpeg("-f", "lavfi", "-i", "color=s=800x500",
               "-vf", f"format=gray,geq=lum='{luma}'", "-frames:v", "1", str(path))
        return path

    def part(self, name: str, seconds: float, image: Path, x: str, y: str,
             extra: str = "") -> Path:
        chain = f"crop=640:360:x='{x}':y='{y}',{MASK}{extra}"
        return encode(self.folder / f"{name}.mp4", "-loop", "1", "-framerate", str(RATE),
                      "-i", str(image), "-t", str(seconds), "-vf", chain)

    def live(self, seconds: float = 30) -> Path:
        return self.part(f"live{seconds}", seconds, self.tissue,
                         "80+60*sin(t*1.7)", "70+45*cos(t*1.1)")

    def still(self, name: str, seconds: float, extra: str = "") -> Path:
        return self.part(name, seconds, self.tissue, "80", "70", extra)

    def colour(self, name: str, seconds: float, colour: str, extra: str = "") -> Path:
        return encode(self.folder / f"{name}.mp4", "-f", "lavfi",
                      "-i", f"color=c={colour}:s={SIZE}:r={RATE}:d={seconds}",
                      "-vf", f"format=yuv420p{extra}")

    def join(self, name: str, *parts: Path) -> Path:
        listing = self.folder / f"{name}.txt"
        listing.write_text("".join(f"file '{p.as_posix()}'\n" for p in parts))
        target = self.folder / f"case_{name}.mp4"
        ffmpeg("-f", "concat", "-safe", "0", "-i", str(listing), "-c", "copy", str(target))
        return target


def cases(c: Clips):
    """(key, what it is, clip, seconds of real footage, should it cut)."""
    live = c.live()
    blue_text = ",drawbox=x=250:y=165:w=140:h=30:color=white:t=fill"
    yield "black", "black tail", c.join("black", live, c.colour("k", 40, "black")), 30, True
    yield "blue", "blue no-signal tail", c.join("blue", live, c.colour("b", 40, "0x0000c0", blue_text)), 30, True
    frozen = encode(c.folder / "case_frozen.mp4", "-i", str(live),
                    "-vf", "tpad=stop_mode=clone:stop_duration=40")
    yield "frozen", "frozen last frame", frozen, 30, True
    yield "noisy", "scope still, sensor noise", c.join(
        "noisy", live, c.still("n", 40, ",noise=alls=12:allf=t")), 30, True
    yield "grainy", "scope still, heavy noise", c.join(
        "grainy", live, c.still("g", 40, ",noise=alls=60:allf=t")), 30, True
    clock = ",drawbox=x=12:y=12:w=16:h=20:color=white:t=fill:enable='lt(mod(t,1),0.5)'"
    yield "clock", "frozen, blinking overlay", c.join("clock", live, c.still("c", 40, clock)), 30, True
    yield "snow", "analog-style snow", c.join(
        "snow", live, c.colour("s", 40, "gray", ",noise=c0s=100:c0f=t+u")), 30, True
    yield "room", "out of body, still moving", c.join(
        "room", live, c.part("r", 40, c.room, "80+70*sin(t*0.9)", "70+50*sin(t*0.6)")), 30, False
    yield "none", "no idle at all", c.live(60), 60, False
    yield "pause", "still pause mid-procedure", c.join(
        "pause", c.live(20), c.still("p", 30), c.live(25)), 75, False
    yield "both", "mid pause, then frozen tail", c.join(
        "both", c.live(24), c.still("p1", 26), c.live(22), c.colour("k2", 48, "black")), 72, True
    yield "brief", "15s idle tail (under 20s)", c.join("brief", live, c.colour("k3", 15, "black")), 30, False
    yield "short", "8s clip with black end", c.join("short", c.live(4), c.colour("k4", 4, "black")), 4, False
    yield "allblack", "whole file black", c.colour("case_allblack", 60, "black"), 0, False
    yield "drift", "very slow withdrawal at end", c.join(
        "drift", live, c.part("d", 40, c.tissue, "80+3*t", "70")), 70, False
    base = c.still("i0", 40)
    for size in (8, 12, 24):
        moving = encode(
            c.folder / f"i{size}.mp4", "-i", str(base), "-f", "lavfi",
            "-i", f"color=white:s={size}x{size}:r={RATE}", "-filter_complex",
            "[0][1]overlay=x='300+60*sin(2*t)':y=170:shortest=1")
        yield (f"tool{size}", f"still view, {size}px tool moving (of 640)",
               c.join(f"tool{size}", live, moving), 70, False)
    dim = c.part("m", 40, c.tissue, "80+60*sin(t*1.7)", "70", ",lutyuv=y=val*0.08+16")
    yield "dim", "very dim but moving view", c.join("dim", live, dim), 70, False
    cut_short = c.folder / "case_truncated.mp4"
    whole = c.join("whole", live, c.colour("k5", 40, "black"))
    ffmpeg("-i", str(whole), "-c", "copy", "-movflags", "+faststart", str(c.folder / "fast.mp4"))
    data = (c.folder / "fast.mp4").read_bytes()
    cut_short.write_bytes(data[: int(len(data) * 0.7)])
    yield "truncated", "damaged (truncated) file", cut_short, 30, False


def openings(c: Clips):
    """Encodings that make splitting harder."""
    live, black = c.live(), c.colour("k6", 40, "black")
    joined = c.join("plain", live, black)
    for key, params in (("open-GOP", "open-gop=1:keyint=50:bframes=3"),
                        ("one keyframe", "keyint=100000:scenecut=0")):
        clip = c.folder / f"case_{key.replace(' ', '_')}.mp4"
        ffmpeg("-i", str(joined), "-c:v", "libx264", "-preset", "veryfast",
               "-x264-params", params, str(clip))
        yield key, clip
    tone = c.folder / "case_audio.mp4"
    ffmpeg("-i", str(joined), "-f", "lavfi", "-i", "sine=frequency=440:sample_rate=48000",
           "-c:v", "copy", "-c:a", "aac", "-shortest", str(tone))
    yield "with audio", tone


def round_trip(folder: Path, key: str, clip: Path, cut: float) -> str:
    """Split, check nothing is lost or doubled, restore, check again."""
    out = folder / "out" / key.replace(" ", "_")
    shutil.rmtree(out, ignore_errors=True)
    out.mkdir(parents=True)
    kept, trash = out / "kept.mp4", out / "trash"
    try:
        record = split(clip, kept, trash, "Test Patient 001", cut, "test")
    except RuntimeError as error:
        assert not kept.exists() and not list(trash.glob("*.mp4")), "left files behind"
        return f"refused: {error}"
    original = frame_hashes(clip)
    assert frame_hashes(kept) + frame_hashes(Path(record["removed"])) == original
    assert record["removed_from"] >= cut, "kept less than was asked"
    try:
        split(clip, kept, trash, "Test Patient 001", cut, "test")
        raise AssertionError("overwrote an existing file")
    except FileExistsError:
        pass
    restored = out / "restored.mp4"
    restore(Path(record["record"]), restored)
    assert frame_hashes(restored) == original
    return (f"kept {record['frames_kept']} + trashed {record['frames_removed']} = "
            f"{len(original)} frames, 0 lost, 0 doubled, restored; "
            f"split {record['removed_from'] - cut:.2f}s after the suggestion")


def digest(path: Path) -> str:
    return hashlib.sha256(path.read_bytes()).hexdigest()


def run(folder: Path) -> int:
    unsafe = wrong = 0
    splits = []
    clips = Clips(folder)
    print("| case | real footage (s) | length (s) | cut at (s) | real footage lost (s) | verdict |")
    print("|---|---|---|---|---|---|")
    for key, label, clip, real, should_cut in cases(clips):
        before = digest(clip)
        result = analyse(clip)
        cut = result["cut"]
        lost = max(0.0, real - cut) if cut is not None else 0.0
        if cut is not None:
            splits.append((label, round_trip(folder, key, clip, cut)))
        assert digest(clip) == before, "original changed"

        if lost:
            verdict, unsafe = "FAIL: cut real footage", unsafe + 1
        elif (cut is not None) == should_cut:
            verdict = "pass"
        else:
            verdict, wrong = "missed (idle left in)" if should_cut else "FAIL", wrong + 1
        if key in ("pause", "both") and not result["gaps"]:
            verdict, wrong = "FAIL: mid gap not reported", wrong + 1
        length = f"{result.get('duration', 0):.0f}"
        shown = "kept whole" if cut is None else f"{cut:.1f}"
        print(f"| {label} | {real} | {length} | {shown} | {lost:.1f} | {verdict} |")

    for key, clip in openings(clips):
        before = digest(clip)
        splits.append((key, round_trip(folder, key, clip, 35.0)))
        assert digest(clip) == before, "original changed"
    print("\n| split check | result |\n|---|---|")
    for label, outcome in splits:
        print(f"| {label} | {outcome} |")
    print(f"\n{unsafe} case(s) lost real footage, {wrong} other miss(es)")
    return unsafe


def speed(folder: Path) -> None:
    clip = encode(folder / "speed.mp4", "-f", "lavfi",
                  "-i", f"testsrc2=s=1920x1080:r={RATE}:d=120")
    start = time.perf_counter()
    analyse(clip)
    taken = time.perf_counter() - start
    print(f"speed: 120s of 1080p{RATE} H.264 analysed in {taken:.1f}s ({120 / taken:.0f}x real time)")


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--keep", type=Path, help="keep the clips in this folder")
    parser.add_argument("--speed", action="store_true")
    args = parser.parse_args()
    with tempfile.TemporaryDirectory() as temp:
        folder = (args.keep or Path(temp)).resolve()
        folder.mkdir(parents=True, exist_ok=True)
        unsafe = run(folder)
        if args.speed:
            speed(folder)
    sys.exit(1 if unsafe else 0)


if __name__ == "__main__":
    main()
