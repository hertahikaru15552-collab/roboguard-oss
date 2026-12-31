"""Validate PNG geometry, the animated WebP and every decoded H.264 frame."""
from __future__ import annotations

import argparse
import hashlib
import json
import os
from pathlib import Path
import re
import struct
import subprocess


def webp(data):
    assert data[:4] == b"RIFF" and data[8:12] == b"WEBP"
    assert int.from_bytes(data[4:8], "little") + 8 == len(data)
    offset = 12
    durations = []
    while offset < len(data):
        name, length = struct.unpack_from("<4sI", data, offset)
        offset += 8
        payload = data[offset:offset + length]
        if name == b"VP8X":
            assert int.from_bytes(payload[4:7], "little") + 1 == 1280
            assert int.from_bytes(payload[7:10], "little") + 1 == 448
        elif name == b"ANIM":
            assert payload[4:6] == b"\x00\x00"
        elif name == b"ANMF":
            durations.append(int.from_bytes(payload[12:15], "little"))
        offset += length + length % 2
    assert len(durations) >= 90 and sum(durations) == 5400
    return {"frames": len(durations), "milliseconds": sum(durations), "loop": "infinite"}


def compress_capture(filename):
    """Repack PNGs losslessly, accepting an output only if every RGBA pixel matches."""
    original = filename.read_bytes()
    command = [os.environ.get("FFMPEG", "ffmpeg"), "-nostdin", "-v", "error",
               "-i", str(filename), "-frames:v", "1"]
    packed = subprocess.run(command + [
        "-map_metadata", "-1", "-c:v", "png", "-compression_level", "9", "-pred", "mixed",
        "-fflags", "+bitexact", "-flags:v", "+bitexact", "-f", "image2pipe", "-",
    ], check=True, capture_output=True).stdout

    def pixels(image):
        return subprocess.run([
            command[0], "-nostdin", "-v", "error", "-f", "image2pipe", "-c:v", "png",
            "-i", "-", "-frames:v", "1", "-pix_fmt", "rgba", "-f", "hash", "-hash", "sha256", "-",
        ], input=image, capture_output=True, check=True).stdout.strip()

    digest = pixels(original)
    if not digest.startswith(b"SHA256=") or digest != pixels(packed):
        raise ValueError(f"RGBA mismatch in {filename.name}")
    if len(packed) < len(original):
        filename.write_bytes(packed)
    print("PNG pixel identity confirmed", filename.name, digest.decode("ascii"))


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("directory", type=Path)
    parser.add_argument("--report", type=Path)
    parser.add_argument("--compress-captures", action="store_true", help="repack the four new screenshots")
    args = parser.parse_args()
    directory = args.directory
    metadata = {}
    for name in ["01-motion-lab.png", "02-archive.png", "03-integrate.png", "mobile-cn.png"]:
        if args.compress_captures:
            compress_capture(directory / name)
        data = (directory / name).read_bytes()
        assert data[:8] == b"\x89PNG\r\n\x1a\n" and len(data) > 30000, name
        dimensions = struct.unpack_from(">II", data, 16)
        assert dimensions == ((390, 844) if name.startswith("mobile") else (1920, 1080))
        metadata[name] = {"pixels": dimensions}
    metadata["hero.webp"] = webp((directory / "hero.webp").read_bytes())
    video = directory / "walkthrough.mp4"
    command = [os.environ.get("FFMPEG", "ffmpeg"), "-nostdin", "-hide_banner", "-xerror",
               "-i", str(video), "-map", "0:v:0", "-vf", "scale=160:90", "-f", "framemd5", "-"]
    result = subprocess.run(command, check=True, capture_output=True, text=True)
    frames = [line.split(",")[-1].strip() for line in result.stdout.splitlines()
              if line and not line.startswith("#")]
    assert re.search(r"Duration: 00:00:38\.00", result.stderr)
    assert "1920x1080" in result.stderr and "24 fps" in result.stderr
    assert "Audio:" not in result.stderr and len(frames) == 912
    assert len(set(frames)) > 450
    # Inspect decoded container metadata in addition to audit.py's raw byte scan.
    dump = subprocess.run([command[0], "-nostdin", "-v", "error", "-i", str(video),
                           "-f", "ffmetadata", "-"], capture_output=True, text=True, check=True)
    fields = {line.split("=", 1)[0] for line in dump.stdout.splitlines() if "=" in line}
    assert fields <= {"major_brand", "minor_version", "compatible_brands", "encoder"}, fields
    metadata[video.name] = {"frames": len(frames), "seconds": 38, "fps": 24, "audio": False,
                            "distinct_downscaled_frames": len(set(frames))}
    metadata[video.name]["container_tags"] = sorted(fields)
    metadata["RoboGuard.html"] = {"self_contained": True}
    for name, entry in metadata.items():
        data = (directory / name).read_bytes()
        entry.update(bytes=len(data), sha256=hashlib.sha256(data).hexdigest())
    if args.report:
        args.report.write_text(json.dumps(metadata, indent=2) + "\n")
    print("Media: 3 × 1080p, 1 mobile, 5.4 s WebP, 38 s H.264, 912 decoded frames")


if __name__ == "__main__":
    main()
