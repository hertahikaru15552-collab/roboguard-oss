# The live two-link experiment

[Open the local lab](../playground/index.html) · [Python experiment](../examples/02_delayed_arm_rescue.py) · [Browser plant](../playground/physics.js)

This experiment isolates the effect of command delay. Its parameters are
synthetic. Neither the geometry nor the resulting loads describe a named
commercial robot. The historical MuJoCo archive has a [separate protocol](evidence.md).

## One problem, three feedback loops

Each controller drives its own copy of a horizontal arm. All three copies
start at $q=(-0.55,0.15)$ rad and zero velocity. The target moves to
$(0.965,-0.16)$ at 60 ms and to $(-0.35,0.25)$ at 850 ms. The 1,500
pre-integration samples cover $[0,1.5)$ s at 1 kHz. The simulation integrates
velocity and then position with semi-implicit Euler.

Define $\theta=q_2-1.40$, $c=\cos\theta$, $k=0.044\sin\theta$ and
$v=\dot q$. The full plant uses

$$
M=\begin{bmatrix}0.52+0.088c&0.035+0.044c\\0.035+0.044c&0.115\end{bmatrix},
\quad
b=\begin{bmatrix}0.7v_1-k(2v_1v_2+v_2^2)\\0.22v_2+kv_1^2\end{bmatrix}.
$$

The planner computes $M(K_p(q^*-q)-K_d v)+b$ at packet **issue** time,
with diagonal gains $(300,135)$ and $(29,20)$. Delivery is delayed after
20 fresh initialization ticks. An outage drops arrivals. Replay reuses the
original timestamp and sequence. Baselines hold the last delivered torque
during a gap and accept old packets. The guard can reject them.

| Mode | Before the common drive |
| --- | --- |
| Raw | Pass the delivered request through |
| ClampOnly | Clip each axis to ±32 N·m |
| RoboGuard | Use the local state, diagonal of $M$, bias $b$, 32 N·m torque cap, 1,400 N·m/s slew cap and optional HOCBF |

All three drives saturate at ±80 N·m. Let $d=q-\operatorname{clip}(q,-1,1)$.
The compliant stop contributes $260d$ and another $9v$ wherever $dv>0$,
componentwise. This allows visible penetration before rebound. The actual
acceleration solves $M\ddot q=\tau_{\rm drive}-b-\tau_{\rm stop}$. The
guard's diagonal model excludes the stop reaction. The display rotates the
base by 1.12 rad and draws the second link at relative angle $\theta$.

## How to read the screen

| Element | Meaning |
| --- | --- |
| Hatched red sector | Travel past the upper shoulder limit, $q_1>1$ rad |
| Colored arc | Signed angular gap from the current shoulder position to the upper stop |
| Amber arc | Estimate $M_{11}\max(v_1,0)^2/(2T)$, drawn up to 1.55 rad. The numerical readout is uncapped. This illustration ignores slew, coupling, drag and bias. |
| Point trail | Recent gripper positions computed from each arm’s actual joint history |
| Min. gap / stop load | Minimum $1-q_1$ and maximum absolute shoulder stop reaction over the whole trial |
| Pulse peak slew | Largest absolute change in either applied torque divided by 1 ms, including disable transitions |
| Amber load ratio | E-stop, no shoulder travel or more than five fewer enabled milliseconds than the selected baseline. Inspect the enabled times before comparing loads. |
| State and age | Current controller tick. A stale packet cannot refresh the guard’s last accepted issue time. |
| Dots on charts | Current samples on top of full-trial forecasts. Colors identify controllers, including when both succeed or fail. |

The guard uses soft position bounds at ±0.92 rad, speed threshold 12 rad/s,
power cap 550 W, damping gain 8, both HOCBF gains 8 s⁻¹ and degraded request
scale 0.6. Soft/hard timeouts are 35/70 ms. At 80 ms the guard can remain in
damping without moving. A small load in that case does not imply task success.

Changing a control computes a fresh forecast, then re-integrates playback
from the initial state. A separate WebAssembly instance owns the guard.
Every advancing control tick calls the compiled pipeline. Scrubbing backward
resets the state and integrates to the selected tick. There is no motion file.
Rendering can slow down with the browser. The 1 kHz label is the simulated
sample rate.

| Preset | Delay | Input |
| --- | ---: | --- |
| Joint limit | 30 ms | Two target changes |
| Packet loss | 12 ms | No arrivals on [210, 360) ms, then packet 100 is replayed on [380, 425) ms |
| Torque spikes | 18 ms | Add a ±30 N·m square wave to the planner’s first axis on [200, 1080) ms. Sign flips every 32 ms. |

Disconnect and replay independently toggle their scheduled events for the
entire trial. Enabling an event seeks to its onset during playback or a diagnostic
tick when paused. Clearing it preserves the current position. Switching presets restores their defaults. Disabling HOCBF
keeps the watchdog, hard box and ordinary soft penalties in place.

## Load proxy and reproducibility

For each axis, rainflow count reversals on the full applied torque record,
including cutoffs and residual half cycles. Sum $n(\mathrm{range}/2)^3$ over
both axes. The live ratio divides the guard’s total by the selected baseline’s
total in the same scenario. A zero denominator is undefined. This proxy has
no material S–N curve, geometry, mean-stress correction or service-life model.

At 30 ms with HOCBF off, the guarded shoulder spends 124 ms over the limit.
The E-stop leaves just 363 ms enabled versus 1,500 ms for ClampOnly.
The screen keeps the measured 0.262× in amber. At 80 ms with the barrier
enabled, 0.000× accompanies no movement. Neither result demonstrates a fatigue
reduction at equivalent work.

The Python example reports each controller relative to **Raw**. For the
default screen, divide the Python RoboGuard and ClampOnly damage sums to get
0.405× after rounding. The independent [cross-check](../tests/physics.mjs)
compares all 4,500 frames and verifies seek/replay, torque bounds and finite
states for three presets × two HOCBF settings × 81 integer delays.

![Shoulder position and torque at 30 ms delay](../media/delayed-arm.svg)
