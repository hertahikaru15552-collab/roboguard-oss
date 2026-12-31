"""Check the committed snapshots and exercise the quickstarts as written."""
from __future__ import annotations

import base64
from collections import Counter
from contextlib import redirect_stdout
import csv
from hashlib import sha256
from io import StringIO
import json
from pathlib import Path
import re
from statistics import median

import yaml

ROOT = Path(__file__).resolve().parents[1]
EVIDENCE = ROOT / "docs" / "evidence"


def read(name):
    return json.loads((EVIDENCE / name).read_bytes())


def table(name):
    with (EVIDENCE / name).open(encoding="utf8", newline="") as stream:
        return list(csv.DictReader(stream))


def check_original_claims():
    files = read("provenance.json")["source_sha256"]
    assert all(len(value) == 64 for value in files.values())
    inventory = read("reference-check.json")
    assert inventory["initial_sha256"] == inventory["sha256"]
    assert inventory["added"] == inventory["modified"] == inventory["removed"] == 0
    assert inventory["entries"] == sum(inventory[key] for key in ("directories", "files", "symlinks"))
    parity = read("parity.json")
    assert parity["frames"] == 3072 and parity["axis_samples"] == 41984
    for pair in ("native_vs_original", "native_vs_wasm"):
        assert parity[pair]["max_abs_error"] == parity[pair]["max_torque_error_Nm"] == 0
    assert len(parity["original_output_sha256"]) == 64
    assert len(table("archive.csv")) == 352
    trials = table("archive.csv")
    expected = {
        "UR5e": Counter(PASS=11, DEGRADED_SAFE=8, FAIL_SINGULARITY=5, FAIL_CONTACT_LOSS=2),
        "Go2": Counter(PASS=14, DEGRADED_SAFE=12, FALL=4, TRACKING_LOSS=2),
        "G1": Counter(PASS=12, DEGRADED_SAFE=14, FALL=4),
    }
    for model, outcomes in expected.items():
        assert Counter(row["label"] for row in trials
                       if row["model"] == model and row["mode"] == "V2") == outcomes
    target = next(row for row in trials if row["trial"] == "landing_d00_blackout_200ms_roboguard_v2")
    assert float(target["event_start_s"]) == 14.38
    assert round(float(target["event_end_exclusive_s"]), 3) == 14.78
    assert round(float(target["D_rel_p3"]), 3) == 1.168


def check_paired_claims():
    """Recompute the per-case reductions independently of the archive writer."""
    recorded = read("paired.json")
    records = table("archive.csv")
    javascript = (ROOT / "playground/assets/archive.js").read_text(encoding="utf8")
    web = json.loads(javascript.split("globalThis.RoboGuardArchive = ")[1].strip().removesuffix(";"))
    assert web["paired"] == recorded
    guides = [(ROOT / name).read_text(encoding="utf8") for name in ("README.md", "README_CN.md")]
    expected = {
        "UR5e": (26, 31289, 8000, 73, [12, 0], 4),
        "Go2": (32, 21480, 3400, 84, [4, 4], 12),
        "G1": (30, 45967, 40160, 16, [4, 4], 14),
    }
    for model, (pairs, before, after, decrease, hazards, moved) in expected.items():
        groups = [
            {(row["task"], row["condition"]): row for row in records
             if row["model"] == model and row["mode"] == mode} for mode in ("Raw", "V2")
        ]
        raw, filtered = groups
        assert raw.keys() == filtered.keys() and len(raw) == pairs
        peaks = [[float(mode[key]["peak_slew_Nm_s"]) for key in sorted(raw)] for mode in groups]
        # Form the ratio at each matched condition before aggregating.
        rates = [(left - right) / left * 100 for left, right in zip(*peaks)]
        result = recorded[model]
        assert result["pairs"] == pairs
        assert result["peak_medians"] == [median(values) for values in peaks]
        assert list(map(round, result["peak_medians"])) == [before, after]
        assert abs(result["paired_reduction_pct"] - median(rates)) < 1e-12
        assert round(median(rates)) == decrease
        counts = [Counter(row["label"] for row in mode.values()) for mode in groups]
        labels = ["FAIL_LIMIT_HIT", "FAIL_TORQUE_SPIKE"] if model == "UR5e" else ["FALL"]
        assert result["hazard_breakdown"] == {label: [tally[label] for tally in counts] for label in labels}
        assert [sum(tally[label] for label in labels) for tally in counts] == result["hazard_counts"] == hazards
        shifted = [key for key in raw if raw[key]["label"] == "PASS" and
                   filtered[key]["label"] == "DEGRADED_SAFE"]
        assert len(shifted) == result["pass_to_degraded"] == moved
        if model != "UR5e":
            assert moved == counts[1]["DEGRADED_SAFE"]
            assert all(not filtered[key]["fall_s"] for key in shifted)
        for guide in guides:
            assert f"{before:,} → {after:,}" in guide
            assert f"**{decrease}%**" in guide
            assert f"{hazards[0]} → {hazards[1]}" in guide
            assert "DEGRADED_SAFE" in guide and "66.97× → 3.51×" in guide
            assert re.search(r"!\[.+?\]\(media/delayed-arm\.svg\)", guide)
        if model == "Go2":
            maxima = [max(mode.values(), key=lambda row: float(row["D_rel_p3"])) for mode in groups]
            assert result["max_D3"] == [float(row["D_rel_p3"]) for row in maxima]
            assert [round(value, 2) for value in result["max_D3"]] == [66.97, 3.51]
            assert [row["condition"] for row in maxima] == result["max_D3_cases"] == ["extreme", "delay_16"]
    assert recorded["UR5e"]["hazard_breakdown"] == {
        "FAIL_TORQUE_SPIKE": [10, 0], "FAIL_LIMIT_HIT": [2, 0],
    }


def check_timings():
    measurements = table("bench-release.csv")
    assert len(measurements) == 135
    for row in measurements:
        assert row["steps"] == "100000"
    repeats = table("bench-media.csv")
    assert len(repeats) == 135
    repeated_peaks = [float(row["p99_us"]) for row in repeats
                      if row["dof"] == "29" and row["barriers"] == "16"]
    assert len(repeated_peaks) == 15 and sum(value > 20 for value in repeated_peaks) == 5
    assert max(repeated_peaks) == 22.714
    for rows, expected in [(0, [0.867, 1.126, 5.406]), (8, [1.898, 8.355, 25.791]),
                           (16, [3.166, 19.547, 57.061])]:
        group = [row for row in measurements if row["dof"] == "29" and row["barriers"] == str(rows)]
        assert [int(row["batch"]) for row in group] == list(range(1, 16))
        assert [median(float(row[key]) for row in group)
                for key in ("p50_us", "p99_us", "p99_9_us")] == expected
        if rows == 16:
            times = [float(row["p99_us"]) for row in group]
            assert min(times) == 19.140 and max(times) == 19.947
            assert sum(time < 20 for time in times) == 15
            earlier = [float(row["p99_us"]) for row in table("bench-rc1.csv")
                       if row["dof"] == "29" and row["barriers"] == "16"]
            assert len(earlier) == 15 and sum(time >= 20 for time in earlier) == 2
            assert all(int(row["relaxed_frames"]) == 99294 for row in group)


def check_revision():
    """Guard the reviewed RC2 binary and portable file against stale snapshots."""
    record = read("rc2.json")
    current, previous = record["rc2"], record["rc1"]
    assert current["version"] == read("distribution.json")["version"] == "1.0.0rc2"
    for key in ("core", "portable"):
        assert current[f"{key}_bytes"] < previous[f"{key}_bytes"]
    script = (ROOT / "playground/assets/roboguard.js").read_text(encoding="ascii")
    binary = base64.b64decode(re.search(r'RoboGuardBinary = "([^"]+)"', script)[1], validate=True)
    assert binary.startswith(b"\x00asm") and len(binary) == current["core_bytes"]
    assert sha256(binary).hexdigest() == current["core_sha256"] == read("parity.json")["wasm_sha256"]
    portable = (ROOT / "media/RoboGuard.html").read_bytes()
    assert len(portable) == current["portable_bytes"]
    assert sha256(portable).hexdigest() == current["portable_sha256"]
    assert script.encode("ascii") in portable
    assert current["ctest_per_build"] - previous["ctest_per_build"] == 4
    assert current["pytest"] - previous["pytest"] == 1
    for mode in ("Release", "Debug"):
        log = (EVIDENCE / f"ctest-{mode}.txt").read_text()
        assert f"0 tests failed out of {current['ctest_per_build']}" in log
        assert "validation=valid+invalid new_calls=0 malloc_family_calls=0" in log
    assert f"{current['pytest']} passed" in (EVIDENCE / "pytest.txt").read_text()
    assert record["reference_baselines"]["rc2_sha256"] == read("reference-check.json")["sha256"]
    assert record["binaryen_validation_with_eh_disabled"]["rc2"] == "passed"
    assert not any("unwind" in member for member in record["linker_archive_inputs"])


def check_media():
    for filename, entry in read("media.json").items():
        data = (ROOT / "media" / filename).read_bytes()
        assert sha256(data).hexdigest() == entry["sha256"], f"media checksum: {filename}"
    browser = read("browser.json")["results"]
    assert len(browser) == 6 and {item["protocol"] for item in browser} == {"file", "loopback"}
    assert all(item["errorsAndWarnings"] == item["externalRequests"] == 0 for item in browser)
    standalone = read("browser.json")["standalone"]
    assert len(standalone) == 2
    assert all(item["localRequests"] == 1 and not item["externalRequests"] and
               not item["errorsAndWarnings"] for item in standalone)
    assert all(item["minimumObservedWasmStepsPerChange"] >= 1500 for item in browser + standalone)
    for run in browser + standalone:
        assert run["jointStopAndEstopBadge"] and run["faultRemovalPreservesTime"]
        assert run["generatedHocbf"] == [True, False] and run["generatorColumns"] == 2
        assert run["cautionStates"] == ["E-stop", "No travel"] and run["recomputeTests"] == 11


def check_guides():
    snippets = []
    for name in ("README.md", "README_CN.md", "docs/integration.md"):
        source = (ROOT / name).read_text(encoding="utf8")
        for code in re.findall(r"`{3}python\n(.*?)\n`{3}", source, flags=re.S):
            namespace = {}
            with redirect_stdout(StringIO()):
                exec(compile(code, name, "exec"), namespace)
            if name.startswith("README"):
                snippets.append(code)
                assert len(code.splitlines()) == 5 and namespace["out"].drive_enable
                for value in ["19.547", "57.061", "22.714", "1.769", "2.108", "1.168"]:
                    assert value in source
    assert len(snippets) == 2 and len(set(snippets)) == 1


def check_workflows():
    # BaseLoader preserves the literal YAML key "on" (YAML 1.1 parses it as True).
    def workflow(filename):
        source = (ROOT / ".github" / "workflows" / filename).read_text(encoding="utf8")
        return yaml.load(source, Loader=yaml.BaseLoader)

    ci = workflow("ci.yml")
    assert ci["permissions"] == {"contents": "read"}
    assert set(ci["jobs"]) == {"linux-release", "client", "python-cross-platform"}
    platforms = {"ubuntu-24.04", "macos-latest", "windows-latest"}
    for job in ("client", "python-cross-platform"):
        assert set(ci["jobs"][job]["strategy"]["matrix"]["os"]) == platforms
    client = "\n".join(step.get("run", "") for step in ci["jobs"]["client"]["steps"])
    assert '-DROBOGUARD_SOURCE:PATH="${{ github.workspace }}"' in client
    cross = "\n".join(step.get("run", "") for step in ci["jobs"]["python-cross-platform"]["steps"])
    assert "python -m pip install '.[test]'" in cross and "python -m pytest" in cross
    for example in (ROOT / "examples").glob("0*.py"):
        assert f"python examples/{example.name}" in cross

    pages = workflow("pages.yml")
    assert set(pages["on"]) == {"workflow_dispatch"}
    assert pages["permissions"] == {} and set(pages["jobs"]) == {"package", "deploy"}
    package, deploy = pages["jobs"]["package"], pages["jobs"]["deploy"]
    assert package["permissions"] == {"contents": "read"}
    assert deploy["permissions"] == {"pages": "write", "id-token": "write"}
    assert deploy["needs"] == "package" and deploy["if"] == "github.event_name == 'workflow_dispatch'"
    assert deploy["environment"]["name"] == "github-pages"
    assert len(deploy["steps"]) == 1 and deploy["steps"][0]["uses"].startswith("actions/deploy-pages@")
    assert package["steps"][-1]["uses"].startswith("actions/upload-pages-artifact@")
    assert package["steps"][-1]["with"]["path"] == "${{ runner.temp }}/roboguard-site"
    assert package["steps"][0]["with"]["persist-credentials"] == "false"
    staged = read("pages-local.json")
    assert staged["trigger"] == ["workflow_dispatch"] and not staged["remote_execution"]
    assert staged["jobs"] == {key: job["permissions"] for key, job in pages["jobs"].items()}
    for relative, expected in staged["local_staging_sha256"].items():
        source = ROOT / "playground" / relative
        if not source.is_file():
            source = ROOT / relative
        assert sha256(source.read_bytes()).hexdigest() == expected, relative
    commands = "\n".join(step.get("run", "") for step in package["steps"])
    for required in ("playground/.", "LICENSE", "THIRD_PARTY_LICENSES.md", "notices"):
        assert required in commands


if __name__ == "__main__":
    check_original_claims()
    check_paired_claims()
    check_workflows()
    check_timings()
    check_revision()
    check_media()
    check_guides()
    print("Snapshot, 88 paired conditions, CI and manual Pages permissions, both quickstarts passed.")
