# Anatomy of one control tick

RoboGuard sits between a planner and a drive adapter. A packet can be valid when it
leaves the planner and hazardous when it arrives. The adapter therefore supplies
two kinds of information on every local tick.

| Input | Owner | Convention |
| --- | --- | --- |
| `t_now`, `dt`, `q`, `dq` | Local controller | Monotonic seconds, radians, radians per second |
| `t_issue`, `seq_id`, `tau_cmd` | Planner | Original timestamp on the same clock, unsigned 64-bit sequence, N·m |
| `inertia_diag`, `bias_torque` | Dynamics adapter | Positive diagonal inertia in kg·m² and bias in N·m |
| `barrier_A`, `barrier_b` | Model-specific constraint adapter | At most 16 rows, each in consistent physical units |

The [pipeline](../cpp/src/guardrail_pipeline.cpp) validates the profile once at
construction. The controller then calls `step` once per sample. It returns the
new state, current and latched flags, the last accepted request, drive enable,
the projected torque and diagnostic residuals.

```mermaid
flowchart LR
    A[Local sample] --> B{Feedback and clock}
    P[Planner packet] --> W[Watchdog]
    B --> W
    W --> F[State machine]
    F --> T[Select target]
    T --> H[Intersect torque and slew limits]
    H --> S[Minimize soft penalties]
    S --> V{Finite, converged?}
    V -->|yes| U[Send enable and torque]
    V -->|no| E[Latch stop and disable]
    B -->|trip| E
    E --> R[Bounded FIFO]
    U --> R
```

## Packet time and the state machine

The first accepted sequence may be zero. With a valid local clock, a later packet
must have a strictly increasing sequence, a nondecreasing issue time and an issue
time no later than `t_now`. A gap in sequence is recorded. A replay cannot replace
the accepted request or refresh its age. A future packet raises `INVALID_TIME`
and is rejected. A broken **local** time step trips the guard.

For a valid prior packet, plan age is $t_{\rm now}-t_{\rm issue,last}$. At the
first tick, `dt` must match the nominal period. Thereafter it must agree with
the elapsed controller time within the floating-point tolerance in the pipeline.
A consistent but late tick can pass that check. Monitor deadline overruns separately.

```mermaid
stateDiagram-v2
    [*] --> INIT
    INIT --> IDLE: First healthy tick
    IDLE --> ACTIVE: Enabled, fresh and within speed
    ACTIVE --> DEGRADED: Soft age or overspeed
    ACTIVE --> SAFE_DAMPING: Hard age
    DEGRADED --> SAFE_DAMPING: Hard age
    SAFE_DAMPING --> DEGRADED: Clean window
    DEGRADED --> ACTIVE: Clean window
    ACTIVE --> ESTOP: Trip
    ESTOP --> IDLE: Clean window and rising reset
```

Trip priority applies from **every** state. Ordinary disable takes a nonlatched
controller to `IDLE`. A stop never clears on disable alone. A clean recovery tick
has a fresh valid plan with no overspeed, stale packet, invalid time or sequence
gap. The default window is three such ticks. Recovery from damping goes through
two windows, with a counter reset on entry to `DEGRADED`. A held reset signal
cannot clear a later trip. A latched numerical failure is probed again at the
disabled operating point before recovery.

| State | Drive | Target before projection |
| --- | --- | --- |
| INIT, IDLE, ESTOP | Off | Zero command |
| ACTIVE | On | Last accepted torque |
| DEGRADED | On | Scaled accepted torque, optionally reduced slew |
| SAFE_DAMPING | On | $-k_d\dot q$ |

A measured hard-position violation, external stop, monitored trip, missing
required feedback, invalid dynamics or solver failure can disable the output on
the same tick. See the [FSM](../cpp/src/fsm.cpp), [watchdog](../cpp/src/watchdog.cpp)
and [regression cases](../cpp/tests/guardrail_test.cpp).

## Why a second derivative appears

Take the upper gap $h_u=q_{\max}-q$ and lower gap $h_l=q-q_{\min}$. Torque
first appears in their **second** derivatives. For positive gains $a_1,a_2$,
define the first barrier stage and its requested derivative condition as

$$
\psi_1=\dot h+a_1 h,\qquad
\dot\psi_1+a_2\psi_1
=\ddot h+(a_1+a_2)\dot h+a_1a_2h\ \geq\ 0.
$$

Under the local approximation $m\ddot q=\tau-b$ with $m>0$, the two sides give

$$
\tau \leq b+m\left[a_1a_2(q_{\max}-q)-(a_1+a_2)\dot q\right],
$$

$$
\tau \geq b-m\left[a_1a_2(q-q_{\min})+(a_1+a_2)\dot q\right].
$$

For example, take $m=1$, $b=0$, $a_1=a_2=8$, an upper gap of 0.1 rad
and outward speed of 1 rad/s. The upper request is $64(0.1)-16=-9.6$
N·m. A positive torque could satisfy an amplitude cap while the barrier already
requests braking. If that brake torque lies outside the current slew box, the
barrier can relax. The output reports the residual.

The playground plots **$h_u$ in rad**. The native field `hocbf_margin_min`
reports $\min(a_1 h_u-\dot q,a_1 h_l+\dot q)$ in rad/s. `hocbf_slack` is
the remaining torque-bound violation in N·m. Read the three quantities separately.

**What `Fault::HOCBF_ACTIVE` means.** On a successful projection the core sets
this bit only when `hocbf_slack[axis] > 0` on at least one active axis. A
binding barrier with zero slack leaves the bit clear. Use this bit to detect relaxation. Read the configuration to check whether
HOCBF is enabled, and inspect the bounds to determine whether it is limiting torque.
Read `hocbf_margin_min` for the position/velocity state and `hocbf_slack`
for the remaining torque violation after projection. A positive first-stage
margin can coexist with positive slack. A negative margin does not, by itself,
assert this bit. Check drive enable and solver status first, since a disabled
frame can still report a margin without projecting a command.

## Which constraints can bind?

The hard interval for enabled axis $i$ is

$$
[\ell_i,u_i]=[-T_i,T_i]\cap
[\tau_{i,k-1}-s R_i\Delta t,\ \tau_{i,k-1}+s R_i\Delta t].
$$

Here $T_i$ is the torque cap, $R_i$ is the slew cap, and $s$ is the configured
degraded slew scale or one. Floating-point endpoints round inward when needed.
The [scalar solver](../cpp/src/projection_axis.hpp) minimizes a strictly convex
piecewise quadratic on that interval. In the linear-row case, writing the
selected target as $r$, the objective is

$$
\min_{\ell\leq\tau\leq u}
\frac12\sum_i w_i(\tau_i-r_i)^2+
\frac12\sum_j\rho_j\left[\max(0,A_j\tau-b_j)\right]^2 .
$$

Positive weights penalize tracking error and violations. The axis terms include
directional soft position, speed, positive mechanical power and optional HOCBF
bounds. A soft group can limit a signed linear combination or total absolute
power $\sum_i |\dot q_i\tau_i|$. Extra coupled rows are supplied per frame.
The group has its own coordinate in addition to the 16 available rows.

The [coupled solver](../cpp/src/hocbf_qp.cpp) partitions each axis at hinge
breakpoints. With fixed nonnegative row multipliers, each scalar minimum is
analytic. The solver uses a restricted Newton step on those multipliers, a
bracketed line search and periodic coordinate sweeps. It checks the projected
dual residual and returns failure if the iteration budget is exhausted. The
pipeline discards partial results. The [SciPy oracle](../tests/oracles/reference_v2.py)
uses bounded least squares with auxiliary variables to check this independently.

**Limits of the model.** Continuous-time barrier arguments require compatible
initial conditions, feasible inequalities and an adequate plant model. Discrete
sampling, unmodeled contacts, diagonal inertia, delay, actuator saturation and
positive slack all affect those assumptions. A disabled drive can coast or fall.
Disable writes a zero command immediately, outside the nominal slew projection.
The next enable ramps from zero. Retain independent actuator protections.

## Real-time boundary

- No dynamic container grows in `step`. Storage is fixed at 32 axes and 16
  external rows. Construct/configure off the servo thread. On the tested x86-64
  ABI the pipeline occupies 720,896 bytes, including the queue. Reserve adequate
  storage and avoid small real-time stacks.
- The single producer publishes into a 256-slot [FIFO](../cpp/include/roboguard/ring_buffer.hpp).
  A full FIFO preserves unread records, drops the new snapshot and increments
  `dropped()`. Use one consumer and monitor losses. Never block a drive tick on CSV I/O.
- `solve_us` times the projection only. The [benchmark](../cpp/bench/bench.cpp)
  times the complete `step`, including watchdog, state update and telemetry
  publication. Plant simulation, input synthesis and FIFO reads occur outside the timer.
- The no-allocation measurement intercepts C++ allocation operators and selected
  linker-visible C calls on Linux. It uses positive probes before counting. Python
  wrappers, startup, thread scheduling, I/O and browser code have separate costs.
  [Measurements and reproduction](verification.md) describe the tested scope.

[Back to the project](../README.md) · [Adapter guide](integration.md) · [Historical results](evidence.md)
