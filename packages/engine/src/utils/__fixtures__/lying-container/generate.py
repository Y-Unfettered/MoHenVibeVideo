#!/usr/bin/env python3
"""Regenerate tiny synthetic duration fixtures; never overwrite existing media."""
from pathlib import Path
import struct
import subprocess

ROOT = Path(__file__).resolve().parent


def encode(name, args):
    target = ROOT / name
    if not target.exists():
        subprocess.run(
            ["ffmpeg", "-hide_banner", "-loglevel", "error", "-n", *args, str(target)],
            check=True,
        )


def halve_durations(data, start, end):
    """Halve ISO BMFF movie, track and media summaries without changing samples."""
    while start + 8 <= end:
        size, kind = struct.unpack_from(">I4s", data, start)
        header = 8
        if size == 1:
            size = struct.unpack_from(">Q", data, start + 8)[0]
            header = 16
        elif size == 0:
            size = end - start
        if size < header or start + size > end:
            raise ValueError("Invalid MP4 atom length")
        payload = start + header
        if kind in (b"moov", b"trak", b"mdia"):
            halve_durations(data, payload, start + size)
        elif kind in (b"mvhd", b"tkhd", b"mdhd"):
            version = data[payload]
            if version not in (0, 1):
                raise ValueError("Unknown MP4 full-box version")
            offset = payload + (20 if kind == b"tkhd" else 16) + 8 * version
            fmt = ">Q" if version else ">I"
            duration = struct.unpack_from(fmt, data, offset)[0]
            struct.pack_into(fmt, data, offset, duration // 2)
        start += size


def main():
    encode("honest.mp4", [
        "-f", "lavfi", "-i", "sine=frequency=440:sample_rate=16000:duration=4",
        "-c:a", "flac", "-strict", "-2",
    ])
    lying = ROOT / "lying.mp4"
    if not lying.exists():
        data = bytearray((ROOT / "honest.mp4").read_bytes())
        halve_durations(data, 0, len(data))
        with lying.open("xb") as out:
            out.write(data)
    encode("overclaim.aac", [
        "-f", "lavfi", "-i", "anullsrc=r=16000:cl=mono:d=2",
        "-f", "lavfi", "-i", "anoisesrc=color=white:sample_rate=16000:duration=1:seed=42",
        "-filter_complex", "[0:a][1:a]concat=n=2:v=0:a=1",
        "-c:a", "aac", "-b:a", "64k", "-f", "adts",
    ])


if __name__ == "__main__":
    main()
