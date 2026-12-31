#!/usr/bin/env bash
# Offline release gate. Provision compilers, Python wheels and a browser first.
# See docs/verification.md. No checkout, package registry or site is updated.
set -euo pipefail
cd "$(dirname "$0")/.."
root=$(pwd -P)
reference=
capture=0
render=0
reports=out/verification
jobs=${RG_JOBS:-4}
while (( $# )); do
    case "$1" in
        --reference) reference=$(realpath -e -- "${2:?missing reference directory}"); shift 2 ;;
        --report-dir) reports=${2:?missing relative report directory}; shift 2 ;;
        --capture) capture=1; shift ;;
        --render-video) render=1; shift ;;
        *) echo "Usage: bash scripts/verify_release.sh [--reference DIR] [--report-dir DIR] [--capture] [--render-video]" >&2; exit 2 ;;
    esac
done
if [[ -n "$reference" && ("$reference/" == "$root/"* || "$root/" == "$reference/"*) ]]; then
    echo "Reference and output directories must be disjoint" >&2
    exit 2
fi
reports=$(realpath -m -- "$reports")
if [[ "$reports" != "$root/"* ]]; then
    echo "Write reports under the public checkout" >&2
    exit 2
fi
for command in python3 cmake ninja c++ node em++ "${RG_BROWSER_NODE:-node}" "${FFMPEG:-ffmpeg}"; do
    command -v "$command" >/dev/null || { echo "Missing tool: $command" >&2; exit 2; }
done

export PIP_NO_INDEX=1 PIP_DISABLE_PIP_VERSION_CHECK=1 PYTHONDONTWRITEBYTECODE=1
export PYTHONNOUSERSITE=1 OPENBLAS_NUM_THREADS=1 OMP_NUM_THREADS=1
unset PYTHONPATH PYTHONHOME PYTHONOPTIMIZE
work=$(mktemp -d)
mkdir -p .work "$reports" "$work/tmp"
web=$(mktemp -d "$root/.work/browser.XXXXXXXX")
export TMPDIR="$work/tmp" PIP_CACHE_DIR="$work/pip" XDG_CACHE_HOME="$work/cache"
export EM_CACHE="${EM_CACHE:-$work/em-cache}"
cleanup() {
    local status=$?
    trap - EXIT
    if [[ -f "$work/before.json" ]]; then
        python3 -B scripts/fingerprint.py "$reference" "$work/before.json" --compare \
            --report "$reports/reference-check.json" || status=1
    fi
    rm -rf -- "$work" "$web"
    rmdir "$root/.work" 2>/dev/null || true
    if (( status == 0 )); then echo "Release checks passed."; fi
    exit "$status"
}
trap cleanup EXIT

log() {
    local file=$1
    shift
    if ! "$@" > "$work/$file.log" 2>&1; then
        cat "$work/$file.log" >&2
        return 1
    fi
}
if [[ -n "$reference" ]]; then
    echo "[reference] Recording all entries, including untracked data and Git metadata"
    python3 -B scripts/fingerprint.py "$reference" "$work/before.json"
fi

echo "[1/7] Native tests and two independent downstream CMake clients"
for mode in Debug Release; do
    build="$work/$mode"
    log "configure-$mode" cmake -S . -B "$build" -G Ninja -DCMAKE_BUILD_TYPE="$mode" \
        -DCMAKE_CXX_FLAGS=-Werror -DBUILD_TESTING=ON -DROBOGUARD_BUILD_BENCHMARKS=ON
    log "build-$mode" cmake --build "$build" --parallel "$jobs"
    if grep -Ei 'warning:|CMake (Deprecation )?Warning' "$work/configure-$mode.log" "$work/build-$mode.log"; then
        exit 1
    fi
    log "ctest-$mode" ctest --test-dir "$build" -V --output-on-failure
    grep -E 'steps=10000|validation=valid|100% tests passed' "$work/ctest-$mode.log" | tee "$reports/ctest-$mode.txt"
    [[ $(grep -c 'dof=32 new_calls=0 malloc_family_calls=0 eigen_malloc_allowed=0' "$reports/ctest-$mode.txt") == 2 ]]
    grep -q 'validation=valid+invalid new_calls=0 malloc_family_calls=0' "$work/ctest-$mode.log"
    grep -q 'hocbf=1 barriers=16 converged_frames=10000' "$reports/ctest-$mode.txt"
    c++ -O2 -ffp-contract=off -std=c++20 -Wall -Wextra -Werror -Icpp/include \
        tests/parity/native.cpp "$build/libroboguard.a" -o "$build/vector_runner"
    original=()
    if [[ -n "$reference" ]]; then
        c++ -O2 -ffp-contract=off -std=c++20 -I"$reference/core/include" tests/parity/native.cpp \
            "$reference/build-$mode/libroboguard.a" -o "$build/original_runner"
        original=("$build/original_runner")
    fi
    node tests/parity/check.mjs playground/assets/roboguard.js "$build/vector_runner" \
        "$reports/parity-$mode.json" "${original[@]}"
done
log install cmake --install "$work/Release" --prefix "$work/prefix"
mv -- "$work/prefix" "$work/relocated"
for approach in find_package FetchContent; do
    option="-DCMAKE_PREFIX_PATH=$work/relocated"
    if [[ "$approach" == FetchContent ]]; then option="-DROBOGUARD_SOURCE:PATH=$root"; fi
    log "client-$approach" cmake -S tests/consumer -B "$work/$approach" -G Ninja \
        -DCMAKE_BUILD_TYPE=Release "$option"
    log "link-$approach" cmake --build "$work/$approach" --parallel "$jobs"
    "$work/$approach/controller"
done

echo "[2/7] Five complete benchmark batches"
for run in 1 2 3 4 5; do
    bash scripts/benchmark.sh "$work/Release/roboguard_bench" "$work/bench-$run.csv"
done
python3 - "$work" "$reports" <<'PY'
import csv
from pathlib import Path
from statistics import median
import sys
source, dest = map(Path, sys.argv[1:])
values = []
with (dest / "bench-release.csv").open("w", newline="") as stream:
    writer = csv.writer(stream, lineterminator="\n")
    for batch in range(1, 6):
        with (source / f"bench-{batch}.csv").open() as handle:
            header, *rows = csv.reader(handle)
        if batch == 1:
            writer.writerow(["batch"] + header)
        writer.writerows([[batch] + row for row in rows])
        values.append(float(rows[-1][header.index("p99_us")]))
print("29 axes, 16 rows, 5 P99 values (us)", values, "median", median(values))
PY

echo "[3/7] Fresh venv, PEP 517 build, independent SciPy oracles and examples"
python3 -m venv "$work/venv"
py="$work/venv/bin/python"
mkdir -p "$work/project/tests"
cp -R CMakeLists.txt cmake cpp python examples packaging pyproject.toml setup.py MANIFEST.in \
    LICENSE notices THIRD_PARTY_LICENSES.md README.md README_CN.md "$work/project/"
cp -R tests/python tests/oracles "$work/project/tests/"
(
    cd "$work/project"
    log pip-install "$py" -m pip install .
)
log pip-test "$py" -m pip install 'pytest>=7' 'scipy>=1.9'
"$py" -m pip check
"$py" -I -c 'import roboguard,sys; assert roboguard.__file__.startswith(sys.prefix); print("Imported installed RoboGuard", roboguard.__version__)'
"$py" -m pytest -q -p no:cacheprovider | tee "$reports/pytest.txt"
for oracle in reference reference_v2; do
    "$py" -B "tests/oracles/$oracle.py" | tee "$reports/$oracle.txt"
done
"$py" examples/01_quickstart_5lines.py > "$web/quickstart.txt"
"$py" examples/02_delayed_arm_rescue.py --output "$web"
"$py" examples/03_mujoco_or_generic_adapter_template.py --output "$web"
"$py" tests/check_examples.py "$web"
"$py" -m roboguard.fatigue "$web/fault.npy" "$web/nominal.npy" --tau-max 8 6 --output "$web/loads.json"
"$py" - "$web" <<'PY'
from pathlib import Path
import json
import sys
folder = Path(sys.argv[1])
assert json.loads((folder / "loads.json").read_text()) == json.loads((folder / "rainflow.json").read_text())
PY
cp "$web/arm.json" "$web/rainflow.json" "$reports/"
log distribution "$py" scripts/check_distribution.py "$work/project" "$work/packages" "$reports/distribution.json"
tail -n 1 "$work/distribution.log"

echo "[4/7] Rebuilt and shipped WebAssembly, Python vs JavaScript physics"
bash scripts/build_wasm.sh "$work/roboguard.js"
node tests/parity/check.mjs "$work/roboguard.js" "$work/Release/vector_runner" \
    "$reports/parity-rebuilt.json" "${original[@]}"
if cmp -s "$work/roboguard.js" playground/assets/roboguard.js; then
    echo "Rebuilt and packaged WASM are byte-identical."
else
    echo "Toolchain produced a different binary. Both assets passed numerical checks."
fi
node tests/physics.mjs "$web/arm.csv" "$web/arm.json" | tee "$reports/physics.json"
for file in playground/*.js playground/assets/*.js scripts/*.cjs tests/*.cjs; do node --check "$file"; done

echo "[5/7] Historical denominators, fingerprints and archived load metrics"
archive_args=()
if [[ -n "$reference" ]]; then archive_args=(--reference "$reference"); fi
"$py" scripts/archive.py "${archive_args[@]}" | tee "$reports/archive.txt"

echo "[6/7] Playwright (file and HTTP), graphics and copied code"
python3 -B scripts/standalone.py --check
browser_node=${RG_BROWSER_NODE:-node}
browser_path() {
    if [[ "$browser_node" == *.exe ]]; then wslpath -w "$1"; else printf '%s' "$1"; fi
}
browser_run() (
    if [[ "$browser_node" == *.exe ]]; then
        mkdir -p "$web/tmp"
        export TMPDIR="$(browser_path "$web/tmp")"
        export TEMP="$TMPDIR" TMP="$TMPDIR"
        export WSLENV="TMPDIR/w:TMP/w:TEMP/w:CHROME_BIN/w:NODE_PATH/w:FFMPEG/w:${WSLENV:-}"
        if [[ -n "${FFMPEG:-}" ]]; then FFMPEG=$(browser_path "$FFMPEG"); fi
    fi
    "$browser_node" "$@"
)
captures=()
if (( capture )); then captures=("$(browser_path "$root/media")"); fi
browser_run "$(browser_path "$root/tests/browser.cjs")" "$(browser_path "$web")" "${captures[@]}"
cp "$web/browser.json" "$reports/"
for hocbf in 1 0; do
    samples="$web"
    if [[ "$hocbf" == 0 ]]; then samples="$web/hocbf-off"; fi
    (cd "$samples"; "$py" -B "$root/tests/consumer/check_snippet.py" "$hocbf")
    c++ -O2 -std=c++20 -Wall -Wextra -Werror -DEXPECT_HOCBF="$hocbf" \
        -I"$work/relocated/include" -I"$samples" tests/consumer/snippet_driver.cpp \
        "$work/Release/libroboguard.a" -o "$work/snippet-$hocbf"
    "$work/snippet-$hocbf"
done
if (( render )); then
    browser_run "$(browser_path "$root/scripts/record.cjs")" "$(browser_path "$root/media")"
fi
media_args=()
if (( capture )); then media_args=(--compress-captures); fi
python3 -B scripts/check_media.py media --report "$reports/media.json" "${media_args[@]}"
if (( capture || render )); then cp "$reports/media.json" docs/evidence/media.json; fi
if (( capture )); then cp "$reports/browser.json" docs/evidence/browser.json; fi
"$py" tests/check_evidence.py

echo "[7/7] Sanitizer stress test, paths, credentials, web dependencies and artifacts"
bash scripts/sanitize.sh | tee "$reports/sanitizer.txt"
python3 -B tests/check_privacy.py
python3 -B scripts/audit.py
if [[ -z "$reference" ]]; then
    echo "Public checks only. Historical binaries, high-rate data and source inventory were not supplied."
fi
