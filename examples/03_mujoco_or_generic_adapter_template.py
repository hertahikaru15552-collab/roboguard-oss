"""1 kHz adapter pattern with synthetic packets, a fault test and rainflow analysis.

Replace read_state(), receive() and write_drive() with your controller I/O.
Keep independent motor authorization and emergency handling outside this demo.
"""
from __future__ import annotations

import argparse
from dataclasses import dataclass
import json
from math import sin
from pathlib import Path

import numpy as np

from roboguard import FaultFlags, FsmState, export_telemetry, from_yaml
from roboguard.fatigue import compare


@dataclass(frozen=True)
class Packet:
    sequence: int
    issued: float
    torque: tuple[float, float]


class ExamplePlant:
    """A transparent diagonal plant, replaceable by simulator state and controls."""

    def __init__(self):
        self.position = np.zeros(2)
        self.speed = np.zeros(2)
        self.mass = np.array([0.45, 0.11])

    def read_state(self):
        return self.position, self.speed, self.mass, 0.5 * self.speed

    def write_drive(self, torque, drive_enable):
        applied = torque if drive_enable else np.zeros(2)
        self.speed += 0.001 * (applied - 0.5 * self.speed) / self.mass
        self.position += 0.001 * self.speed


def receive(tick, inject):
    if inject and 340 <= tick < 490:
        return None  # 150 missed deliveries
    sequence = 250 if inject and tick == 550 else tick
    issued = sequence / 1000
    return Packet(sequence, issued, (5.5 * sin(32 * issued), 2.0 * sin(42 * issued)))


def control_tick(guard, plant, now, packet, *, estop=False, reset=False):
    """The controller owns the current time. The planner owns the packet stamp."""
    position, speed, inertia, bias = plant.read_state()
    stamp = {} if packet is None else {"seq": packet.sequence, "issued": packet.issued}
    decision = guard.step(
        None if packet is None else packet.torque, position, speed, now=now,
        dt=0.001, inertia=inertia, bias=bias, estop=estop, reset=reset, **stamp,
    )
    plant.write_drive(decision.tau, decision.drive_enable)
    return decision


def run(output, inject):
    guard = from_yaml(Path(__file__).with_name("guard.yaml"))
    plant = ExamplePlant()
    frames, transitions = [], []
    previous = guard.state
    for tick in range(1000):
        decision = control_tick(
            guard, plant, tick / 1000, receive(tick, inject),
            estop=inject and tick == 700,
            reset=inject and tick == 725,  # Test fixture only. Require explicit authorization in service.
        )
        if decision.state != previous:
            transitions.append((tick, decision.state.name))
            previous = decision.state
        if inject and tick == 550:
            assert decision.flags & int(FaultFlags.STALE_PACKET)
            assert decision.output.accepted_seq == 549
        if inject and 700 <= tick < 725:
            assert not decision.drive_enable and np.all(decision.tau == 0)
        # Drain in batches here. Schedule telemetry outside the hard loop in production.
        if (tick + 1) % 125 == 0:
            frames.extend(guard.drain_telemetry())
    assert not guard.dropped and len(frames) == 1000
    assert guard.state == FsmState.ACTIVE
    if inject:
        assert {"DEGRADED", "SAFE_DAMPING", "ESTOP"} <= {name for _, name in transitions}
    recording = output / ("fault.npy" if inject else "nominal.npy")
    export_telemetry(recording, frames, guard.dof, include_qp=True)
    print(recording.name, " / ".join(f"{tick} ms {name}" for tick, name in transitions))
    return recording


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--output", type=Path, default=Path("out"))
    args = parser.parse_args()
    args.output.mkdir(parents=True, exist_ok=True)
    nominal = run(args.output, False)
    fault = run(args.output, True)
    result = compare(fault, nominal, [8, 6])
    (args.output / "rainflow.json").write_text(json.dumps(result, indent=2, allow_nan=False) + "\n")
    print("Command spectrum vs nominal guarded loop, enabled segments only")
    print("D_rel", result["case"]["machine"]["D_rel"])
    print("Enabled seconds", result["case"]["enabled_seconds"], "/", result["baseline"]["enabled_seconds"])


if __name__ == "__main__":
    main()
