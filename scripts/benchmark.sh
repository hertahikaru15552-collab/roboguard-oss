#!/usr/bin/env bash
# One batch, no best-of-N selection. Each executable run includes all three DOFs.
set -euo pipefail
binary=${1:?Pass the path of roboguard_bench}
report=${2:?Pass the output CSV path}
"$binary" --hocbf > "$report"
for rows in 8 16; do
    "$binary" --hocbf-coupled "$rows" | tail -n +2 >> "$report"
done
python3 - "$report" <<'PY'
import csv
import sys
with open(sys.argv[1], encoding="utf-8") as stream:
    measurements = list(csv.DictReader(stream))
expected = [(str(dof), str(rows)) for rows in (0, 8, 16) for dof in (6, 12, 29)]
assert [(row["dof"], row["barriers"]) for row in measurements] == expected
for row in measurements:
    assert row["steps"] == "100000"
    times = [float(row[key]) for key in ("p50_us", "p95_us", "p99_us", "p99_9_us")]
    assert times == sorted(times) and times[0] > 0
print("Release 29 DoF, 16 rows:", measurements[-1])
PY
