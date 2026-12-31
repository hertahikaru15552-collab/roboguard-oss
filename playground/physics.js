// A synthetic horizontal 2R plant. Each mode owns its plant, feedback and queue.
// The control law is evaluated at issue time. Only the guard sees local feedback.
(() => {
  "use strict";

  const period = 0.001;
  const ticks = 1500;
  const limit = 1;
  const torqueCap = 32;
  const driveCap = 80;
  const alpha = 8;
  const clamp = (value, bound) => Math.max(-bound, Math.min(bound, value));
  const presets = {
    reach: { scene: "reach", delay: 30, drop: false, replay: false, hocbf: true },
    link: { scene: "link", delay: 12, drop: true, replay: true, hocbf: true },
    pulse: { scene: "pulse", delay: 18, drop: false, replay: false, hocbf: true },
  };

  function stopLoad(position, velocity) {
    const penetration = position - clamp(position, limit);
    return 260 * penetration + (penetration * velocity > 0 ? 9 * velocity : 0);
  }

  function targetAt(tick) {
    if (tick < 60) return [-0.55, 0.15];
    if (tick < 850) return [0.965, -0.16];
    return [-0.35, 0.25];
  }

  // Open-record rainflow. At a turning point, remove complete inner cycles.
  // The first and remaining edges contribute half cycles (amplitude = range/2).
  function damage(history, field, exponent = 3) {
    if (history.length < 2) return 0;
    const stack = [];
    let total = 0;
    function reverse(value) {
      stack.push(value);
      while (stack.length >= 3) {
        const count = stack.length;
        const range = Math.abs(stack[count - 2] - stack[count - 3]);
        if (Math.abs(stack[count - 1] - stack[count - 2]) < range) break;
        if (count === 3) {
          total += 0.5 * (range / 2) ** exponent;
          stack.shift();
        } else {
          if (Math.abs(stack[count - 3] - stack[count - 4]) < range) break;
          total += (range / 2) ** exponent;
          stack.splice(count - 3, 2);
        }
      }
    }
    let previous = history[0][field];
    let direction = 0;
    reverse(previous);
    for (const frame of history) {
      const value = frame[field];
      if (value === previous) continue;
      const change = Math.sign(value - previous);
      if (direction && direction !== change) reverse(previous);
      previous = value;
      direction = change;
    }
    if (direction) reverse(previous);
    for (let index = 1; index < stack.length; ++index) {
      total += 0.5 * (Math.abs(stack[index] - stack[index - 1]) / 2) ** exponent;
    }
    return total;
  }

  function summarize(history) {
    let minimumGap = Infinity;
    let outsideMs = 0;
    let stopPeak = 0;
    let peakSlew = 0;
    let enabledMs = 0;
    let peakIndex = 0;
    let stalePackets = 0;
    let dampingMs = 0;
    let stoppedMs = 0;
    let previous = history[0];
    for (const frame of history) {
      if (frame.gap < minimumGap) {
        minimumGap = frame.gap;
        peakIndex = frame.tick;
      }
      if (frame.gap < 0) outsideMs++;
      if (frame.enabled) enabledMs++;
      if (frame.flags & 256) stalePackets++;
      if (frame.state === "SAFE_DAMPING") dampingMs++;
      if (frame.state === "ESTOP") stoppedMs++;
      stopPeak = Math.max(stopPeak, Math.abs(frame.reaction));
      peakSlew = Math.max(peakSlew, Math.abs(frame.torque - previous.torque) / period,
        Math.abs(frame.elbowTorque - previous.elbowTorque) / period);
      previous = frame;
    }
    return {
      minimumGap, outsideMs, peakIndex, stopPeak, peakSlew, enabledMs,
      stalePackets, dampingMs, stoppedMs,
      damage: damage(history, "torque") + damage(history, "elbowTorque"),
    };
  }

  class Loop {
    constructor(mode, options, engine) {
      this.mode = mode;
      this.options = options;
      this.engine = engine;
      this.queue = new Float64Array(ticks * 2);
      this.reset();
    }

    reset() {
      this.tick = 0;
      [this.shoulder, this.elbow] = targetAt(0);
      this.shoulderSpeed = this.elbowSpeed = 0;
      this.heldIssue = 0;
      this.current = null;
      if (this.engine) {
        this.engine.configure([
          2, Number(this.options.hocbf), torqueCap, 1400, limit, 0.92, 12, 550,
          8, 35, 70, alpha, alpha, 0.6, 0,
        ]);
      }
    }

    step() {
      const { shoulder, elbow, shoulderSpeed, elbowSpeed, options, tick, queue } = this;
      const bend = elbow - 1.40;
      const cosine = Math.cos(bend);
      const shoulderMass = 0.52 + 0.088 * cosine;
      const coupling = 0.035 + 0.044 * cosine;
      const elbowMass = 0.115;
      const curvature = 0.044 * Math.sin(bend);
      const shoulderBias = 0.7 * shoulderSpeed -
        curvature * (2 * shoulderSpeed * elbowSpeed + elbowSpeed ** 2);
      const elbowBias = 0.22 * elbowSpeed + curvature * shoulderSpeed ** 2;
      const [target, elbowTarget] = targetAt(tick);
      const reach = 300 * (target - shoulder) - 29 * shoulderSpeed;
      const flex = 135 * (elbowTarget - elbow) - 20 * elbowSpeed;
      const pulse = options.scene === "pulse" && tick >= 200 && tick < 1080
        ? (Math.floor(tick / 32) % 2 ? 30 : -30) : 0;
      queue[2 * tick] = shoulderMass * reach + coupling * flex + shoulderBias + pulse;
      queue[2 * tick + 1] = coupling * reach + elbowMass * flex + elbowBias;

      // Bootstrap with 20 fresh samples at rest. No negative issue times.
      const blackout = options.drop && tick >= 210 && tick < 360;
      const replay = options.replay && tick >= 380 && tick < 425;
      const sequence = replay ? 100 : (tick < 20 ? tick : tick - options.delay);
      const arrived = !blackout && (tick < 20 || sequence >= 20);
      if (arrived) this.heldIssue = sequence;

      const issue = this.heldIssue;
      let torque = queue[2 * issue];
      let elbowTorque = queue[2 * issue + 1];
      let state = "TRACKING";
      let enabled = true;
      let age = tick - issue;
      let flags = 0;
      let slack = 0;
      if (this.engine) {
        const input = this.engine.input;
        input.set([tick * period, period, issue * period, issue, Number(arrived), 1, 0, 0, 1, 0]);
        input.set([shoulder, shoulderSpeed, torque, shoulderMass, shoulderBias,
          elbow, elbowSpeed, elbowTorque, elbowMass, elbowBias], 16);
        const result = this.engine.step();
        state = RoboGuard.states[result[0]];
        enabled = Boolean(result[4]);
        age = result[9] * 1000;
        flags = result[1];
        torque = enabled ? result[17] : 0;
        elbowTorque = enabled ? result[25] : 0;
        slack = result[23];
      } else if (this.mode === "clamp") {
        torque = clamp(torque, torqueCap);
        elbowTorque = clamp(elbowTorque, torqueCap);
      }
      torque = clamp(torque, driveCap);
      elbowTorque = clamp(elbowTorque, driveCap);

      const reaction = stopLoad(shoulder, shoulderSpeed);
      const elbowReaction = stopLoad(elbow, elbowSpeed);
      const netShoulder = torque - shoulderBias - reaction;
      const netElbow = elbowTorque - elbowBias - elbowReaction;
      const determinant = shoulderMass * elbowMass - coupling ** 2;
      const acceleration = (netShoulder * elbowMass - netElbow * coupling) / determinant;
      const elbowAcceleration = (netElbow * shoulderMass - netShoulder * coupling) / determinant;
      const gap = limit - shoulder;
      const brakingAngle = Math.max(0, shoulderSpeed) ** 2 * shoulderMass /
        (2 * (this.mode === "raw" ? driveCap : torqueCap));
      this.current = {
        tick, shoulder, elbow, shoulderSpeed, elbowSpeed, torque, elbowTorque,
        gap, reaction, state, flags, age, enabled, slack, brakingAngle, blackout, replay,
        upperPsi: alpha * gap - shoulderSpeed,
      };
      // Both accelerations use the same pre-step state. Integrate velocity first.
      this.shoulderSpeed += acceleration * period;
      this.elbowSpeed += elbowAcceleration * period;
      this.shoulder += this.shoulderSpeed * period;
      this.elbow += this.elbowSpeed * period;
      this.tick++;
      return this.current;
    }

    seek(index) {
      if (index < this.tick - 1) this.reset();
      while (this.tick <= index) this.step();
      return this.current;
    }
  }

  class Experiment {
    constructor(options) {
      this.options = { ...options };
      this.engine = new RoboGuard.GuardEngine();
      this.loops = {
        raw: new Loop("raw", this.options),
        clamp: new Loop("clamp", this.options),
        guard: new Loop("guard", this.options, this.engine),
      };
      this.traces = {};
      this.metrics = {};
      // Forecast one complete trial for the curves and whole-run risk metrics.
      // Playback integrates afresh, including one WASM step per control tick.
      for (const [name, loop] of Object.entries(this.loops)) {
        const history = Array.from({ length: ticks }, () => loop.step());
        this.traces[name] = history;
        this.metrics[name] = summarize(history);
        loop.reset();
      }
    }

    seek(index) {
      if (!Number.isInteger(index) || index < 0 || index >= ticks) throw new RangeError("tick");
      const { raw, clamp, guard } = this.loops;
      return { raw: raw.seek(index), clamp: clamp.seek(index), guard: guard.seek(index) };
    }
  }

  globalThis.ArmLab = Object.freeze({ Experiment, presets, ticks, period, limit, damage });
})();
