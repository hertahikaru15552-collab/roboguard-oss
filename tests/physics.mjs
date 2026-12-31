import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import "../playground/assets/roboguard.js";
import "../playground/engine.js";
import "../playground/physics.js";

const { Experiment, presets, ticks, damage } = ArmLab;
const baseline = new Experiment(presets.reach);
const mapping = { Raw: "raw", ClampOnly: "clamp", RoboGuard: "guard" };
let maximumError = 0;
let samples = 0;
const rows = readFileSync(process.argv[2], "utf8").trim().split(/\r?\n/).slice(1);
assert.equal(rows.length, 3 * ticks);
for (const row of rows) {
  const [mode, ...fields] = row.split(",");
  const tick = Math.round(Number(fields[0]) * 1000);
  const frame = baseline.traces[mapping[mode]][tick];
  const actual = [frame.tick / 1000, frame.shoulder, frame.elbow, frame.shoulderSpeed,
    frame.elbowSpeed, frame.torque, frame.elbowTorque, frame.reaction, Number(frame.enabled)];
  for (const [index, value] of actual.entries()) {
    const error = Math.abs(value - Number(fields[index]));
    assert(error < 1e-9, `${mode} ${tick} channel ${index}: ${error}`);
    maximumError = Math.max(maximumError, error);
    samples++;
  }
}
const comparison = JSON.parse(readFileSync(process.argv[3], "utf8"));
for (const [mode, key] of Object.entries(mapping)) {
  const result = comparison.modes[mode];
  assert.equal(baseline.metrics[key].outsideMs, result.shoulder_over_limit_ms);
  assert(Math.abs(baseline.metrics[key].damage / result.damage_p3 - 1) < 1e-12);
}
assert.deepEqual([baseline.metrics.raw.outsideMs, baseline.metrics.clamp.outsideMs,
  baseline.metrics.guard.outsideMs], [48, 86, 0]);
assert.equal(new Experiment({ ...presets.reach, delay: 0 }).metrics.clamp.outsideMs, 0);
assert(new Experiment({ ...presets.reach, hocbf: false }).metrics.guard.stoppedMs > 0);
assert.equal(new Experiment(presets.link).metrics.guard.stalePackets, 45);
assert.equal(damage([0, 10, 2, 8, 3, 7, -1].map(value => ({ value })), "value"),
  2 ** 3 + 3 ** 3 + 0.5 * (5 ** 3 + 5.5 ** 3));

let trials = 0;
for (const preset of Object.values(presets)) {
  for (const hocbf of [true, false]) {
    for (let delay = 0; delay <= 80; delay++) {
      const check = new Experiment({ ...preset, delay, hocbf });
      for (const mode of Object.keys(check.traces)) {
        for (const frame of check.traces[mode]) {
          assert(Number.isFinite(frame.gap + frame.torque + frame.elbow + frame.elbowTorque));
          assert(Math.abs(frame.torque) <= (mode === "raw" ? 80 : 32));
        }
      }
      for (const tick of [0, 400, 1499, 290]) {
        const result = check.seek(tick);
        assert.deepEqual(result.guard, check.traces.guard[tick]);
      }
      assert.equal(check.engine.calls, ticks * 2 + 291);
      trials++;
    }
  }
}
console.log(JSON.stringify({ frames: rows.length, samples, maximumError, sweepTrials: trials }));
