"""Setuptools hooks for offline headers and owner-neutral source distributions."""
import gzip
import os
from pathlib import Path
import tarfile
from tempfile import TemporaryDirectory

from setuptools import build_meta
from setuptools.build_meta import (
    build_editable,
    build_wheel,
    get_requires_for_build_sdist,
    prepare_metadata_for_build_editable,
    prepare_metadata_for_build_wheel,
)


def get_requires_for_build_wheel(config_settings=None):
    requirements = build_meta.get_requires_for_build_wheel(config_settings)
    if not os.environ.get("ROBOGUARD_PYBIND11_INCLUDE"):
        requirements.append("pybind11>=2.13.6")
    return requirements


get_requires_for_build_editable = get_requires_for_build_wheel


def build_sdist(sdist_directory, config_settings=None):
    """Avoid leaking host account names, uid/gid, modes or local timestamps."""
    destination = Path(sdist_directory).resolve()
    destination.mkdir(exist_ok=True, parents=True)
    epoch = int(os.environ.get("SOURCE_DATE_EPOCH", "946684800"))
    with TemporaryDirectory() as scratch:
        name = build_meta.build_sdist(scratch, config_settings)
        source = Path(scratch) / name
        with tarfile.open(source, "r:gz") as archive, (destination / name).open("wb") as output:
            with gzip.GzipFile(filename="", fileobj=output, mode="wb", mtime=epoch) as gzip_stream:
                with tarfile.open(fileobj=gzip_stream, mode="w", format=tarfile.PAX_FORMAT) as clean:
                    for member in sorted(archive.getmembers(), key=lambda item: item.name):
                        if not (member.isfile() or member.isdir()):
                            raise ValueError(f"unexpected sdist member: {member.name}")
                        content = archive.extractfile(member) if member.isfile() else None
                        member.uid = member.gid = 0
                        member.uname = member.gname = ""
                        member.mode = 0o755 if member.isdir() else 0o644
                        member.mtime = epoch
                        member.pax_headers = {}
                        clean.addfile(member, content)
    return name
