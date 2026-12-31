# RoboGuard

**1.0.0rc2** · C++20 · Python · WebAssembly · [Download the offline lab](https://github.com/hertahikaru15552-collab/roboguard-oss/releases/tag/v1.0.0-rc.2)

[简体中文](README_CN.md) · [Single-file lab](media/RoboGuard.html) · [38-second walkthrough](media/walkthrough.mp4) · [Architecture](docs/architecture.md) · [Review packet](REVIEW_PACKET.md)

**RoboGuard checks the age of a robot’s torque command and uses current joint motion to brake before a limit.**

[![29 DoF and 16 coupled rows, median P99 of 19.547 microseconds across 15 host batches](media/latency.svg)](docs/evidence/bench-release.csv)
[![C++ step, zero observed heap calls](media/heap.svg)](docs/evidence/ctest-Release.txt)
![C++20, Python, WebAssembly](media/targets.svg)
[![MIT License](media/license.svg)](LICENSE)

[![A 30 ms communication delay drives ClampOnly into the shoulder stop. RoboGuard starts braking before contact. Synthetic two-link simulation.](media/hero.webp)](media/walkthrough.mp4)

### Why can a legal torque still hit the stop?

A torque cap limits the motor’s effort on this tick. A moving arm still carries momentum, and a late command can keep accelerating it after the planner has asked it to brake. RoboGuard checks the original packet timestamp, then uses local position, velocity and a dynamics estimate to reduce the command while there is still room to slow down.

**Try it locally.** Save [RoboGuard.html](media/RoboGuard.html) and open it in a browser, or double-click [playground/index.html](playground/index.html) in a checkout. Choose **Min. gap**, then move **Link delay** from 30 to 0 ms. Turn HOCBF off at 30 ms and inspect the latched stop. Everything runs locally, including the compiled C++ core. [Desktop preview](media/01-motion-lab.png) · [Mobile preview](media/mobile-cn.png) · [Model equations](docs/sandbox.md)

| New 2R simulation · 30 ms | Raw | ClampOnly | RoboGuard |
| --- | ---: | ---: | ---: |
| Time beyond the upper shoulder stop | 48 ms | 86 ms | 0 ms |
| Minimum signed gap | −0.0527 rad | −0.1201 rad | +0.0373 rad |
| Peak shoulder stop reaction | 44.03 N·m | 57.88 N·m | 0.00 N·m |

<details>
<summary>Shoulder angle and torque over the full 1.5 s trial</summary>

![Raw, ClampOnly and RoboGuard shoulder position and torque with 30 ms delay](media/delayed-arm.svg)

</details>

Each mode drives its own 1.5 s feedback loop. The same controller with zero delay stays inside the upper shoulder limit in all three modes. See the [measurements](docs/evidence/arm.json). These runs are separate from the historical MuJoCo archive.

## Five lines of Python

From a checkout, use Python 3.10+, development headers, a C++20 compiler and a fresh virtual environment. The build installs NumPy and PyYAML and uses pybind11. No robot model or ROS installation is required. [Offline setup](docs/verification.md)

```sh
python -m pip install .
python examples/01_quickstart_5lines.py
```

```python
from roboguard import Guardrail
guard = Guardrail(dof=1, tau_max=8)
for tick, seq in enumerate([0, 1, 2, 3] + [3] * 60 + list(range(64, 74))):
    out = guard.step([40], [0], [0], now=tick / 1000, issued=seq / 1000, seq=seq)
    print(out.state.name, out.drive_enable, out.tau)
```

The example repeats packet 3 for 60 ticks. The first tick is idle. Watch `ACTIVE → DEGRADED → SAFE_DAMPING` and the recovery after fresh packets resume. Supply `tau=None` on a missing delivery. Preserve the original issue time and sequence on replay. Your adapter must handle **both** `drive_enable` and the torque vector.

| Run from the project root | Result |
| --- | --- |
| `python examples/02_delayed_arm_rescue.py` | Three independent 1 kHz loops, `out/arm.svg`, CSV and JSON |
| `python examples/03_mujoco_or_generic_adapter_template.py` | A 150 ms outage, replay, E-stop, explicit reset and enabled-segment rainflow analysis |
| `python -m roboguard.fatigue out/fault.npy out/nominal.npy --tau-max 8 6 --output out/loads.json` | Standalone CSV or NPY load-spectrum comparison using the third example’s traces |

For a configured guard, use `roboguard.from_yaml("examples/guard.yaml")`. The [integration tab](playground/index.html#integrate) generates YAML, five lines of Python and a C++20 control tick for the same torque, slew, travel limits, timeouts, cycle period and HOCBF settings. The [API guide](docs/integration.md) covers zero-copy input views, reusable outputs, telemetry and timing.

## C++20 without runtime middleware

The default build needs CMake 3.20+ and the standard library. Tests alone require GoogleTest and Eigen.

```sh
cmake -S . -B build -DCMAKE_BUILD_TYPE=Release
cmake --build build --config Release
cmake --install build --config Release --prefix "$PWD/out/install"
```

Point your client’s `CMAKE_PREFIX_PATH` at that install prefix.

```cmake
find_package(RoboGuard 1 CONFIG REQUIRED)
add_executable(controller main.cpp)
target_link_libraries(controller PRIVATE RoboGuard::core)
```

For a local vendored checkout, replace the `find_package` line with these three lines. The target name stays the same.

```cmake
include(FetchContent)
FetchContent_Declare(RoboGuard SOURCE_DIR "${CMAKE_CURRENT_SOURCE_DIR}/vendor/roboguard")
FetchContent_MakeAvailable(RoboGuard)
```

[Complete client](tests/consumer/main.cpp) · [Public C++ headers](cpp/include/roboguard) · [How to measure allocations](docs/verification.md)

## Where it fits

```mermaid
flowchart LR
    P[Planner packet] --> W[Age and sequence]
    W --> F[State machine]
    J[Local feedback] --> F
    J --> Q[Hard box + soft HOCBF]
    F --> Q
    Q --> D[Drive enable + torque]
    D --> J
    Q -. bounded FIFO .-> T[Off-thread telemetry]
```

The core supports **32 axes and 16 additional coupled soft inequalities**. Torque and slew limits form a hard box on enabled projected commands. The second-order high-order control barrier function (HOCBF) uses soft inequalities. Track slack, disable events and tracking error together. A physical limit can still be crossed. [Derivation and failure behavior](docs/architecture.md)

## Measurements on this release candidate

Linux x86-64 under WSL2, Intel Core i5-14600KF, GCC 11.4, Release. Each entry is the **median of 15 batch percentiles**. Each batch times 100,000 complete `step()` calls per setting after 2,000 warm-up ticks.

| 29 axes, HOCBF on | P50 | P99 | P99.9 |
| --- | ---: | ---: | ---: |
| 0 coupled rows | 0.867 µs | 1.126 µs | 5.406 µs |
| 8 rows | 1.898 µs | 8.355 µs | 25.791 µs |
| 16 rows | 3.166 µs | **19.547 µs** | 57.061 µs |

- The table uses the [15-batch snapshot](docs/evidence/bench-release.csv). Including [15 media-build batches](docs/evidence/bench-media.csv) and the [last five clean-build batches](docs/evidence/bench-recheck.csv), the 29-axis, 16-row median P99 was **19.682 µs across 35 batches**. Nine exceeded 20 µs. The maximum was 22.714 µs. Host timing gives no worst-case scheduling guarantee.
- [Debug](docs/evidence/ctest-Debug.txt) and [Release](docs/evidence/ctest-Release.txt) observed zero C++ new or wrapped C allocation calls in each 10,000-step, 32-axis probe, including the 16-row case. Construction, Python, browser runtime and export are outside this claim.
- [3,072-frame comparison](docs/evidence/parity.json). Extracted C++, original static library and WebAssembly matched on 41,984 axis samples. Maximum absolute difference was zero excluding host-dependent timing. A separate [SciPy solver](docs/evidence/reference_v2.txt) differed by at most 5.39324141 × 10⁻¹¹ N·m on 2,000 HOCBF frames.

## Historical MuJoCo archive

**88 conditions × 4 independently closed modes = 352 simulated trials.** Each cell reports **pass / safe degradation / other outcome**. V1 and V2 below are archival algorithm names. The open-source package is 1.0.0rc2.

| Task | Trials | Raw | ClampOnly | V1 | V2 |
| --- | ---: | ---: | ---: | ---: | ---: |
| UR5e · wiping and near singularity | 104 | 10 / 0 / 16 | 10 / 0 / 16 | 11 / 6 / 9 | 11 / 8 / 7 |
| Go2 · trotting | 128 | 26 / 0 / 6 | 26 / 0 / 6 | 14 / 12 / 6 | 14 / 12 / 6 |
| G1 · support, turning and landing | 120 | 26 / 0 / 4 | 26 / 0 / 4 | 12 / 13 / 5 | 12 / 14 / 4 |

<!-- paired-results:start -->

| Robot · pairs | Median peak slew, Raw → V2 (N·m/s) | Median paired reduction | Hazard labels, Raw → V2 |
| --- | ---: | ---: | --- |
| UR5e · 26 | 31,289 → 8,000 | **73%** | Spike or limit hit 12 → 0 |
| Go2 · 32 | 21,480 → 3,400 | **84%** | Falls 4 → 4 |
| G1 (7 axes) · 30 | 45,967 → 40,160 | **16%** | Falls 4 → 4 |

Match by robot, task and condition. Compute `1 − V2 / Raw` per pair, then take the median. The preceding column shows the two separate peak medians.
UR5e recorded 10 torque spikes and 2 limit hits in Raw, with neither label in V2. Go2’s worst D₃ was **66.97× → 3.51×** across the two modes. Each maximum occurred in a different condition.

**Why fewer passes?** Under injected communication faults, Raw kept applying requests subject to the actuator cap. In 12 Go2 and 14 G1 conditions that Raw passed, V2’s watchdog triggered degradation or damping and the robot stayed upright, so the scorer recorded `DEGRADED_SAFE` separately from `PASS`.

<!-- paired-results:end -->

**What still failed.** UR5e V2 still lost contact twice and failed five near-singularity trials. At 20 ms delay Go2 V2 fell at 1.769 s, earlier than Raw at 2.108 s. During a G1 landing blackout V2 fell 140 ms earlier, and its 29-axis cubic load ratio rose to 1.168 despite a lower seven-axis peak. Safe degradation and task completion are separate outcomes.

[Explore the matrix](playground/index.html#evidence) · [352 rows](docs/evidence/archive.csv) · [Denominators and limitations](docs/evidence.md) · [Source hashes](docs/evidence/provenance.json)

These are historical simulation summaries. The release contains no proprietary models or policy weights and cannot rerun those full robot experiments on its own. The core is an engineering research component without hardware safety certification. Keep independent drive protections and validate the system for the intended plant.

## Review and contribute

With the [offline prerequisites](docs/verification.md) available, run `bash scripts/verify_release.sh`. The public checks run without the historical checkout. The [review packet](REVIEW_PACKET.md) explains the additional source-backed checks completed for this candidate.

[Contributing](CONTRIBUTING.md) · [MIT](LICENSE) · [Third-party notices](THIRD_PARTY_LICENSES.md)


### Scope and provenance

This standalone release separates the reusable control library and the interactive demonstration from the earlier [robot experiments](https://github.com/hertahikaru15552-collab/roboguard). Historical outcomes come from simulation. The interactive two-link example uses its own model and parameters. The implementation, experiment analysis and presentation were developed with Codex assistance. The results describe the tested settings only.
