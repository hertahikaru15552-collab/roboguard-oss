// One WebAssembly instance per simulation. The only import is a monotonic clock.
// The same module runs in the playground, Node parity tests and browser tests.
(() => {
  "use strict";

  function decodeBinary() {
    const encoded = globalThis.RoboGuardBinary;
    if (!encoded) throw new Error("Missing embedded RoboGuard core");
    if (Uint8Array.fromBase64) return Uint8Array.fromBase64(encoded);
    return Uint8Array.from(atob(encoded), character => character.charCodeAt(0));
  }

  const module = new WebAssembly.Module(decodeBinary());
  const states = ["INIT", "IDLE", "ACTIVE", "DEGRADED", "SAFE_DAMPING", "ESTOP"];

  class GuardEngine {
    constructor() {
      const imports = {
        wasi_snapshot_preview1: {
          clock_time_get: (_clockId, _resolution, address) => {
            const nanoseconds = BigInt(Math.floor(performance.now() * 1e6));
            this.memory.setBigUint64(address, nanoseconds, true);
            return 0;
          },
        },
      };
      const instance = new WebAssembly.Instance(module, imports);
      this.native = instance.exports;
      const buffer = this.native.memory.buffer;
      this.memory = new DataView(buffer);
      this.native._initialize();
      this.input = new Float64Array(buffer, this.native.rg_input(), 704);
      this.output = new Float64Array(buffer, this.native.rg_output(), 288);
      this.calls = 0;
    }

    configure(parameters) {
      if (parameters.length !== 15 || !parameters.every(Number.isFinite) ||
          !Number.isInteger(parameters[0]) || parameters[0] < 1 || parameters[0] > 32 ||
          !this.native.rg_configure(...parameters)) {
        throw new RangeError("Invalid guard profile");
      }
    }

    // Views are borrowed. Read the current output before calling step() again.
    step() {
      if (!this.native.rg_step()) throw new RangeError("Invalid frame or unconfigured guard");
      this.calls += 1;
      return this.output;
    }
  }

  globalThis.RoboGuard = Object.freeze({ GuardEngine, states: Object.freeze(states) });
})();
