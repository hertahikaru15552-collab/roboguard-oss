// Fixed-size WebAssembly ABI. One WebAssembly instance owns one independent loop.
// The shared buffers use binary64 throughout and never expose C++ object layouts.
#include "roboguard/guardrail_pipeline.hpp"

#include <array>
#include <cmath>
#include <optional>

namespace {
using namespace roboguard;
constexpr std::size_t header = 16;
constexpr std::size_t row_start = header + 5 * kMaxDof;
constexpr std::size_t slack_start = header + 8 * kMaxDof;
std::array<double, row_start + kMaxBarriers * (1 + kMaxDof)> input_buffer{};
std::array<double, slack_start + kMaxBarriers> output_buffer{};
std::optional<GuardrailPipeline> pipeline;
std::size_t active_axes = 0;
} // namespace

extern "C" {
double* rg_input() {
    return input_buffer.data();
}
double* rg_output() {
    return output_buffer.data();
}

int rg_configure(int dof, int hocbf, double limit, double slew, double travel, double soft_fraction,
                 double velocity, double power, double damping, double soft_ms, double hard_ms,
                 double alpha1, double alpha2, double degraded_scale, int total_power) {
    using namespace roboguard;
    pipeline.reset();
    if (dof < 1 || dof > static_cast<int>(kMaxDof)) {
        return 0;
    }

    GuardrailConfig config(static_cast<std::size_t>(dof));
    config.hocbf_enabled = hocbf != 0;
    config.tau_max.fill(limit);
    config.dtau_max.fill(slew);
    config.q_min.fill(-travel);
    config.q_max.fill(travel);
    config.q_soft_min.fill(-travel * soft_fraction);
    config.q_soft_max.fill(travel * soft_fraction);
    config.dq_max.fill(velocity);
    config.power_max.fill(power);
    config.kd.fill(damping);
    config.age_soft = soft_ms / 1000.0;
    config.age_hard = hard_ms / 1000.0;
    config.hocbf_alpha1.fill(alpha1);
    config.hocbf_alpha2.fill(alpha2);
    config.degraded_target_scale = degraded_scale;
    if (total_power) {
        config.coupling = Coupling::TOTAL_ABS_POWER;
        config.coupling_limit = 12.0 * dof;
    }
    if (config.validation_error() != nullptr) {
        return 0;
    }
    pipeline.emplace(config);
    active_axes = config.dof;
    input_buffer.fill(0);
    output_buffer.fill(0);
    return 1;
}

int rg_step() {
    using namespace roboguard;
    if (!pipeline) {
        return 0;
    }
    const auto& data = input_buffer;
    // The JS transport represents integer sequence IDs exactly up to 2^53 - 1.
    if (!(data[3] >= 0 && data[3] <= 9007199254740991.0) || std::trunc(data[3]) != data[3] ||
        !(data[9] >= 0 && data[9] <= kMaxBarriers) || std::trunc(data[9]) != data[9]) {
        return 0;
    }

    GuardrailInput frame{};
    frame.t_now = data[0];
    frame.dt = data[1];
    frame.t_issue = data[2];
    frame.seq_id = static_cast<std::uint64_t>(data[3]);
    frame.has_command = data[4] != 0;
    frame.enable = data[5] != 0;
    frame.external_estop = data[6] != 0;
    frame.reset = data[7] != 0;
    frame.has_dynamics = data[8] != 0;
    frame.num_barriers = static_cast<std::size_t>(data[9]);
    for (std::size_t axis = 0; axis < active_axes; ++axis) {
        const auto offset = header + 5 * axis;
        frame.q[axis] = data[offset];
        frame.dq[axis] = data[offset + 1];
        frame.tau_cmd[axis] = data[offset + 2];
        frame.inertia_diag[axis] = data[offset + 3];
        frame.bias_torque[axis] = data[offset + 4];
    }
    for (std::size_t row = 0; row < frame.num_barriers; ++row) {
        const auto offset = row_start + (kMaxDof + 1) * row;
        frame.barrier_b[row] = data[offset];
        for (std::size_t axis = 0; axis < active_axes; ++axis) {
            frame.barrier_A[row][axis] = data[offset + 1 + axis];
        }
    }

    const auto result = pipeline->step(frame);
    // Timing depends on the host clock. All other output fields cross the ABI.
    auto& values = output_buffer;
    values[0] = static_cast<unsigned>(result.state);
    values[1] = result.fault_flags;
    values[2] = result.latched_flags;
    values[3] = result.command_valid;
    values[4] = result.drive_enable;
    values[5] = static_cast<double>(result.accepted_seq);
    values[6] = static_cast<double>(result.sequence_gap);
    values[7] = static_cast<double>(result.missing_sequences);
    values[8] = static_cast<double>(result.ticks_without_accept);
    values[9] = result.plan_age;
    values[10] = result.coupling_slack;
    values[11] = result.qp_iterations;
    values[12] = result.qp_converged;
    for (std::size_t axis = 0; axis < active_axes; ++axis) {
        const auto offset = header + 8 * axis;
        values[offset] = result.tau_raw[axis];
        values[offset + 1] = result.tau_safe[axis];
        values[offset + 2] = result.dtau_dt[axis];
        values[offset + 3] = result.position_slack[axis];
        values[offset + 4] = result.speed_slack[axis];
        values[offset + 5] = result.power_slack[axis];
        values[offset + 6] = result.hocbf_margin_min[axis];
        values[offset + 7] = result.hocbf_slack[axis];
    }
    for (std::size_t row = 0; row < kMaxBarriers; ++row) {
        values[slack_start + row] = result.barrier_slack[row];
    }
    return 1;
}
} // extern "C"
