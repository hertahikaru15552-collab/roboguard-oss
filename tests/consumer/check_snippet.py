"""Execute the copied YAML and Python pair with both generated profiles."""
from pathlib import Path
import runpy
import sys

import numpy as np
import yaml

enabled = bool(int(sys.argv[1]))
profile = yaml.safe_load(Path("guard.yaml").read_text())
assert profile == dict(dof=6, tau_max=12.5, dtau_max=750, period_ms=2, q_min=-1.6, q_max=1.6,
                       soft_ms=14, hard_ms=60, alpha1=7.5, alpha2=10, hocbf=enabled)
namespace = runpy.run_path("snippet.py")
guard = namespace["guard"]
assert guard.dof == 6 and namespace["out"].drive_enable
frames = guard.drain_telemetry()
assert len(frames) == 4
for tick, frame in enumerate(frames):
    assert frame.dt == 0.002 and frame.t_now == tick * 0.002
    assert frame.output.accepted_seq == tick and frame.output.plan_age == 0
    assert frame.output.drive_enable == (tick > 0)
    assert frame.output.qp_converged == (enabled and tick > 0)
    np.testing.assert_allclose(frame.output.tau_safe[:6], [1.5 * tick] * 6, atol=1e-12)
# Confirm the negative limit was exported, rather than inheriting the default -2.
out = guard.step([0]*6, [-1.61]*6, [0]*6, now=0.008, issued=0.008, seq=4)
assert not out.drive_enable and out.state.name == "ESTOP"
print(f"Generated YAML + Python: hocbf={int(enabled)} frames=4 and lower limit trip passed")
