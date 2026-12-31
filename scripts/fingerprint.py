"""Read-only reference inventory. Do not follow symlinks or update Git's index."""
from __future__ import annotations

import argparse
from hashlib import sha256
import json
import os
from pathlib import Path
import stat


def digest(path, mode):
    if stat.S_ISLNK(mode):
        return sha256(os.fsencode(os.readlink(path))).hexdigest()
    if not stat.S_ISREG(mode):
        return ""
    checksum = sha256()
    with path.open("rb") as stream:
        for block in iter(lambda: stream.read(1024 * 1024), b""):
            checksum.update(block)
    return checksum.hexdigest()


def inventory(source):
    def fail(error):
        raise error

    entries = {}
    for directory, folders, files in os.walk(source, followlinks=False, onerror=fail):
        for name in sorted(folders + files):
            path = Path(directory) / name
            info = path.lstat()
            # Exclude access time only. Reading a file can itself advance atime.
            entries[path.relative_to(source).as_posix()] = [
                info.st_mode, info.st_size, info.st_mtime_ns, info.st_ctime_ns,
                digest(path, info.st_mode),
            ]
    return entries


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("source", type=Path)
    parser.add_argument("snapshot", type=Path)
    parser.add_argument("--compare", action="store_true")
    parser.add_argument("--report", type=Path)
    args = parser.parse_args()
    source = args.source.resolve(strict=True)
    if not (source / "core" / "src" / "guardrail_pipeline.cpp").is_file():
        parser.error("expected the reference project root")
    for target in [args.snapshot, args.report]:
        if target and target.resolve().is_relative_to(source):
            parser.error("never place the inventory or report inside the reference project")
    entries = inventory(source)
    encoded = json.dumps(entries, ensure_ascii=False, sort_keys=True, separators=(",", ":")).encode()
    report = {
        "entries": len(entries),
        "files": sum(stat.S_ISREG(item[0]) for item in entries.values()),
        "directories": sum(stat.S_ISDIR(item[0]) for item in entries.values()),
        "symlinks": sum(stat.S_ISLNK(item[0]) for item in entries.values()),
        "sha256": sha256(encoded).hexdigest(),
    }
    if args.compare:
        baseline = args.snapshot.read_bytes()
        before = json.loads(baseline)
        report.update(
            initial_sha256=sha256(baseline).hexdigest(),
            added=len(entries.keys() - before.keys()),
            removed=len(before.keys() - entries.keys()),
            modified=sum(before[key] != entries[key] for key in before.keys() & entries.keys()),
        )
        if baseline != encoded:
            raise SystemExit("Reference inventory changed: " + json.dumps(report))
    else:
        with args.snapshot.open("xb") as stream:
            stream.write(encoded)
    if args.report:
        args.report.write_text(json.dumps(report, indent=2) + "\n")
    print("Reference inventory", json.dumps(report))


if __name__ == "__main__":
    main()
