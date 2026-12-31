"""Build the same six translation units as the CMake static library."""
import os
import sys
import sysconfig
from pathlib import Path

# Some universal2 Python builds default to 10.9, before aligned new/delete.
# Keep targets chosen by newer SDKs and advertise the same floor to wheel.
if sys.platform == "darwin":
    target = (os.environ.get("MACOSX_DEPLOYMENT_TARGET")
              or sysconfig.get_config_var("MACOSX_DEPLOYMENT_TARGET") or "0")
    if tuple(int(x) for x in target.split(".")[:2]) < (10, 13):
        os.environ["MACOSX_DEPLOYMENT_TARGET"] = "10.13"

from setuptools import Extension, setup
from setuptools.command.build_ext import build_ext


class BuildExtension(build_ext):
    def build_extensions(self):
        include_dir = os.environ.get("ROBOGUARD_PYBIND11_INCLUDE")
        if include_dir:
            if not (Path(include_dir) / "pybind11" / "pybind11.h").is_file():
                raise RuntimeError("ROBOGUARD_PYBIND11_INCLUDE must contain pybind11/pybind11.h")
        else:
            import pybind11
            include_dir = pybind11.get_include()

        for extension in self.extensions:
            extension.include_dirs.append(include_dir)
            if self.compiler.compiler_type == "msvc":
                extension.extra_compile_args = ["/std:c++20", "/EHsc", "/fp:strict", "/O2"]
            else:
                extension.extra_compile_args = [
                    "-std=c++20", "-O3", "-g0", "-fvisibility=hidden", "-ffp-contract=off",
                    f"-ffile-prefix-map={Path.cwd()}=.",
                    f"-ffile-prefix-map={include_dir}=pybind11-headers",
                ]
        super().build_extensions()


setup(
    ext_modules=[Extension(
        "roboguard._native",
        sources=["python/module.cpp", *sorted(path.as_posix() for path in Path("cpp/src").glob("*.cpp"))],
        include_dirs=["cpp/include"],
        language="c++",
    )],
    cmdclass={"build_ext": BuildExtension},
)
