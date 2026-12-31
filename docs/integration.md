# Integrating a torque loop

[Python quickstart](../examples/01_quickstart_5lines.py) · [Adapter template](../examples/03_mujoco_or_generic_adapter_template.py) · [C++ client](../tests/consumer/main.cpp)

## Choose an API

| API | Typical use | Storage contract |
| --- | --- | --- |
| `roboguard.Guardrail` | Scripting, simulation, control prototyping | Checks shapes, owns the input object, returns a decision snapshot |
| `roboguard.GuardrailPipeline` in Python | Explicit array layout and low-level flags | Configuration and input array properties are NumPy views. `step_into` overwrites a caller-owned output. |
| `roboguard::GuardrailPipeline` | C++ servo thread | Fixed capacity, value result, no exceptions from `step`, single producer |

### Packet and drive contract

Construct one pipeline per independent controller. Use the same joint order,
coordinate convention and unit system on the input and output. Each tick follows the same sequence.

1. Sample current position and speed. Read local controller time from a monotonic clock.
2. Receive at most one new planner packet. Map its original issue time into the
   controller’s clock domain. A network packet and a loop tick have different sequences.
3. Call the guard once, even on a missing delivery. Submit the resulting enable bit
   and torque command through the drive’s validated interface. De-energization
   behavior is device-specific.
4. Collect snapshots on a separate path. Track missing sequences, rejected packets,
   disabled intervals, slack, task error, FIFO drops and time overruns.
5. Investigate a latched stop before an authorized reset. Never turn a test
   fixture’s automatic reset into a production restart policy.

Never assume a zero torque request holds a gravity-loaded pose. The software
depends on the adapter’s feedback, local watchdogs and independent protection
mechanisms. Commanded torque and torque applied after drive saturation may differ.

## Python profile

```python
from roboguard import from_yaml

guard = from_yaml("examples/guard.yaml")
idle = guard.step([6, -3], [0, 0], [0, 0], now=0.0, issued=0.0, seq=0)
active = guard.step([6, -3], [0, 0], [0, 0], now=0.001, issued=0.001, seq=1)
held = guard.step(None, [0, 0], [0, 0], now=0.002)
print(held.state.name, held.drive_enable, held.age_ms, held.tau)
```

`from_yaml` accepts a path, a `Path` or a flat YAML mapping as text. It uses a
safe loader with duplicate-key checks. Unknown fields, impossible limits and
inconsistent dimensions fail at setup. All axis fields take a scalar or exactly
`dof` values. Defaults are simulation parameters.

| Field | Default | Interpretation |
| --- | --- | --- |
| `dof` | Required | Integer, 1–32 |
| `tau_max`, `dtau_max` | 40, 1000 | Symmetric cap in N·m and slew in N·m/s |
| `q_min`, `q_max` | −2, 2 | Hard travel bounds in rad |
| `q_soft_min`, `q_soft_max` | One eighth of the span inward | Must be strictly ordered inside the hard bounds |
| `dq_max`, `power_max` | 8, 150 | Speed threshold in rad/s and positive mechanical power threshold in W |
| `inertia`, `damping` | 1, 2 | Diagonal inertia fallback in kg·m² and damping gain in N·m·s/rad |
| `hocbf`, `alpha1`, `alpha2` | true, 8, 8 | Enable the barrier and set gains in s⁻¹ |
| `period_ms`, `soft_ms`, `hard_ms` | 1, 10, 50 | Nominal tick and two timeouts in milliseconds |
| `recovery_ticks`, `degraded_scale` | 3, 0.5 | Clean window length and degraded request multiplier |

The low-level C++ and pybind11 `GuardrailConfig` defaults keep HOCBF **off**.
The high-level Python adapter and six-argument `uniform_config` enable it.
The extended overload accepts an explicit `hocbf` setting. In the low-level
configuration `nominal_dt`, `age_soft` and `age_hard` are all **seconds**.

### Dynamic inputs and outputs

`step(tau, q, dq, *, now, issued=None, seq=None, dt=None, enable=True, reset=False, estop=False, inertia=None, bias=None, barriers=None)`

- Present torque requires `issued` and `seq`. Missing delivery takes `tau=None`
  with both stamp arguments omitted. Supply explicit `dt` to cross-check a
  separately measured period. Otherwise the adapter uses the local timestamp
  difference, with the nominal period on the first call.
- Send `inertia` and `bias` together as per-tick axis vectors, or omit both to
  use the fallback inertia and zero bias. `barriers=(matrix, bounds)` takes a
  matrix of shape `(rows, dof)` and a vector of shape `(rows,)`.
- `Decision.tau` is a read-only active-axis view backed by an owned output.
  `state`, `drive_enable`, `age_ms` and `flags` cover the common control path.
  `output` exposes all diagnostics, including `accepted_seq`, `latched_flags`,
  `qp_converged` and `barrier_slack`. A non-QP projection can succeed with
  `qp_converged=False`. Interpret it alongside the configured algorithm.
- Type and shape errors raise Python exceptions. Nonfinite numeric feedback
  reaches the C++ fault checks. An adapter must handle both paths.
- The high-level defaults do not monitor measured torque, temperature or tilt.
  Configure those optional channels with the low-level API and provide their
  presence flags on every tick if enabled.

### Interpret the barrier diagnostics

`Fault::HOCBF_ACTIVE` is the historical flag name. The bit is set only when
at least one `hocbf_slack[axis] > 0` after projection. A zero-slack barrier
can limit the command with the bit clear. For each enabled, solved tick read
`hocbf_margin_min` (rad/s) to locate the state relative to the two first-stage
velocity bounds. Then read `hocbf_slack` (N·m) to see how much torque-bound
violation remains. Zero slack alone cannot establish adequate braking room.
For disabled frames, interpret the state and latched flags before the margins.

### Reuse low-level arrays

```python
import roboguard as rg

config = rg.GuardrailConfig(2)
config.hocbf_enabled = True
pipeline = rg.GuardrailPipeline(config)
sample, result = rg.GuardrailInput(), rg.GuardrailOutput()
sample.dt = config.nominal_dt
sample.enable = sample.has_command = True
command, response = sample.tau_cmd[:2], result.tau_safe_view[:2]
for tick in range(5):
    sample.seq_id = tick
    sample.t_now = sample.t_issue = tick * sample.dt
    command[:] = [4, -4]
    pipeline.step_into(sample, result)
    print(result.drive_enable, response)
```

`response` changes every call. Copy it to preserve a sample. Input and config
array views have capacity 32 and `barrier_A` has shape (16, 32). Only the active
prefix is used. The pipeline takes a configuration copy at construction. Python
dispatch and memory management have no hard real-time guarantee.

### Telemetry and load history

Use `guard.drain_telemetry()` to obtain FIFO snapshots, or `guard.export("run.npy")`
to drain and write a structured file. CSV and NPY export accept mixed-case suffixes and preserve the exact filename.
Keep the drain interval below the 256-frame capacity and watch `guard.dropped`.
The [adapter example](../examples/03_mujoco_or_generic_adapter_template.py)
processes 125-frame batches. The [load tool](../python/roboguard/fatigue.py)
splits at disabled frames and timing gaps. Undefined relative loads are JSON
`null`. It analyzes **commands** unless the caller supplies measured torque
channels in the documented schema.

## Link C++ from a second project

The repository includes a self-contained client. Run these commands at the root.

```sh
cmake -S tests/consumer -B out/client -DROBOGUARD_SOURCE:PATH="$PWD"
cmake --build out/client --config Release
./out/client/controller
```

With a single-configuration generator this runs the two-tick limiting check.
To exercise the installed path instead, use a separate build directory and
`-DCMAKE_PREFIX_PATH="$PWD/out/install"` after following the
[install instructions](../README.md). For multi-configuration generators, the
executable may be in a configuration-specific subdirectory.

### Copy a matched profile

The [generator](../playground/index.html#integrate) exports both signed limits
in YAML. The extended C++ overload takes the positive travel magnitude and sets
the soft bounds at ±75% of that value. Its parameter order is

```cpp
auto profile = roboguard::uniform_config(
    6, 12.5, 14, 60, 7.5, 10,   // axes, torque, soft/hard ms, gains
    750, 1.6, 2, true);          // N·m/s, ±rad, period in ms, HOCBF
```

The original six-argument call retains 1,000 N·m/s, ±2 rad, 1 ms and HOCBF on.
`GuardrailConfig::validation_error() const noexcept` returns a static diagnostic
or `nullptr` without allocating. The standard throwing `validate()` maps the
same diagnostic to `std::invalid_argument`. In no-exception builds preflight
before constructing the pipeline. A direct invalid construction aborts. The WASM
bridge rejects bad parameters first and remains available for reconfiguration.

The generated C++ snippet initializes a reusable pipeline and exposes
`control_tick(drive, seq)`. Supply a drive with `write(const roboguard::Axes&)`
and `disable()`. Process only the active prefix. The synthetic example starts
at tick zero with fresh 8 N·m requests and zero feedback. The initial tick
calls `disable()`. In service use current feedback, the original issue time,
a controller clock independent of packet order and explicit delivery/enable
flags. The [C++ driver](../tests/consumer/snippet_driver.cpp) exercises both
HOCBF settings for 20 ticks each. The [Python check](../tests/consumer/check_snippet.py)
verifies the 2 ms period, 1.5 N·m increments and a trip below −1.6 rad.
