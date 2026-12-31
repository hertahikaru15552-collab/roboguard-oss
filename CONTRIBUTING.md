# Contributing to RoboGuard

A small reproducer with one joint and a short packet history is often the
fastest way to explain a controller bug. Include the desired behavior, actual
output, build mode, compiler, units and timing. Use synthetic data unless the
source is cleared for public redistribution.

## Development loop

1. Build the default static target, then run the [native tests](docs/verification.md)
   in both Debug and Release. Use the CMake consumer example to check exports.
2. Use a fresh venv for the Python package. Run the relevant examples and
   `python -m pytest -q -p no:cacheprovider`.
3. For controller changes, rebuild the single-file WASM asset and compare its
   output with native C++. For UI changes, check the file-origin and subpath
   tests, both languages, a short laptop viewport and the mobile layout.
4. Run `bash scripts/verify_release.sh` with its documented prerequisites.
   Include test counts and any limitations in the change summary.

## Review expectations

- Keep the C++20 library independent of middleware. Validate dimensions and
  configuration before entering the servo loop. Avoid heap allocation, locks,
  file access, exceptions and unbounded retries on the control path.
- Keep external model, actuator and clock assumptions in adapters. Preserve
  drive enable and latch semantics. Test disable, invalid inputs, recovery and
  competing constraints. An improved nominal curve can hide a regression.
- Use meaningful identifiers and SI units. Run clang-format with the repository
  style on C++ changes. Keep examples runnable from the project root.
- Report the exact denominator, window, saturation convention and enabled time
  behind a new load metric. Keep simulation, replay, microbenchmarks and hardware
  results visibly distinct. Retain adverse outcomes.
- Keep the playground independent of CDNs and network services. Add bilingual
  labels and keyboard controls. Regenerate browser assets from source. Avoid
  editing generated base64 or the archive by hand. After changing the playground,
  rebuild the portable HTML with `python scripts/standalone.py`.
- Exclude personal paths, tokens, profiles, screenshots of unrelated windows,
  raw robot recordings and assets without redistribution rights. Identify the
  licenses and source of any new dependency in [the notices](THIRD_PARTY_LICENSES.md).

Submit focused changes with reproducible tests, a brief explanation of the
control or user-facing trade-off and before/after screenshots when relevant.
Contributions are offered under the [MIT license](LICENSE). Please confirm you
have permission to contribute the code and any accompanying data.
