"""Three independent closed loops, one horizontal two-link arm and a delayed planner.

This synthetic 1 kHz experiment has no MuJoCo dependency. It is separate from
the historical 352-trial matrix. See docs/sandbox.md for the equations.
"""
from __future__ import annotations

import argparse
import csv
import json
from pathlib import Path

import numpy as np

from roboguard import Guardrail
from roboguard.rainflow import rainflow

PERIOD = 0.001
TICKS = 1500
LIMIT = 1.0
SOFTWARE_CAP = 32.0
DRIVE_CAP = 80.0
MODES = ("Raw", "ClampOnly", "RoboGuard")
COLORS = ("#ff746d", "#ffbc58", "#53f2c0")


def dynamics(position, speed):
    """Exact two-axis inertia, Coriolis terms and viscous drag for this model."""
    bend = position[1] - 1.40
    cosine = np.cos(bend)
    coupling = 0.035 + 0.044 * cosine
    mass = np.array([[0.52 + 0.088 * cosine, coupling], [coupling, 0.115]])
    curvature = 0.044 * np.sin(bend)
    shoulder, elbow = speed
    bias = np.array([
        0.7 * shoulder - curvature * (2 * shoulder * elbow + elbow**2),
        0.22 * elbow + curvature * shoulder**2,
    ])
    return mass, bias


def setpoint(tick):
    if tick < 60:
        return np.array([-0.55, 0.15])
    if tick < 850:
        return np.array([0.965, -0.16])
    return np.array([-0.35, 0.25])


def stop_load(position, speed):
    """Compliant stops at ±1 rad. Damp penetration, allow free rebound."""
    penetration = position - np.clip(position, -LIMIT, LIMIT)
    return 260 * penetration + np.where(penetration * speed > 0, 9 * speed, 0)


def simulate(mode, delay_ms):
    """Apply the transport delay to torque packets, keeping feedback local."""
    guard = Guardrail(
        2, tau_max=SOFTWARE_CAP, dtau_max=1400, q_min=-LIMIT, q_max=LIMIT,
        q_soft_min=-0.92, q_soft_max=0.92, dq_max=12, power_max=550,
        damping=8, soft_ms=35, hard_ms=70, alpha1=8, alpha2=8, degraded_scale=0.6,
    ) if mode == "RoboGuard" else None
    position, speed = setpoint(0), np.zeros(2)
    queue = np.zeros((TICKS, 2))
    received = np.zeros(2)
    history = np.zeros((TICKS, 9))
    for tick in range(TICKS):
        target = setpoint(tick)
        mass, bias = dynamics(position, speed)
        acceleration = [300, 135] * (target - position) - [29, 20] * speed
        queue[tick] = mass @ acceleration + bias
        # A 20 ms clean handshake precedes the link delay and the first move.
        sequence = tick if tick < 20 else tick - delay_ms
        arrived = tick < 20 or sequence >= 20
        if arrived:
            received = queue[sequence]
        enabled = True
        if guard is not None:
            stamp = dict(seq=sequence, issued=sequence * PERIOD) if arrived else {}
            decision = guard.step(
                received if arrived else None, position, speed, now=tick * PERIOD,
                dt=PERIOD, inertia=np.diag(mass), bias=bias, **stamp,
            )
            enabled = decision.drive_enable
            command = decision.tau if enabled else np.zeros(2)
            if (tick + 1) % 200 == 0:
                guard.drain_telemetry()
        elif mode == "ClampOnly":
            command = np.clip(received, -SOFTWARE_CAP, SOFTWARE_CAP)
        elif mode == "Raw":
            command = received
        else:
            raise ValueError(mode)
        applied = np.clip(command, -DRIVE_CAP, DRIVE_CAP)
        reaction = stop_load(position, speed)
        history[tick] = (tick * PERIOD, *position, *speed, *applied, reaction[0], enabled)
        # Semi-implicit Euler on the full coupled plant. The guard sees only diag(M).
        speed += PERIOD * np.linalg.solve(mass, applied - bias - reaction)
        position += PERIOD * speed
    return history


def summarize(history):
    torque = history[:, 5:7]
    return {
        "min_shoulder_gap_rad": float(LIMIT - history[:, 1].max()),
        "shoulder_over_limit_ms": int(np.count_nonzero(history[:, 1] > LIMIT)),
        "peak_stop_Nm": float(np.abs(history[:, 7]).max()),
        "peak_slew_Nm_s": float(np.abs(np.diff(torque, axis=0)).max() / PERIOD),
        "damage_p3": sum(cycle.count * cycle.amplitude**3 for channel in torque.T
                         for cycle in rainflow(channel)),
        "drive_ms": int(history[:, 8].sum()),
    }


def plot(path, runs, metrics, delay_ms):
    """Write a standalone, zoomable chart using only the standard library."""
    elements = [
        '<svg xmlns="http://www.w3.org/2000/svg" width="1400" height="860" viewBox="0 0 1400 860">',
        '<title>Delayed arm · shoulder angle and torque</title>',
        '<rect width="1400" height="860" rx="22" fill="#09111b"/>',
        '<style>text{font-family:Inter,Arial,sans-serif;fill:#e8eff9}'
        '.meta{font:17px monospace;fill:#9cafc6}.tick{font:16px monospace;fill:#9cafc6}</style>',
        '<text x="74" y="56" font-size="19" letter-spacing="3" style="fill:#53f2c0">ROBOGUARD / 2R</text>',
        f'<text x="1322" y="56" class="meta" text-anchor="end">1 kHz  /  {delay_ms} ms DELAY  /  1.5 s</text>',
        '<text x="74" y="111" font-size="39" font-weight="700">Can the shoulder brake before the stop?</text>',
    ]
    for index, (mode, color) in enumerate(zip(MODES, COLORS)):
        left = 76 + index * 427
        gap = metrics[mode]["min_shoulder_gap_rad"]
        elements.extend([
            f'<rect x="{left}" y="143" width="26" height="5" rx="2" fill="{color}"/>',
            f'<text x="{left+38}" y="152" font-size="20" font-weight="600">{mode}</text>',
            f'<text x="{left}" y="184" class="meta">Min gap  {gap:+.4f} rad</text>',
        ])

    for column, top, bottom, name, low, high, ticks in [
        (1, 242, 468, "Shoulder position  /  rad", -0.8, 1.4, [-0.5, 0, 0.5, 1]),
        (5, 557, 755, "Applied shoulder torque  /  N·m", -86, 86, [-80, -40, 0, 40, 80]),
    ]:
        if column == 1:
            high = max(high, max(run[:, 1].max() for run in runs.values()) + 0.1)
            low = min(low, min(run[:, 1].min() for run in runs.values()) - 0.1)

        def ordinate(value):
            return bottom - (bottom - top) * (value - low) / (high - low)

        elements.append(f'<text x="76" y="{top-14}" font-size="19" font-weight="600">{name}</text>')
        if column == 1:
            elements.append(f'<rect x="147" y="{top}" width="1173" height="{ordinate(1)-top}" fill="#491f29"/>')
            elements.append(f'<text x="1306" y="{top+21}" font-size="15" text-anchor="end" style="fill:#ffaca8">STOP ZONE</text>')
        for value in ticks:
            height = ordinate(value)
            color = "#fc7e7a" if column == 1 and value == 1 else "#28394a"
            elements.extend([
                f'<path d="M147 {height} H1320" stroke="{color}" stroke-dasharray="5 5"/>',
                f'<text x="126" y="{height+5}" class="tick" text-anchor="end">{value}</text>',
            ])
        for moment in range(0, 1501, 250):
            horizontal = 147 + 1173 * moment / 1500
            elements.append(f'<path d="M{horizontal} {top} V{bottom}" stroke="#213144"/>')
            if column == 5:
                elements.append(f'<text x="{horizontal}" y="785" text-anchor="middle" class="tick">{moment}</text>')
        for mode, color in zip(MODES, COLORS):
            points = " ".join(f"{147+row[0]*782:.2f},{ordinate(row[column]):.2f}" for row in runs[mode])
            elements.append(f'<polyline points="{points}" fill="none" stroke="{color}" stroke-width="3" stroke-linejoin="round"/>')
    elements.append('<text x="76" y="832" class="meta">Synthetic planar simulation · Independent feedback per mode · No MuJoCo data</text>')
    elements.append('<text x="1320" y="832" class="meta" text-anchor="end">Time / ms</text></svg>')
    path.write_text("\n".join(elements) + "\n", encoding="utf-8")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--delay-ms", type=int, default=30)
    parser.add_argument("--output", type=Path, default=Path("out"))
    args = parser.parse_args()
    if not 0 <= args.delay_ms <= 80:
        parser.error("--delay-ms must be in 0..80")
    args.output.mkdir(parents=True, exist_ok=True)
    runs = {mode: simulate(mode, args.delay_ms) for mode in MODES}
    metrics = {mode: summarize(history) for mode, history in runs.items()}
    for mode, row in metrics.items():
        row["D_rel_p3_vs_raw"] = row["damage_p3"] / metrics["Raw"]["damage_p3"]
        print(f"{mode:10} min gap {row['min_shoulder_gap_rad']:+.5f} rad   "
              f"over limit {row['shoulder_over_limit_ms']:3} ms   "
              f"peak stop {row['peak_stop_Nm']:.2f} Nm   D3/Raw {row['D_rel_p3_vs_raw']:.4f}")
    with (args.output / "arm.csv").open("w", newline="", encoding="utf-8") as stream:
        writer = csv.writer(stream)
        writer.writerow(["mode", "time_s", "q1", "q2", "dq1", "dq2", "tau1", "tau2",
                         "shoulder_stop_Nm", "drive_enable"])
        for mode, history in runs.items():
            writer.writerows([mode, *row] for row in history)
    result = {"experiment": "synthetic horizontal 2R", "delay_ms": args.delay_ms, "modes": metrics}
    (args.output / "arm.json").write_text(json.dumps(result, indent=2, allow_nan=False) + "\n")
    plot(args.output / "arm.svg", runs, metrics, args.delay_ms)
    print("Saved", args.output / "arm.svg")


if __name__ == "__main__":
    main()
