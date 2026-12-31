# Third-party software and data

RoboGuard source and the original illustrations are offered under the [MIT license](LICENSE).
Redistributors should retain the notices for the components they ship. The ordinary CMake
target links only the platform's C++ runtime. There is no ROS, MuJoCo, network client,
policy runner or learned model in the library.

## What travels with a build

| Component | Where it appears | Terms and supplied notice |
| --- | --- | --- |
| pybind11 | Header-based Python bindings compiled into a wheel | BSD-3-Clause, [notice](notices/pybind11.txt). The offline build used 2.13.6 headers. The wheel includes the notice. |
| Emscripten 4.0.23 | Generated WebAssembly in `playground/assets/roboguard.js` | MIT or University of Illinois/NCSA, [upstream notice](notices/emscripten.txt). The WebAssembly loader and drawing code are project source. |
| musl and contributing C routines | Emscripten C runtime | MIT and component-specific notices in [COPYRIGHT](notices/musl.txt) |
| emmalloc | Compact WebAssembly allocator | [Emscripten MIT or University of Illinois/NCSA](notices/emscripten.txt). The native allocation test is scoped to the C++ control loop. |
| LLVM runtimes | libc++, libc++abi, compiler-rt and LLVM libc | Apache-2.0 WITH LLVM-exception and historical terms. The [combined notices](notices/llvm-runtimes.txt) include the identical terms once and retain all four legacy sections. |
| Platform C and C++ runtime | Native consumers and the Python extension | Supplied by the target system. The Linux validation compiler used libstdc++ and libgcc under GPL-3.0-or-later with the GCC Runtime Library Exception where applicable. Runtime binaries are not vendored. |

The WebAssembly asset packages a base64 payload to avoid a file-origin fetch.
RC2 uses the compiler output verbatim. Linker extraction records include the
no-exception variants of libc++ and libc++abi. No libunwind archive member was
selected. The browser needs no WebAssembly exception support, third-party
JavaScript bundle or web font. When distributing the standalone site,
include this document, `notices/` and `LICENSE` with the site. License texts in
`notices/` retain upstream credits, contact details and URLs.

## External dependencies

The following are installed by the consumer or build environment. Their distributions
carry their own notices, including notices for optional linked libraries.

| Purpose | Components used in the local review | License families |
| --- | --- | --- |
| Native build | GCC 11.4, CMake 3.22, Ninja | GCC GPL-3.0-or-later with applicable runtime exceptions, CMake BSD-3-Clause, Ninja Apache-2.0 |
| Native tests only | GoogleTest 1.11, Eigen 3.4 Core | BSD-3-Clause, MPL-2.0 respectively. No Eigen headers occur in the core target. |
| Python runtime | CPython 3.10, NumPy 2.2.6, PyYAML 6.0.4 | PSF-2.0 and historical Python terms, BSD-3-Clause, MIT |
| Packaging | pip 22.0.2, setuptools 84.2.1 build backend | MIT for both projects |
| Python validation | SciPy 1.13.1, pytest 9.1.1 | BSD-3-Clause and MIT. NumPy and SciPy wheels include additional linear algebra and compiler-runtime notices. |
| Test dependencies | iniconfig, pluggy, exceptiongroup, tomli, packaging, Pygments, typing-extensions | MIT for the first four, Apache-2.0 OR BSD-2-Clause, BSD-2-Clause, PSF-2.0 respectively |
| Web tests | Node.js 24, Playwright and playwright-core 1.62.1 | Node.js MIT plus bundled components, Playwright Apache-2.0 |
| Browser | Local Google Chrome for testing | Separately installed browser under its own terms. No browser binary is supplied. |
| Media creation | FFmpeg 9.0.2 with libx264 and libwebp | The validation executable is a GPL-enabled build. x264 is GPL-licensed in this build. libwebp uses BSD-style terms. Only encoded output is included. |

Local review used package metadata, distribution copyright files, the SDK's
runtime source headers, the compiler's build configuration, and the license
files copied here. Future builds may resolve different versions. Re-audit any
new binary distribution, platform runtimes and wheel dependencies before release.

## Historical simulations

The public [evidence table](docs/evidence/archive.csv) contains measured scalar
values, outcome labels, experiment keys and digests. UR5e, Go2, G1 and MuJoCo
identify historical simulations. No vendor affiliation or endorsement is implied.
No model descriptions, meshes, demonstrations, third-party policy weights,
frozen motion clips, vendor SDKs or raw robot recordings are included. The
historical simulator is not required to run the new examples or the site.
Confirm ownership of the original project and permission to publish derived
measurements before a public release.
