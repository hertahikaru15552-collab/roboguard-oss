import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { writeFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { framesPerProfile, makeVectors, profiles } from "./vectors.mjs";

const [asset, native, report, reference] = process.argv.slice(2);
await import(pathToFileURL(asset).href);
await import("../../playground/engine.js");
const { GuardEngine, states } = globalThis.RoboGuard;
const runner = new GuardEngine();
const referenceDigest = createHash("sha256");
const inputsDigest = createHash("sha256");
const summary = {
  frames: 0, axis_samples: 0, discrete_fields_per_frame: 11,
  native_vs_wasm: { max_abs_error: 0, max_torque_error_Nm: 0 },
  native_vs_original: reference ? { max_abs_error: 0, max_torque_error_Nm: 0 } : null,
  profiles: [],
};

function nativeOutput(executable, vectors) {
  const run = spawnSync(executable, [], { input: Buffer.from(vectors.buffer), maxBuffer: 8000000 });
  if (run.error) throw run.error;
  assert.equal(run.status, 0, run.stderr.toString());
  assert.equal(run.stdout.length, framesPerProfile * 288 * 8);
  return new Float64Array(Uint8Array.from(run.stdout).buffer);
}

function compare(expected, actual, metrics, frame, dof) {
  for (let index = 0; index < expected.length; ++index) {
    const difference = Math.abs(actual[index] - expected[index]);
    const discrete = index < 13 && index !== 9 && index !== 10;
    const torque = index >= 16 && index < 16 + 8 * dof && (index - 16) % 8 === 1;
    if (difference !== 0) {
      throw new Error(`${discrete ? "Discrete" : "Continuous"} mismatch at dof=${dof} frame=${frame} field=${index}: ${actual[index]} vs ${expected[index]}`);
    }
    metrics.max_abs_error = Math.max(metrics.max_abs_error, difference);
    if (torque) metrics.max_torque_error_Nm = Math.max(metrics.max_torque_error_Nm, difference);
  }
}

// Reject bad profiles without a trap, and never keep an old guard live after rejection.
const validProfile = makeVectors(profiles[1]).profile;
runner.configure(validProfile);
for (const [field, invalid] of [[0, 0], [0, 33], [2, -1], [3, 0], [5, 1], [9, 50], [11, 0], [12, NaN]]) {
  const candidate = validProfile.slice();
  candidate[field] = invalid;
  assert.equal(runner.native.rg_configure(...candidate), 0);
  assert.equal(runner.native.rg_step(), 0);
  runner.configure(validProfile);
}
assert.deepEqual(WebAssembly.Module.imports(new WebAssembly.Module(
  Buffer.from(RoboGuardBinary, "base64"))).map(entry => entry.name), ["clock_time_get"]);

for (const specification of profiles) {
  const [dof, hocbf, rows, group] = specification;
  const { profile, vectors } = makeVectors(specification);
  const expected = nativeOutput(native, vectors);
  const original = reference ? nativeOutput(reference, vectors) : undefined;
  inputsDigest.update(Buffer.from(vectors.buffer));
  if (original) referenceDigest.update(Buffer.from(original.buffer));
  runner.configure(profile);
  const histogram = Object.fromEntries(states.map(name => [name, 0]));
  let converged = 0;
  for (let frame = 0; frame < framesPerProfile; ++frame) {
    const offset = profile.length + frame * 704;
    runner.input.set(vectors.subarray(offset, offset + 704));
    const actual = runner.step();
    const target = expected.subarray(frame * 288, (frame + 1) * 288);
    compare(target, actual, summary.native_vs_wasm, frame, dof);
    if (original) {
      compare(original.subarray(frame * 288, (frame + 1) * 288), target,
        summary.native_vs_original, frame, dof);
    }
    histogram[states[actual[0]]] += 1;
    converged += actual[12];
    summary.frames += 1;
    summary.axis_samples += dof;
  }
  for (const name of states.slice(1)) assert(histogram[name] > 0, name);
  if (hocbf) assert(converged > 350, `only ${converged} solves`);
  summary.profiles.push({ dof, hocbf, rows, group, converged, states: histogram });
}
summary.input_sha256 = inputsDigest.digest("hex");
summary.original_output_sha256 = reference ? referenceDigest.digest("hex") : null;
summary.wasm_sha256 = createHash("sha256").update(Buffer.from(RoboGuardBinary, "base64")).digest("hex");
writeFileSync(report, JSON.stringify(summary, null, 2) + "\n");
console.log("Frame parity", summary.frames, "frames,", summary.axis_samples, "axis samples");
console.log("Native vs WASM", summary.native_vs_wasm);
console.log("Native vs original", summary.native_vs_original ?? "external archive not supplied");
