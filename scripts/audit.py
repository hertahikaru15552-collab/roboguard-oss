"""Check the public checkout, including generated browser and media artifacts.

Pass site-specific tokens through RG_DENY_TOKENS, separated by |. Findings
identify the file and category without echoing a private match into the log.
"""
from __future__ import annotations

import argparse
import base64
import os
from pathlib import Path
import re
import struct
import sys
from zlib import crc32
from urllib.parse import unquote, urlsplit

ROOT = Path(__file__).resolve().parents[1]
FORBIDDEN = {
    "machine path": re.compile(
        # Drive letters start a path, never a component inside another path.
        # UNC names require a share. Also recognize extended Windows roots.
        rb"(?i)(?:(?:(?<![a-z0-9\\/])|(?<=file:///))[a-z]:[\\/][a-z0-9_ .-]{3,}|"
        rb"[\\]{2}(?:[?.]\\(?:[a-z]:\\|UNC\\)|wsl|localhost|[\w.-]+\\(?=[\w$.-]))|"
        rb"(?<![a-z0-9])/(?:[h]ome|[u]sers|[m]nt|[v]ar/tmp|[t]mp|[r]oot|[o]pt|[u]sr|[e]tc|[e]msdk)/[a-z0-9_.-])"
    ),
    "credential": re.compile(
        rb"(?i)-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----|"
        rb"(?<!\w)(?:gh[pousr]_[A-Za-z0-9]{32,}|github_pat_\w{50,}|(?-i:AKIA[A-Z0-9]{16})(?![A-Za-z0-9])|sk-[A-Za-z0-9_-]{32,})"
    ),
    "personal address": re.compile(rb"(?i)[\w.+-]+@(?:gmail|outlook|qq|163|hotmail)\.[a-z]+"),
}
BANNED_EXTENSIONS = {
    ".so", ".lib", ".dll", ".dylib", ".pyd", ".o", ".obj", ".a", ".pyc", ".pyo", ".exe",
    ".onnx", ".pt", ".pth", ".bin", ".ckpt", ".safetensors", ".tflite", ".urdf", ".mjcf",
    ".npz", ".npy", ".bag", ".db3", ".whl", ".zip", ".tar", ".gz", ".pkl", ".stl", ".fbx",
}
BANNED_DIRECTORIES = {
    "build", "node_modules", "__pycache__", "artifacts", ".venv", ".pytest_cache", "dist",
    ".idea", ".vscode", "CMakeFiles",
}
BINARY_MEDIA = {".png", ".webp", ".mp4"}
TOKENS = [part.strip().lower() for part in os.getenv("RG_DENY_TOKENS", "").split("|") if part.strip()]
IDENTIFIERS = [word.encode(encoding) for word in TOKENS
               for encoding in ("utf-8", "utf-16-le", "utf-16-be")]


# UTF-8 source and filenames may contain a short path or a non-ASCII first
# component. Scan these as text as well as checking the bytes of every file.
TEXT_ROOT = re.compile(r"(?i)(?<![a-z0-9])(?:[a-z]:[\\/](?=[\w.])|\\\\[\w.-]+\\(?=[\w$.-]))")


def compressed_spans(suffix, data):
    """Locate coded pixels/samples only. Headers and metadata stay fully checked."""
    if suffix == ".png" and data.startswith(b"\x89PNG\r\n\x1a\n"):
        offset = 8
        while offset + 12 <= len(data):
            length, kind = struct.unpack_from(">I4s", data, offset)
            start, end = offset + 8, offset + 8 + length
            if end + 4 > len(data) or crc32(data[offset + 4:end]) != struct.unpack_from(">I", data, end)[0]:
                raise ValueError("invalid PNG chunk")
            if kind in (b"eXIf", b"tEXt", b"zTXt", b"iTXt"):
                raise ValueError("unexpected PNG text or EXIF metadata")
            if kind == b"IDAT":
                yield start, end
            offset = end + 4
    elif suffix == ".webp" and data[:4] == b"RIFF" and data[8:12] == b"WEBP":
        def chunks(offset, stop, *, nested=False):
            while offset + 8 <= stop:
                kind, length = struct.unpack_from("<4sI", data, offset)
                start, end = offset + 8, offset + 8 + length
                if end > stop:
                    raise ValueError("invalid WebP chunk")
                if kind in (b"EXIF", b"XMP "):
                    raise ValueError("unexpected WebP metadata")
                if kind == b"ANMF" and not nested:
                    yield from chunks(start + 16, end, nested=True)
                elif kind in (b"VP8 ", b"VP8L", b"ALPH"):
                    yield start, end
                offset = end + length % 2
        yield from chunks(12, len(data))
    elif suffix == ".mp4" and data[4:8] == b"ftyp":
        offset = 0
        while offset + 8 <= len(data):
            size, kind = struct.unpack_from(">I4s", data, offset)
            header = 8
            if size == 1:
                size = struct.unpack_from(">Q", data, offset + 8)[0]
                header = 16
            if size == 0:
                size = len(data) - offset
            if size < header or offset + size > len(data):
                raise ValueError("invalid MP4 box")
            if kind == b"mdat":
                yield offset + header, offset + size
            offset += size


def path_findings(data, spans):
    """Report every path match. Container boundaries add context, never exemptions."""
    for match in FORBIDDEN["machine path"].finditer(data):
        in_stream = any(low <= match.start() and match.end() <= high for low, high in spans)
        yield "path-like bytes in coded media" if in_stream else "machine path"


def links(path, text):
    if path.suffix == ".md":
        for match in re.findall(r"\[[^\]]*\]\(([^)\s]+)\)", text):
            target = urlsplit(match)
            if not target.scheme and target.path:
                destination = (path.parent / unquote(target.path)).resolve()
                if not destination.is_relative_to(ROOT) or not destination.exists():
                    yield "broken local link"
    if path.suffix == ".html":
        for link in re.findall(r'\b(?:href|src)="([^"]+)"', text):
            if link.startswith("data:image/svg+xml;base64,"):
                icon = base64.b64decode(link.split(",", 1)[1], validate=True)
                if icon != (ROOT / "playground" / "assets" / "mark.svg").read_bytes():
                    yield "unexpected embedded icon"
                continue
            if link.startswith("#"):
                continue
            target = (path.parent / link).resolve()
            if urlsplit(link).scheme or not target.is_relative_to(ROOT) or not target.is_file():
                yield "nonlocal or missing web dependency"
    if path.suffix in (".js", ".css") and "playground" in path.parts:
        if re.search(r"\b(?:fetch|XMLHttpRequest|WebSocket|importScripts)\s*\(|@import\b", text):
            yield "web network API"


def scan(path):
    relative = path.relative_to(ROOT)
    if path.is_symlink():
        yield "symlink"
        return
    if path.suffix.lower() in BANNED_EXTENSIONS or path.name in {".env", "CMakeCache.txt"}:
        yield "build, model or private artifact"
    if set(relative.parts) & BANNED_DIRECTORIES:
        yield "non-source directory"
    payload = path.read_bytes()
    # A POSIX interpreter directive is portable launcher metadata.
    if payload.startswith(b"#!/" + b"usr/bin/env bash\n"):
        payload = payload.split(b"\n", 1)[1]
    buffers = [relative.as_posix().encode(), payload]
    if TEXT_ROOT.search(relative.as_posix()):
        yield "machine path"
    if path.suffix not in BINARY_MEDIA:
        source = payload.decode("utf-8")
        yield from links(path, source)
        if TEXT_ROOT.search(unquote(source)):
            yield "machine path"
        if path.name in {"roboguard.js", "RoboGuard.html"}:
            encoded = re.search(r'RoboGuardBinary = "([A-Za-z0-9+/=]+)"', source)
            if not encoded:
                yield "missing WASM"
            else:
                # A base64 stream is not source text. Scan the actual binary bytes for paths and tokens.
                buffers[1] = source.replace(encoded.group(1), "").encode()
                buffers.append(base64.b64decode(encoded.group(1), validate=True))
        if "%" in source:
            buffers.append(unquote(source).encode())
    try:
        spans = list(compressed_spans(path.suffix, payload))
    except (ValueError, struct.error) as error:
        yield str(error)
        spans = []
    for data in buffers:
        lower = data.lower()
        if any(token in lower for token in IDENTIFIERS):
            yield "denied identifier"
        yield from path_findings(data, spans if data is payload else [])
        for category, pattern in FORBIDDEN.items():
            if category != "machine path" and pattern.search(data):
                yield category


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--strict", action="store_true",
                        help="scan generated folders too, omitting only local Git metadata")
    args = parser.parse_args()
    checked = 0
    failures = []
    for directory, folders, files in os.walk(ROOT):
        location = Path(directory)
        if location == ROOT:
            folders[:] = [name for name in folders if name != ".git"]
            if not args.strict:
                # The release runner uses an external build and a short-lived browser profile.
                folders[:] = [name for name in folders
                              if name not in {".work", "out", ".venv", "dist", "node_modules"}
                              and not name.startswith(("build", ".venv-"))]
        if not args.strict:
            folders[:] = [name for name in folders if name not in {"__pycache__", ".pytest_cache"}
                          and not name.endswith(".egg-info")]
        for folder in folders:
            if (location / folder).is_symlink():
                failures.append((str((location / folder).relative_to(ROOT)), "directory symlink"))
        for name in sorted(files):
            path = location / name
            checked += 1
            for result in set(scan(path)):
                failures.append((str(path.relative_to(ROOT)), result))
    for filename, category in failures:
        print(f"{filename} — {category}", file=sys.stderr)
    print(f"Public files={checked}, extra denied tokens={len(TOKENS)}, findings={len(failures)}")
    if failures:
        sys.exit(1)


if __name__ == "__main__":
    main()
