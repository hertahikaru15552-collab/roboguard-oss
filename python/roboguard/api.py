"""A small adapter for SI-unit control loops. Timestamps share one monotonic clock."""
from __future__ import annotations

from dataclasses import dataclass
from math import isfinite
from numbers import Integral, Real
from pathlib import Path

import numpy as np
import yaml

from ._native import (
    FsmState, GuardrailConfig, GuardrailInput, GuardrailOutput, GuardrailPipeline,
    kMaxBarriers, kMaxDof,
)
from .telemetry import export_telemetry


@dataclass(frozen=True, slots=True)
class Decision:
    """An owned snapshot. Honor drive_enable separately from the torque vector."""

    tau: np.ndarray
    state: FsmState
    drive_enable: bool
    age_ms: float
    flags: int
    output: GuardrailOutput


def _vector(name, values, dof, *, uniform=False):
    data = np.asarray(values)
    if data.dtype.kind not in "fiu":
        raise ValueError(f"{name} must contain real numbers")
    if uniform and data.ndim == 0:
        return np.full(dof, data.item(), dtype=np.float64)
    if data.shape != (dof,):
        raise ValueError(f"{name} must contain exactly {dof} values")
    return data.astype(np.float64, copy=False)


def _seconds(name, milliseconds):
    if isinstance(milliseconds, bool) or not isinstance(milliseconds, Real):
        raise ValueError(f"{name} must be numeric")
    return milliseconds / 1000.0


class Guardrail:
    """Stateful 1–32 axis guard. Defaults are synthetic and enable HOCBF.

    Angle, speed, torque, slew and inertia are in rad, rad/s, N·m, N·m/s and
    kg·m². Each axis setting accepts a scalar or exactly dof values. The
    default soft limits start 12.5% inside the travel interval at each end.
    """

    def __init__(
        self, dof, *, tau_max=40.0, dtau_max=1000.0, q_min=-2.0, q_max=2.0,
        q_soft_min=None, q_soft_max=None, dq_max=8.0, power_max=150.0,
        damping=2.0, inertia=1.0, hocbf=True, alpha1=8.0, alpha2=8.0,
        soft_ms=10.0, hard_ms=50.0, period_ms=1.0, recovery_ticks=3,
        degraded_scale=0.5,
    ):
        if isinstance(dof, bool) or not isinstance(dof, Integral) or not 1 <= dof <= kMaxDof:
            raise ValueError(f"dof must be an integer in 1..{kMaxDof}")
        if not isinstance(hocbf, bool):
            raise ValueError("hocbf must be a boolean")
        if (isinstance(recovery_ticks, bool) or not isinstance(recovery_ticks, Integral)
                or not 1 <= recovery_ticks < 2**32):
            raise ValueError("recovery_ticks must be a positive uint32")
        if isinstance(degraded_scale, bool) or not isinstance(degraded_scale, Real):
            raise ValueError("degraded_scale must be numeric")
        self._dof = int(dof)
        config = GuardrailConfig(self._dof)
        config.hocbf_enabled = hocbf
        config.age_soft = _seconds("soft_ms", soft_ms)
        config.age_hard = _seconds("hard_ms", hard_ms)
        config.nominal_dt = _seconds("period_ms", period_ms)
        config.recovery_ticks = int(recovery_ticks)
        config.degraded_target_scale = degraded_scale
        limits = {
            "tau_max": tau_max, "dtau_max": dtau_max, "dq_max": dq_max,
            "power_max": power_max, "kd": damping, "default_inertia_diag": inertia,
            "q_min": q_min, "q_max": q_max, "hocbf_alpha1": alpha1, "hocbf_alpha2": alpha2,
        }
        for name, values in limits.items():
            getattr(config, name)[:dof] = _vector(name, values, dof, uniform=True)
        lower, upper = config.q_min[:dof], config.q_max[:dof]
        inset = (upper - lower) / 8
        config.q_soft_min[:dof] = (lower + inset if q_soft_min is None else
                                   _vector("q_soft_min", q_soft_min, dof, uniform=True))
        config.q_soft_max[:dof] = (upper - inset if q_soft_max is None else
                                   _vector("q_soft_max", q_soft_max, dof, uniform=True))
        self._pipeline = GuardrailPipeline(config)
        self._period = config.nominal_dt
        self._last_time = None
        self._sample = GuardrailInput()

    @property
    def dof(self):
        return self._dof

    @property
    def dropped(self):
        """Unread frames are preserved. New frames are dropped after 256."""
        return self._pipeline.dropped

    @property
    def state(self):
        return self._pipeline.state

    def step(
        self, tau, q, dq, *, now, issued=None, seq=None, dt=None, enable=True,
        reset=False, estop=False, inertia=None, bias=None, barriers=None,
    ) -> Decision:
        """Evaluate one tick. Times and optional dt are in seconds.

        Use tau=None when no packet arrives. A present packet must carry its
        original issue time and sequence. Never re-stamp a repeated packet.
        Optional barriers=(A, b) adds up to 16 soft rows A @ torque <= b.
        """
        sample, dof = self._sample, self._dof
        sample.q[:dof] = _vector("q", q, dof)
        sample.dq[:dof] = _vector("dq", dq, dof)
        sample.has_command = tau is not None
        if sample.has_command:
            if issued is None or seq is None:
                raise ValueError("a packet requires issued and seq")
            if (isinstance(seq, bool) or not isinstance(seq, Integral)
                    or not 0 <= seq < 2**64):
                raise ValueError("seq must be a uint64")
            sample.tau_cmd[:dof] = _vector("tau", tau, dof)
            sample.t_issue, sample.seq_id = float(issued), int(seq)
        elif issued is not None or seq is not None:
            raise ValueError("omit issued and seq when tau is None")

        sample.has_dynamics = inertia is not None
        if (inertia is None) != (bias is None):
            raise ValueError("supply inertia and bias together")
        if sample.has_dynamics:
            sample.inertia_diag[:dof] = _vector("inertia", inertia, dof)
            sample.bias_torque[:dof] = _vector("bias", bias, dof)
        sample.num_barriers = 0
        if barriers is not None:
            matrix, bounds = (np.asarray(values, dtype=np.float64) for values in barriers)
            if (matrix.ndim != 2 or matrix.shape[1] != dof or matrix.shape[0] > kMaxBarriers
                    or bounds.shape != (matrix.shape[0],)):
                raise ValueError("expected A[m, dof] and b[m], with m <= 16")
            rows = matrix.shape[0]
            sample.barrier_A[:rows, :dof] = matrix
            sample.barrier_b[:rows] = bounds
            sample.num_barriers = rows

        sample.enable, sample.reset, sample.external_estop = enable, reset, estop
        sample.t_now = float(now)
        elapsed = self._period if self._last_time is None else sample.t_now - self._last_time
        sample.dt = float(dt) if dt is not None else elapsed
        output = self._pipeline.step(sample)
        if isfinite(sample.t_now) and (self._last_time is None or sample.t_now > self._last_time):
            self._last_time = sample.t_now
        return Decision(output.tau_safe_view[:dof], output.state, output.drive_enable,
                        1000.0 * output.plan_age, output.fault_flags, output)

    def drain_telemetry(self):
        """Return FIFO snapshots and release their slots for the producer."""
        return self._pipeline.drain_telemetry()

    def export(self, path):
        """Drain pending telemetry to a .csv or .npy file. Use outside the control loop."""
        if Path(path).suffix.lower() not in (".csv", ".npy"):
            raise ValueError("expected .csv or .npy")
        export_telemetry(path, self.drain_telemetry(), self.dof, include_qp=True)


class _UniqueKeys(yaml.SafeLoader):
    """Reject duplicate limits rather than silently taking the last occurrence."""

    def construct_mapping(self, node, deep=False):
        entries = self.construct_pairs(node, deep=deep)
        result = {}
        for key, value in entries:
            if not isinstance(key, str) or key in result:
                raise ValueError(f"invalid or duplicate configuration key: {key!r}")
            result[key] = value
        return result


def from_yaml(source: str | Path) -> Guardrail:
    """Read a flat YAML mapping from a path or YAML text. No object constructors."""
    text = str(source)
    if (isinstance(source, Path) or ("\n" not in text and text.strip()
                                      and (":" not in text or Path(text).is_absolute()))):
        text = Path(source).read_text(encoding="utf-8")
    config = yaml.load(text, Loader=_UniqueKeys)
    if not isinstance(config, dict) or "dof" not in config:
        raise ValueError("expected a YAML mapping with dof")
    try:
        return Guardrail(**config)
    except TypeError as error:
        raise ValueError(f"invalid guard configuration: {error}") from error
