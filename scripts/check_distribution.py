"""Round-trip the source archive through a wheel and a second, empty venv."""
from __future__ import annotations

import argparse
from email.parser import BytesParser
import json
import os
from pathlib import Path
import subprocess
import sys
import tarfile
import zipfile


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("source", type=Path, help="throwaway copy of the package sources")
    parser.add_argument("work", type=Path, help="temporary build directory")
    parser.add_argument("report", type=Path)
    args = parser.parse_args()
    source, work = args.source.resolve(), args.work.resolve()
    work.mkdir(parents=True, exist_ok=True)
    env = dict(os.environ, PIP_NO_INDEX="1", PIP_DISABLE_PIP_VERSION_CHECK="1")

    def run(*command, cwd=work):
        subprocess.run(command, cwd=cwd, env=env, check=True)

    # The caller's interpreter already belongs to a disposable verification venv.
    assert sys.prefix != sys.base_prefix, "run this check in the verification venv"
    run(sys.executable, "-m", "pip", "install", "setuptools>=77")
    run(sys.executable, "-c", "import sys; sys.path.insert(0, 'packaging'); "
        "import rg_build; rg_build.build_sdist(sys.argv[1])", work, cwd=source)
    def check_identifiers(name, data):
        for token in [str(work), str(source), *env.get("RG_DENY_TOKENS", "").split("|")]:
            if token:
                assert token.lower().encode() not in data.lower(), f"host identifier in {name}"

    archive, = work.glob("roboguard-*.tar.gz")
    with tarfile.open(archive, "r:gz") as package:
        names = {member.name.split("/", 1)[-1] for member in package.getmembers() if member.isfile()}
        assert {"packaging/rg_build.py", "setup.py", "pyproject.toml", "python/module.cpp",
                "cpp/src/projection_axis.hpp", "cpp/include/roboguard/roboguard.hpp",
                "examples/guard.yaml", "notices/pybind11.txt"} <= names
        assert not any(Path(name).suffix in (".so", ".o", ".pyc") for name in names)
        for member in package.getmembers():
            assert member.uid == member.gid == 0 and not member.uname and not member.gname
            assert member.mode == (0o755 if member.isdir() else 0o644)
            assert member.isfile() or member.isdir()
            check_identifiers(member.name, str(member.get_info()).encode())
            if member.isfile():
                check_identifiers(member.name, package.extractfile(member).read())
    run(sys.executable, "-m", "pip", "wheel", "--no-deps", "--wheel-dir", work, archive)
    wheel, = work.glob("roboguard-*.whl")
    with zipfile.ZipFile(wheel) as package:
        names = package.namelist()
        metadata, = [name for name in names if name.endswith(".dist-info/METADATA")]
        info = BytesParser().parsebytes(package.read(metadata))
        assert info["Name"] == "roboguard" and info["Version"] == "1.0.0rc2"
        assert info["License-Expression"] == "MIT"
        assert any(name.endswith("licenses/notices/pybind11.txt") for name in names)
        assert any(name.endswith("licenses/LICENSE") for name in names)
        assert not any(name.startswith(("tests/", "examples/", "cpp/", "playground/")) for name in names)
        for name in names:
            check_identifiers(name, name.encode() + package.read(name))

    target = work / "consumer"
    run(sys.executable, "-m", "venv", target)
    python = target / "bin" / "python"
    run(python, "-m", "pip", "install", wheel)
    run(python, "-m", "pip", "check")
    run(python, "-I", "-c",
        "import roboguard as rg; guard=rg.from_yaml('dof: 2'); "
        "assert guard.step([1,1],[0,0],[0,0],now=0,issued=0,seq=0).state==rg.FsmState.IDLE; "
        "assert guard.step([1,1],[0,0],[0,0],now=0.001,issued=0.001,seq=1).drive_enable")
    report = {
        "sdist": archive.name, "wheel": wheel.name, "version": info["Version"],
        "wheel_requires": info.get_all("Requires-Dist"), "neutral_archive_owners": True, "fresh_install": True,
        "initialization_and_active_step": True, "included_notices": ["LICENSE", "notices/pybind11.txt"],
    }
    args.report.write_text(json.dumps(report, indent=2) + "\n", encoding="utf8")
    print("Source archive to wheel to fresh venv passed", wheel.name)


if __name__ == "__main__":
    main()
