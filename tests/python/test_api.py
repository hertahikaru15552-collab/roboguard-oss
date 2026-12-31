"""Public adapter contracts, including behavior across rejected packets."""
import gc

import numpy as np
import pytest
import yaml

import roboguard as rg


def send(guard, tick, *, seq=None, **options):
    number = tick if seq is None else seq
    return guard.step([20], [0], [0], now=tick / 1000, issued=number / 1000,
                      seq=number, **options)


def test_startup_and_packet_loss_recovery():
    guard = rg.Guardrail(1, tau_max=4)
    assert send(guard, 0).state == rg.FsmState.IDLE
    first = send(guard, 1)
    assert first.tau.tolist() == [1] and first.drive_enable
    assert not first.tau.flags.writeable
    for tick in range(2, 8):
        assert send(guard, tick).tau[0] <= 4
    replay = send(guard, 8, seq=3)
    assert replay.flags & int(rg.FaultFlags.STALE_PACKET)
    assert replay.output.accepted_seq == 7
    assert replay.age_ms == pytest.approx(1)
    for tick in range(9, 63):
        sample = guard.step(None, [0], [0], now=tick / 1000)
        if tick == 20:
            assert sample.state == rg.FsmState.DEGRADED
    assert sample.state == rg.FsmState.SAFE_DAMPING
    assert send(guard, 63).output.sequence_gap == 55
    for tick in range(64, 70):
        decision = send(guard, tick)
    assert decision.state == rg.FsmState.ACTIVE
    assert first.tau[0] == 1  # Step results remain owned by their original snapshot.


def test_explicit_bad_clock_latches_until_recovery_and_new_reset_edge():
    guard = rg.Guardrail(1)
    send(guard, 0)
    stopped = send(guard, 1, dt=0.002)
    assert stopped.state == rg.FsmState.ESTOP
    assert stopped.flags & int(rg.FaultFlags.INVALID_TIME)
    for tick in range(2, 9):
        assert not send(guard, tick, reset=tick < 7).drive_enable
    assert send(guard, 9, reset=True).state == rg.FsmState.IDLE
    assert send(guard, 10).drive_enable


def test_nonfinite_feedback_reaches_native_fault_handler():
    guard = rg.Guardrail(1)
    send(guard, 0)
    out = guard.step([1], [float("nan")], [0], seq=1, issued=0.001, now=0.001)
    assert out.state == rg.FsmState.ESTOP and out.tau[0] == 0
    assert out.flags & int(rg.FaultFlags.NONFINITE)


def test_low_level_numpy_views_are_borrowed_and_anchored():
    pipeline = rg.GuardrailPipeline(rg.GuardrailConfig(2))
    sample, output = rg.GuardrailInput(), rg.GuardrailOutput()
    sample.enable = sample.has_command = True
    sample.dt = 0.001
    commands = sample.tau_cmd
    commands[:2] = [10, -10]
    assert np.shares_memory(commands, sample.tau_cmd)
    view = output.tau_safe_view
    for tick in range(3):
        sample.t_now = sample.t_issue = tick / 1000
        sample.seq_id = tick
        pipeline.step_into(sample, output)
        assert view[:2].tolist() == [tick, -tick]
    del output, sample
    gc.collect()
    assert view[:2].tolist() == [2, -2]
    assert commands[:2].tolist() == [10, -10]


def test_soft_rows_and_diagonal_dynamics():
    guard = rg.Guardrail(2)
    guard.step([4, 4], [0, 0], [0, 0], now=0.0, issued=0.0, seq=0)
    result = guard.step(
        [4, 4], [0.99, 0.99], [2, 2], now=0.001, issued=0.001, seq=1,
        inertia=[1, 1], bias=[0, 0], barriers=([[1, 1]], [-4]),
    )
    assert result.output.qp_converged
    assert result.flags & int(rg.FaultFlags.BARRIER_RELAXED)
    assert np.allclose(result.tau, [-1, -1])


def test_yaml_text_path_and_export(tmp_path):
    text = "dof: 2\ntau_max: [0.1, 0.2]\nsoft_ms: 5\nhard_ms: 25\n"
    path = tmp_path / "test.yaml"
    path.write_text(text)
    for source in (text, str(path), path):
        guard = rg.from_yaml(source)
        for tick in range(2):
            out = guard.step([10, -4], [0, 0], [0, 0], now=tick / 1000,
                             issued=tick / 1000, seq=tick)
        assert out.tau.tolist() == [0.1, -0.2]
        with pytest.raises(ValueError):
            guard.export(tmp_path / "frames.txt")
        guard.export(tmp_path / "frames.npy")
        data = np.load(tmp_path / "frames.npy", allow_pickle=False)
        assert data.shape == (2,) and data["qp_converged"][-1]
        assert guard.drain_telemetry() == []


def test_telemetry_drop_is_observable():
    guard = rg.Guardrail(1)
    for tick in range(300):
        send(guard, tick)
    assert guard.dropped == 44
    frames = guard.drain_telemetry()
    assert len(frames) == 256
    assert frames[-1].output.accepted_seq == 255


@pytest.mark.parametrize("configuration", [
    "dof: 0", "dof: 33", "dof: true", "dof: 1.5", "dof: 2\ntau_max: [1]",
    "dof: 2\ntau_max: [-1, 4]", "dof: 1\nalpha2: 0", "dof: 1\nhocbf: 2",
    "dof: 1\nsoft_ms: 20\nhard_ms: 10", "dof: 1\nsoft_ms: .nan",
    "dof: 1\nrecovery_ticks: 0", "dof: 1\nq_max: -5", "dof: 2\ntua_max: 1",
    "dof: 2\ndof: 3", "dof: !!python/tuple [1]", "[]\n", "",
])
def test_invalid_config_is_rejected(configuration):
    with pytest.raises((ValueError, yaml.YAMLError)):
        rg.from_yaml(configuration)


@pytest.mark.parametrize("kwargs", [
    {"seq": -1}, {"seq": 2**64}, {"seq": None}, {"issued": None},
    {"inertia": [1]}, {"bias": [0]}, {"barriers": ([[1, 2]], [0])},
    {"barriers": (np.zeros((17, 1)), np.zeros(17))}, {"tau": []},
    {"q": [[0]]}, {"dq": ["0"]}, {"tau": None},
])
def test_rejected_python_shapes_do_not_advance_clock(kwargs):
    guard = rg.Guardrail(1)
    params = dict(tau=[1], q=[0], dq=[0], now=0, seq=0, issued=0)
    with pytest.raises(ValueError):
        guard.step(**{**params, **kwargs})
    assert send(guard, 0).state == rg.FsmState.IDLE
    assert send(guard, 1).state == rg.FsmState.ACTIVE


def test_case_insensitive_export_keeps_exact_filename(tmp_path):
    for suffix in (".CSV", ".cSv", ".NPY", ".NpY"):
        guard = rg.Guardrail(1)
        send(guard, 0)
        send(guard, 1)
        target = tmp_path / ("frames" + suffix)
        guard.export(target)
        assert target.is_file()
        assert not target.with_name(target.name + ".npy").exists()
        if suffix.lower() == ".npy":
            frames = np.load(target, allow_pickle=False)
        else:
            frames = np.genfromtxt(target, delimiter=",", names=True, dtype=None, encoding="utf8")
        assert frames.shape == (2,)
        assert frames["tau_safe_0_Nm"][-1] == 1.0
        assert guard.drain_telemetry() == []
