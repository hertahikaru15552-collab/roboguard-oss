// All trigonometry is evaluated once on the input side. Native and WASM
// receive byte-identical doubles, including timestamps and nonfinite faults.
export const profiles = [
  [1, 0, 0, 0], [2, 1, 0, 0], [6, 1, 3, 0],
  [12, 0, 0, 1], [29, 1, 8, 0], [32, 1, 16, 1],
];
export const framesPerProfile = 512;

export function makeVectors([dof, hocbf, rows, group]) {
  const profile = [dof, hocbf, 40, 1400, 2, 0.75, 8, 150, 3, 10, 50, 8, 9, 0.55, group];
  const vectors = new Float64Array(profile.length + framesPerProfile * 704);
  vectors.set(profile);
  for (let tick = 0; tick < framesPerProfile; ++tick) {
    const offset = profile.length + tick * 704;
    const replay = tick >= 201 && tick < 209;
    const dropout = tick >= 85 && tick < 165;
    const delay = tick >= 260 && tick < 290 ? 18 : 0;
    const issued = replay ? 72 : tick - delay;
    const reset = [325, 369, 424, 465].includes(tick);
    vectors.set([
      tick / 1000, tick === 414 ? 0.002 : 0.001, (issued + (tick === 230 ? 3 : 0)) / 1000,
      issued, Number(!dropout), Number(tick !== 246), Number(tick === 315), Number(reset),
      Number(tick % 7 !== 0), rows,
    ], offset);
    for (let joint = 0; joint < dof; ++joint) {
      const phase = tick * 0.017 + joint * 0.31;
      vectors.set([
        tick === 359 && joint === 0 ? 2.1 : 1.94 * Math.sin(phase),
        (tick % 49 < 5 ? 8.25 : 4.3) * Math.cos(phase),
        tick === 455 && joint === 0 ? NaN : 44 * Math.sin(phase + 0.8),
        0.4 + (joint % 5) * 0.42, Math.sin(phase * 0.4),
      ], offset + 16 + joint * 5);
    }
    for (let row = 0; row < rows; ++row) {
      const start = offset + 176 + row * 33;
      vectors[start] = 2 + row % 3;
      vectors[start + 1 + 2 * row] = 0.8;
      vectors[start + 2 + 2 * row] = -0.45;
    }
  }
  return { profile, vectors };
}
