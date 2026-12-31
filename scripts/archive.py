"""Extract an allowlisted evidence table, or verify it without private assets.

This script never imports the historical repository. Reference inputs are read
as data. All writes, when explicitly requested, go to this checkout.
"""
from __future__ import annotations

import argparse
from collections import Counter, defaultdict
import csv
import hashlib
import io
import json
from pathlib import Path
from math import isclose, isfinite
from statistics import median

ROOT = Path(__file__).resolve().parents[1]
EVIDENCE = ROOT / "docs" / "evidence"
ARCHIVE = EVIDENCE / "archive.csv"
BENCH = EVIDENCE / "bench-archive.csv"
BROWSER = ROOT / "playground" / "assets" / "archive.js"
MANIFEST = EVIDENCE / "provenance.json"
MODE = {
    "raw": "Raw", "clamp_only": "ClampOnly", "roboguard": "V1",
    "roboguard_v1": "V1", "roboguard_v2": "V2",
}
MODES = ["Raw", "ClampOnly", "V1", "V2"]
COUNTS = {"UR5e": 26, "Go2": 32, "G1": 30}
STAGES = {"UR5e": "stage3_ur5e", "Go2": "stage4_go2", "G1": "stage7_1_g1"}
FIELDS = [
    "model", "task", "condition", "mode", "label", "fall_s", "enabled_s",
    "peak_slew_Nm_s", "D_rel_p3", "D_rel_p10_3", "tracking_rmse", "force_rmse_N",
    "event_start_s", "event_end_exclusive_s", "trial", "trace_sha256",
]


def sha256(data):
    return hashlib.sha256(data).hexdigest()


def check(condition, message):
    if not condition:
        raise ValueError(message)


def render_table(rows):
    stream = io.StringIO()
    writer = csv.DictWriter(stream, fieldnames=FIELDS, lineterminator="\n")
    writer.writeheader()
    writer.writerows(rows)
    return stream.getvalue().encode()


def trace_path(reference, row):
    stage = STAGES[row["model"]]
    if row["model"] != "G1" and row["mode"] == "V2":
        stage = "stage8_wasm/" + row["model"]
    filename = "trace.npz" if row["model"] == "G1" else "applied.npy"
    return reference / "artifacts" / stage / "runs" / row["trial"] / filename


def extract(reference):
    """Join three official summary tables and two supplemental V2 runs."""
    artifacts = reference / "artifacts"
    sources = {}

    def read(relative):
        data = (artifacts / relative).read_bytes()
        sources["artifacts/" + relative] = sha256(data)
        return data

    output = []
    for model, stage in STAGES.items():
        if model == "G1":
            records = list(csv.DictReader(io.StringIO(read(stage + "/summary.csv").decode())))
        else:
            original = read(stage + "/summary.json")
            additions = json.loads(read(f"stage8_wasm/{model}/results.json"))
            check(additions["source_summary_sha256"] == sha256(original), f"{model} pairing hash")
            records = json.loads(original)["results"] + additions["results"]
        check(len(records) == 4 * COUNTS[model], f"{model} row count")
        paired_seeds = defaultdict(set)
        for record in records:
            trial, mode = record["trial"], record["mode"]
            check(Path(trial).name == trial and ".." not in trial, "unexpected trial key")
            row = {name: record.get(name) for name in ("label", "fall_s", "enabled_s", "force_rmse_N")}
            row.update(model=model, mode=MODE[mode], trial=trial)
            if model == "G1":
                task = record["stage"]
                condition = trial.removeprefix(task + "_").removesuffix("_" + mode)
                row.update(task=task, condition=condition,
                           peak_slew_Nm_s=record["waist_knees_ankles_event_peak_Nm_s"],
                           D_rel_p3=record["D_rel_p3"], D_rel_p10_3=record["D_rel_p10_3"],
                           tracking_rmse=record["joint_rmse_rad"],
                           event_start_s=record["score_start_s"],
                           event_end_exclusive_s=record["score_end_s"])
            else:
                paired_seeds[(record["task"], record["condition"])].add(record["seed"])
                row.update(task=record["task"], condition=record["condition"],
                           peak_slew_Nm_s=record["applied_max_abs_dtau_Nm_s"],
                           D_rel_p3=record["applied_D_rel_p3"],
                           D_rel_p10_3=record["applied_D_rel_p10_3"],
                           tracking_rmse=record["tracking_rmse_mm" if model == "UR5e"
                                                else "velocity_rmse_m_s"])
            trace = trace_path(reference, row)
            row["trace_sha256"] = sha256(trace.read_bytes())
            if model != "G1":
                hashes = json.loads((trace.parent / "complete.json").read_bytes())["sha256"]
                check(row["trace_sha256"] == hashes[trace.name], f"trace mismatch {trial}")
                run = json.loads((trace.parent / "result.json").read_bytes())
                check(run == record, f"per-run result mismatch {trial}")
            else:
                run = json.loads((trace.parent / "run.json").read_bytes())
                check(bool(record["fall_s"]) == (run["fall_tick"] is not None), trial)
                if record["fall_s"]:
                    check(isclose(float(record["fall_s"]), run["fall_tick"] * 0.02), trial)
            output.append(row)
        check(all(len(seeds) == 1 for seeds in paired_seeds.values()), f"{model} seed mismatch")

    benchmark = read("stage6/bench-hocbf.csv")
    log = read("stage9/verify_all.txt").decode()
    allocation = ("hocbf=1 barriers=16 converged_frames=10000 steps=10000 dof=32 "
                  "new_calls=0 malloc_family_calls=0 eigen_malloc_allowed=0")
    check(log.count(allocation) == 2, "expected Debug and Release allocation measurements")
    for relative in [
        "build-Release/libroboguard.a", "build-Debug/libroboguard.a",
        "core/bench/bench.cpp", "core/tests/allocation_test.cpp",
        "adapters/g1_mujoco/analyze.py", "adapters/common/actuator_metrics.py",
        "telemetry/fatigue_metrics.py", "telemetry/rainflow.py", "chaos/runner.py",
    ]:
        sources[relative] = sha256((reference / relative).read_bytes())
    for path in sorted((reference / "core").rglob("*")):
        if path.is_file() and path.suffix in (".cpp", ".hpp"):
            sources[path.relative_to(reference).as_posix()] = sha256(path.read_bytes())
    metadata = {"source_sha256": sources, "historical_allocation_probe": allocation,
                "archive_sha256": sha256(render_table(output)), "benchmark_sha256": sha256(benchmark)}
    return {
        ARCHIVE: render_table(output), BENCH: benchmark,
        MANIFEST: (json.dumps(metadata, indent=2, sort_keys=True) + "\n").encode(),
    }


def verify_loads(reference, records):
    """Recompute pooled rainflow ratios, peaks and enabled times from all traces."""
    import numpy as np
    from roboguard.rainflow import rainflow

    loads = {}
    max_difference = 0.0
    for row in records:
        model, trial = row["model"], row["trial"]
        path = trace_path(reference, row)
        if model == "G1":
            start, end = (round(float(row[key]) * 1000)
                          for key in ("event_start_s", "event_end_exclusive_s"))
            with np.load(path, allow_pickle=False) as data:
                torque = data["tau_applied"][start:end]
                enabled_s = int(data["enabled"].sum()) / 1000
            check(torque.shape == (end - start, 29), trial)
            segments = [torque]
            # Knee, ankle pitch/roll on both sides and waist pitch.
            rate = np.diff(torque[:, [3, 4, 5, 9, 10, 11, 14]], axis=0) * 1000
        else:
            data = np.load(path, allow_pickle=False)
            axes = 6 if model == "UR5e" else 12
            enabled = data["drive_enable"]
            indices = np.flatnonzero(enabled)
            enabled_s = data["dt_s"][enabled].sum()
            rate = np.column_stack([data[f"dtau_dt_{axis}_Nm_s"][enabled] for axis in range(axes)])
            torque = np.column_stack([data[f"tau_safe_{axis}_Nm"][enabled] for axis in range(axes)])
            adjacent = np.diff(indices) == 1
            continuous = np.isclose(np.diff(data["t_now_s"][enabled]),
                                    data["dt_s"][enabled][1:], rtol=1e-6, atol=1e-12)
            segments = np.split(torque, np.flatnonzero(~(adjacent & continuous)) + 1)
        check(isclose(float(row["enabled_s"]), enabled_s, abs_tol=1e-10), trial + " enabled time")
        check(isclose(float(row["peak_slew_Nm_s"]), np.max(np.abs(rate)), rel_tol=1e-10),
              trial + " peak slew")
        sums = np.zeros((torque.shape[1], 2))
        for segment in segments:
            for axis, channel in enumerate(segment.T):
                for event in rainflow(channel):
                    sums[axis, 0] += event.count * event.amplitude**3
                    sums[axis, 1] += event.count * event.amplitude**(10 / 3)
        loads[model, row["task"], row["condition"], row["mode"]] = sums.sum(axis=0)
    for row in records:
        model, task, case = row["model"], row["task"], row["condition"]
        denominator = loads[model, task, case if model == "G1" else "nominal", "Raw"]
        ratios = loads[model, task, case, row["mode"]] / denominator
        for field, ratio in zip(("D_rel_p3", "D_rel_p10_3"), ratios):
            difference = abs(float(row[field]) - ratio)
            check(difference < 1e-8, row["trial"] + " " + field)
            max_difference = max(max_difference, difference)
    print(f"Traces verified={len(loads)}, ratios={2*len(loads)}, max_abs_ratio_error={max_difference:.9g}")


def paired_summary(records):
    """Match trials by robot, task and condition before computing relative changes."""
    output = {}
    for model, count in COUNTS.items():
        pairs = defaultdict(dict)
        for row in records:
            if row["model"] != model or row["mode"] not in ("Raw", "V2"):
                continue
            key = row["task"], row["condition"]
            check(row["mode"] not in pairs[key], f"duplicate {model} {key} {row['mode']}")
            pairs[key][row["mode"]] = row
        check(len(pairs) == count and all(set(pair) == {"Raw", "V2"} for pair in pairs.values()),
              f"unpaired condition in {model}")
        raw = [pair["Raw"] for pair in pairs.values()]
        filtered = [pair["V2"] for pair in pairs.values()]
        raw_peak = [float(row["peak_slew_Nm_s"]) for row in raw]
        v2_peak = [float(row["peak_slew_Nm_s"]) for row in filtered]
        check(all(isfinite(value) and value > 0 for value in raw_peak), f"bad baseline in {model}")
        check(all(isfinite(value) and value >= 0 for value in v2_peak), f"bad V2 peak in {model}")
        # Percent change of a typical matched condition is distinct from the
        # percent change between two independently computed column medians.
        cuts = [100 * (1 - after / before) for before, after in zip(raw_peak, v2_peak)]
        labels = [Counter(row["label"] for row in mode) for mode in (raw, filtered)]
        dangers = ("FAIL_TORQUE_SPIKE", "FAIL_LIMIT_HIT") if model == "UR5e" else ("FALL",)
        result = {
            "pairs": len(pairs),
            "peak_medians": [median(raw_peak), median(v2_peak)],
            "paired_reduction_pct": median(cuts),
            "hazard_labels": list(dangers),
            "hazard_counts": [sum(tally[label] for label in dangers) for tally in labels],
            "hazard_breakdown": {label: [tally[label] for tally in labels] for label in dangers},
            "pass_to_degraded": sum(before["label"] == "PASS" and after["label"] == "DEGRADED_SAFE"
                                    for before, after in zip(raw, filtered)),
        }
        if model == "Go2":
            maxima = [max(rows, key=lambda row: float(row["D_rel_p3"])) for rows in (raw, filtered)]
            result["max_D3"] = [float(row["D_rel_p3"]) for row in maxima]
            result["max_D3_cases"] = [row["condition"] for row in maxima]
        output[model] = result
    return output


def markdown_summary(summary, chinese):
    """Generate both README tables and their interpretation from the same data."""
    columns = ("机型 · 配对数 | 峰值变化率中位数，Raw → V2（N·m/s）| 逐对降幅中位数 | 风险标签，Raw → V2"
               if chinese else "Robot · pairs | Median peak slew, Raw → V2 (N·m/s) | Median paired reduction | Hazard labels, Raw → V2")
    lines = [f"| {columns} |", "| --- | ---: | ---: | --- |"]
    for model, values in summary.items():
        raw, v2 = values["peak_medians"]
        before, after = values["hazard_counts"]
        label = "跌倒" if chinese else "Falls"
        scope = ""
        if model == "UR5e":
            label = "尖峰或越限" if chinese else "Spike or limit hit"
        if model == "G1":
            scope = "（7 轴）" if chinese else " (7 axes)"
        lines.append(f"| {model}{scope} · {values['pairs']} | {raw:,.0f} → {v2:,.0f} | "
                     f"**{values['paired_reduction_pct']:.0f}%** | {label} {before} → {after} |")
    counts = summary["UR5e"]["hazard_breakdown"]
    spikes, hits = counts["FAIL_TORQUE_SPIKE"][0], counts["FAIL_LIMIT_HIT"][0]
    max_raw, max_v2 = summary["Go2"]["max_D3"]
    go2, g1 = (summary[name]["pass_to_degraded"] for name in ("Go2", "G1"))
    if chinese:
        lines += [
            "", "按机型、任务、工况逐一配对，每对先算 `1 − V2 / Raw`，再取中位数。前一列分别对两组峰值取中位数。",
            f"UR5e 的 {spikes} 次力矩尖峰和 {hits} 次越限标签在 V2 中均未出现。Go2 最坏 D₃ 为 "
            f"**{max_raw:.2f}× → {max_v2:.2f}×**，取各模式最大值，峰值对应不同工况。",
            "", f"**为什么通过数减少了？** 通信故障注入时，Raw 继续按收到的请求输出，仍受执行器限幅。"
            f"Go2 的 {go2} 个、G1 的 {g1} 个 Raw 通过工况中，V2 看门狗触发降级或阻尼，机器人没有跌倒，"
            "因此单列为 `DEGRADED_SAFE`，不计入 `PASS`。",
        ]
    else:
        lines += [
            "", "Match by robot, task and condition. Compute `1 − V2 / Raw` per pair, then take the median. "
            "The preceding column shows the two separate peak medians.",
            f"UR5e recorded {spikes} torque spikes and {hits} limit hits in Raw, with neither label in V2. "
            f"Go2’s worst D₃ was **{max_raw:.2f}× → {max_v2:.2f}×** across the two modes. "
            "Each maximum occurred in a different condition.",
            "", "**Why fewer passes?** Under injected communication faults, Raw kept applying requests "
            f"subject to the actuator cap. In {go2} Go2 and {g1} G1 conditions that Raw passed, "
            "V2’s watchdog triggered degradation or damping and the robot stayed upright, "
            "so the scorer recorded `DEGRADED_SAFE` separately from `PASS`.",
        ]
    return "\n".join(lines)


def readme_asset(path, summary):
    start, end = "<!-- paired-results:start -->", "<!-- paired-results:end -->"
    before, first, tail = path.read_text(encoding="utf8").partition(start)
    _, last, after = tail.partition(end)
    check(first and last and start not in tail and end not in after, f"bad section in {path.name}")
    block = markdown_summary(summary, path.name == "README_CN.md")
    return (before + start + "\n\n" + block + "\n\n" + end + after).encode("utf8")


def browser_asset(records, bench, summary):
    """Group four-mode results by case. Units and denominators live in the UI."""
    models = {}
    for model, count in COUNTS.items():
        cases = defaultdict(dict)
        totals = {mode: Counter() for mode in MODES}
        for row in records:
            if row["model"] != model:
                continue
            mode = row["mode"]
            key = row["task"], row["condition"]
            check(mode not in cases[key], f"duplicate {model} {key} {mode}")
            values = [row["label"]]
            for field in FIELDS[5:14]:
                values.append(float(row[field]) if row[field] else None)
            cases[key][mode] = values
            totals[mode][row["label"]] += 1
        check(len(cases) == count and all(set(case) == set(MODES) for case in cases.values()),
              f"incomplete {model} matrix")
        matrix = []
        for (task, condition), results in cases.items():
            if model == "G1":
                check(len({tuple(value[-2:]) for value in results.values()}) == 1, "event mismatch")
            matrix.append([task, condition, *[results[mode] for mode in MODES]])
        print(model, len(matrix), [(mode, totals[mode]["PASS"], totals[mode]["DEGRADED_SAFE"],
                                    count - totals[mode]["PASS"] - totals[mode]["DEGRADED_SAFE"])
                                   for mode in MODES])
        models[model] = matrix
    timing = list(csv.DictReader(io.StringIO(bench.decode())))
    check(len(timing) == 9, "expected nine benchmark rows")
    for row in timing:
        check(row["steps"] == "100000", "benchmark denominator")
    check(any(row["dof"] == "29" and row["barriers"] == "16" and row["p99_us"] == "19.093"
              for row in timing), "historical timing row")
    selected = {"modes": MODES, "columns": FIELDS[4:14], "models": models, "bench": timing,
                "paired": summary}
    data = json.dumps(selected, separators=(",", ":"), allow_nan=False)
    return ("// Derived from docs/evidence by scripts/archive.py\n"
            f"globalThis.RoboGuardArchive = {data};\n").encode()


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--reference", type=Path, help="read-only historical checkout")
    parser.add_argument("--write", action="store_true", help="regenerate this checkout's public files")
    args = parser.parse_args()
    if args.reference:
        check(not ROOT.is_relative_to(args.reference.resolve()), "source and destination overlap")
        payload = extract(args.reference)
    else:
        payload = {path: path.read_bytes() for path in (ARCHIVE, BENCH, MANIFEST)}
    metadata = json.loads(payload[MANIFEST])
    check(metadata["archive_sha256"] == sha256(payload[ARCHIVE]), "archive checksum")
    check(metadata["benchmark_sha256"] == sha256(payload[BENCH]), "benchmark checksum")
    records = list(csv.DictReader(io.StringIO(payload[ARCHIVE].decode())))
    check(len(records) == 352, "expected 352 archived trials")
    summary = paired_summary(records)
    payload[EVIDENCE / "paired.json"] = (json.dumps(summary, indent=2, allow_nan=False) + "\n").encode()
    payload[BROWSER] = browser_asset(records, payload[BENCH], summary)
    for name in ("README.md", "README_CN.md"):
        payload[ROOT / name] = readme_asset(ROOT / name, summary)
    if args.reference:
        verify_loads(args.reference, records)
    for path, data in payload.items():
        if args.write:
            path.write_bytes(data)
        else:
            check(path.read_bytes() == data, f"evidence mismatch in {path.name}")


if __name__ == "__main__":
    main()
