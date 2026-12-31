# Reproducing the release checks

The [playground](../playground/index.html) needs only a current browser with
WebAssembly and JavaScript enabled. Double-click the file. The portable [single HTML file](../media/RoboGuard.html) includes
all runtime assets and notices and can be moved on its own. The C++ client and
three Python examples have smaller dependency sets than the full release gate.

## Core and example checks

Use an out-of-source build. The commands below use Bash and a single-configuration
generator. GoogleTest, Eigen and GNU linker wrapping are required for the Linux
allocation tests. The ordinary static library has no third-party header requirement.

```sh
cmake -S . -B out/release -G Ninja -DCMAKE_BUILD_TYPE=Release \
  -DBUILD_TESTING=ON -DROBOGUARD_BUILD_BENCHMARKS=ON
cmake --build out/release --parallel 4
ctest --test-dir out/release --output-on-failure
bash scripts/benchmark.sh out/release/roboguard_bench out/timing.csv
```

The macOS extension uses C++ aligned allocation. The build sets a deployment
target of at least 10.13, and retains newer Python or SDK defaults. Set
MACOSX_DEPLOYMENT_TARGET before building if your target requires a higher
version. Your Python, architecture and dependencies can require newer macOS.

Use a virtual environment and a compiler with C++20 support. The project has a
setuptools PEP 517 backend. It requests pybind11 during wheel builds and uses no
global install hooks.

```sh
python3 -m venv .venv
source .venv/bin/activate
python -m pip install '.[test]'
python -m pytest -q -p no:cacheprovider
python examples/01_quickstart_5lines.py
python examples/02_delayed_arm_rescue.py
python examples/03_mujoco_or_generic_adapter_template.py
```

For ordinary use `python -m pip install .` omits pytest and SciPy. An offline
install needs local wheels or equivalent pre-provisioned dependencies. Set
`PIP_NO_INDEX=1` and `PIP_FIND_LINKS` before invoking pip. If a compatible
pybind11 header tree is already available, `ROBOGUARD_PYBIND11_INCLUDE` may
point to the directory containing `pybind11/pybind11.h`. Use version 2.13.6+
for NumPy 2. The release sources do not include dependency wheels.

## Full offline gate

[verify_release.sh](../scripts/verify_release.sh) runs on Linux. It never
installs system tools, activates an SDK, uploads files or contacts a registry.
It sets `PIP_NO_INDEX=1`. A private historical checkout is optional.

| Provision before running | Local review environment |
| --- | --- |
| Bash, CMake ≥3.20, Ninja, GCC with C++20, ASan and UBSan | Ubuntu 22.04 x86-64 under WSL2, GCC 11.4, CMake 3.22 |
| GoogleTest and Eigen CMake packages | GoogleTest 1.11, Eigen 3.4 |
| CPython ≥3.10, venv and matching development headers | Python 3.10.12 |
| Local wheels for setuptools ≥77, pybind11 ≥2.13.6 or configured headers, NumPy, PyYAML, SciPy, pytest and transitive dependencies | setuptools 84.2.1, pybind11 2.13.6 headers, NumPy 2.2.6, PyYAML 6.0.4, SciPy 1.13.1, pytest 9.1.1 |
| `em++`, its SDK configuration and Node.js | Emscripten 4.0.23, Node 24 |
| Playwright available to `require("playwright")`, Chromium and FFmpeg | Playwright 1.62.1, Chrome 159, FFmpeg 9.0.2 |
| Optional media regeneration | FFmpeg with libwebp_anim and libx264 |

The following shell session uses prerequisites already present in sibling directories.

```sh
export PIP_FIND_LINKS="$(realpath ../wheelhouse)"
export NODE_PATH="$(realpath ../browser-tools/node_modules)"
export CHROME_BIN="$(command -v chromium)"
bash scripts/verify_release.sh
```

The script uses the active SDK toolchain. RC2 builds the browser module with
`-Oz -flto -ffp-contract=off -fno-exceptions -fno-rtti` and emmalloc.
Binaryen validates it with exception handling disabled. The sole host import
is the WASI clock. Invalid profiles return an error before construction.
Set `RG_WASM_MAP` to a temporary file when auditing linker inputs. The map
and its archive extraction list contain build paths and should stay local.
The gate rebuilds the WebAssembly module and two native configurations. Set `EM_CACHE` to a disposable writable
directory if you want repeated builds to reuse system libraries. Set
`RG_JOBS` to adjust native parallelism. Use `FFMPEG` to select an executable.
`CHROME_BIN` is optional when Playwright already has a matching browser.
The new venv is isolated from the invoking interpreter.

**Split WSL and Windows toolchain.** The checkout must be on a shared drive.
Use Linux `node` for numeric tests. Set `RG_BROWSER_NODE=node.exe` for the
Windows browser. Give `CHROME_BIN` and `NODE_PATH` in Windows syntax for that
process and `FFMPEG` as a WSL-executable path. The script maps the temporary
browser folder and file names with `wslpath`. It forwards only process-local
settings. No browser extension or existing user profile is required.

| Option | Effect |
| --- | --- |
| No options | Run the public suite. Inspect the compact historical CSV and generated browser asset. |
| `--reference "$REFERENCE_ROOT"` | Additionally hash the external historical tree before and after, compare both original static libraries and recompute load metrics from all 352 existing high-rate traces. |
| `--report-dir out/review` | Change the report location inside the checkout. Default is `out/verification`. |
| `--capture` | Refresh three 1080p screenshots and the Chinese mobile screenshot. |
| `--render-video` | Re-record the 5.4 s hero and 38 s silent video from the compiled controller. |

The external reference needs `core/include`, the Debug and Release static
archives, `artifacts` and historical source files named in
[provenance](evidence/provenance.json). Only the independent test runner is
compiled. No script, package, venv, build target or Git operation is run inside
that reference checkout. The fingerprint includes relative names, modes, sizes,
mtime, ctime, file contents and symlink targets. It excludes access time and
does not follow symlinks. Private filenames stay in temporary storage.

## What a pass establishes

1. Debug and Release each pass the core, independent-reference and allocation
   tests. `new` variants and GNU-wrapped `malloc`, `calloc`, `realloc`,
   `aligned_alloc` and `posix_memalign` are counted on the instrumented thread.
   Intentional probe allocations confirm the counter works. Eigen allocation is
   explicitly disabled for the measured loop. The two 10,000-step cases include
   an ordinary projection and 16 coupled rows with all rows exercised.
2. Two independent clients link through a relocated install and local
   FetchContent. Five consecutive benchmark batches preserve the distribution
   for every axis/row combination. No portable time threshold is asserted.
3. Pip installs the project in a fresh environment. Two independent SciPy
   references test ordinary and HOCBF projections. The three example scripts
   produce real files. An sdist is built, turned into a wheel and installed
   in a second environment. The gate checks owner-neutral source archive headers,
   local identifiers and wheel notices. The native wheel is a local test artifact.
4. The [vector harness](../tests/parity/check.mjs) feeds byte-identical binary64
   inputs to independent native and WASM adapters. Each 512-tick profile covers
   disable, enable, rejection, delay, loss, stop and recovery. All discrete
   fields are exact. Continuous fields must also match exactly (maximum absolute error zero).
   The host timer `solve_us` is excluded. The browser and Python
   simulations are compared on nine channels per frame. A 486-trial sweep
   checks finite motion, torque limits and deterministic rewind.
5. The historical data check rebuilds the interactive matrix from the public
   table in memory. Reference mode adds the [source-backed checks](evidence.md).
6. Playwright opens the delivered site via `file:` and a loopback HTTP subpath.
   It tests 1920×1080, 1366×768 and 390×844 in both languages. External HTTP
   requests are intercepted and fail the run. A page-local clipboard sink captures
   the actual button payloads. Python and C++ consumers execute both HOCBF-on
   and HOCBF-off profiles. Tests also check amber load warnings, combined stop
   status and unchanged playhead position on clearing fault injections.
   Two further runs put the portable HTML in an empty directory and require exactly
   one document request on desktop and mobile.
   This protects the system clipboard and leaves OS permission prompts untested.
   The SVG plot is parsed and rendered. FFmpeg decodes all 912 demonstration frames.
7. [Sanitizer stress](../scripts/sanitize.sh) exercises the native box, failure
   handling, queue saturation and a two-thread FIFO transfer. The privacy audit
   checks path patterns, identifiers, secrets, local links, generated WebAssembly
   bytes and unexpected artifacts. Windows paths require a drive boundary or a
   server and share. UTF-8 filenames and source text have a separate Unicode
   check. Matched bytes inside compressed media are reported and fail the scan.
   The scanner checks PNG chunk CRCs and rejects PNG text/EXIF and WebP EXIF/XMP.
   FFmpeg verifies MP4 metadata keys and checks RGBA equality when compacting
   the four new screenshots.
   Synthetic path controls cover valid paths and compressed-byte false positives. Supply environment-specific tokens through
   `RG_DENY_TOKENS`, separated by a vertical bar. Do not commit that setting.
   The default scan omits local build and verification folders. Run
   `python3 scripts/audit.py --strict` on a clean release tree for an exhaustive
   scan apart from Git metadata.

The [CI definition](../.github/workflows/ci.yml) provisions an ephemeral runner
before invoking the public offline gate. The client and Python jobs cover
Ubuntu, macOS and Windows. The Python matrix uses ordinary online pip resolution
to install `.[test]` and run pytest and all three standalone examples. Only the
Linux equivalents ran locally, using pre-provisioned dependencies.

The [Pages template](../.github/workflows/pages.yml) has one manual dispatch
trigger and no workflow-wide permissions. The packaging job only reads the
checkout. It stages the playground, MIT license, dependency notices and linked
evidence CSV. Only the separate deployment job requests Pages write and OIDC
token permissions. The local checks parse the YAML and inspect the trigger and permissions.
The RC2 review also staged the 19 files in a temporary directory and compared
their contents with the checkout. No deployment action ran.

## Regenerating evidence

```sh
bash scripts/build_wasm.sh
python scripts/archive.py
python scripts/archive.py --write
python scripts/standalone.py
node scripts/record.cjs media
python scripts/check_media.py media --report docs/evidence/media.json
```

The archive writer normally uses only the public tables. With `--reference` it
extracts the allowlisted historical values from the supplied read-only source.
Review numerical changes and licensing before committing new evidence. The
public artifact files are snapshots. Explicit capture and video options refresh the matching media checksums.
Ordinary test runs leave the packaged evidence untouched. The [RC2 snapshot](evidence/rc2.json)
records the decoded WASM and single HTML sizes and digests, the input runtime
archives and the unchanged control files. Update it deliberately for the next release.
