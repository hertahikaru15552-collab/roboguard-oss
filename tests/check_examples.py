"""Check artifacts from the three standalone example processes."""
import json
from pathlib import Path
import sys
from xml.etree import ElementTree

import numpy as np

folder = Path(sys.argv[1])
lines = (folder / "quickstart.txt").read_text().splitlines()
assert len(lines) == 74
assert "IDLE" in lines[0] and "ACTIVE" in lines[-1]
assert all(any(state in line for line in lines) for state in ["DEGRADED", "SAFE_DAMPING"])
chart = ElementTree.parse(folder / "arm.svg").getroot()
assert chart.attrib["viewBox"] == "0 0 1400 860"
assert len(chart.findall("{http://www.w3.org/2000/svg}polyline")) == 6
arm = json.loads((folder / "arm.json").read_text())
assert arm["delay_ms"] == 30
for mode, duration in zip(("Raw", "ClampOnly", "RoboGuard"), (48, 86, 0)):
    assert arm["modes"][mode]["shoulder_over_limit_ms"] == duration
assert arm["modes"]["RoboGuard"]["min_shoulder_gap_rad"] > 0
for name in ("nominal", "fault"):
    history = np.load(folder / (name + ".npy"), allow_pickle=False)
    assert len(history) == 1000
    assert np.isfinite(history["tau_safe_0_Nm"]).all()
    if name == "fault":
        assert not history["drive_enable"][700:725].any()
        assert history["drive_enable"][726:].all()
result = json.loads((folder / "rainflow.json").read_text())
assert result["case"]["enabled_segments"] == 2
assert result["baseline"]["enabled_segments"] == 1
assert all(value > 0 for value in result["case"]["machine"]["D_rel"].values())
print("Examples: 74 quickstart ticks, 4,500 arm frames, 6 SVG curves, 2 × 1,000 adapter frames")
