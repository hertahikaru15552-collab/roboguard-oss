#include "roboguard/types.hpp"

#include <algorithm>
#include <cmath>
#include <cstdlib>
#include <numbers>
#include <stdexcept>

namespace roboguard {
namespace {
// Format the bounded axis suffixes at compile time. These diagnostics stay valid
// after the configuration is destroyed and require no printf runtime in WASM.
template <std::size_t Size> consteval auto axis_labels(const char (&prefix)[Size]) {
    static_assert(kMaxDof <= 100);
    std::array<std::array<char, Size + 2>, kMaxDof> labels{};
    for (std::size_t axis = 0; axis < kMaxDof; ++axis) {
        auto& label = labels[axis];
        std::copy_n(prefix, Size - 1, label.begin());
        std::size_t next = Size - 1;
        if (axis >= 10) {
            label[next++] = static_cast<char>('0' + axis / 10);
        }
        label[next] = static_cast<char>('0' + axis % 10);
    }
    return labels;
}

constexpr auto default_names = axis_labels("joint_");
constexpr auto axis_errors = axis_labels("invalid axis configuration at ");
} // namespace

GuardrailConfig::GuardrailConfig(std::size_t axes) : dof(axes) {
    // Synthetic defaults for tests and simulation. Adapters supply robot limits.
    for (std::size_t axis = 0; axis < kMaxDof; ++axis) {
        joint_names[axis] = default_names[axis].data();
    }
    q_min.fill(-2);
    q_soft_min.fill(-1.5);
    q_soft_max.fill(1.5);
    q_max.fill(2);
    dq_max.fill(8);
    tau_max.fill(40);
    dtau_max.fill(1000);
    power_max.fill(150);
    hocbf_alpha1.fill(8);
    hocbf_alpha2.fill(8);
    default_inertia_diag.fill(1);
    kd.fill(2);
    weight.fill(1);
    tau_trip.fill(50);
    temp_trip.fill(80);
}

const char* GuardrailConfig::validation_error() const noexcept {
    auto positive = [](double value) { return std::isfinite(value) && value > 0; };
    if (!positive(qp_tolerance) || !qp_max_iterations || !positive(barrier_slack_weight) ||
        !positive(hocbf_slack_weight)) {
        return "invalid QP parameters";
    }
    if (!positive(degraded_target_scale) || degraded_target_scale > 1 ||
        !positive(degraded_rate_scale) || degraded_rate_scale > 1 || !dof || dof > kMaxDof ||
        !positive(nominal_dt) || !positive(age_soft) || !positive(age_hard) || age_hard <= age_soft ||
        !positive(slack_weight) || !recovery_ticks || !max_iterations || max_iterations > 256 ||
        (monitor_tilt && (!positive(tilt_trip) || tilt_trip > std::numbers::pi))) {
        return "invalid dimensions, timing, solver or tilt configuration";
    }
    if (coupling != Coupling::OFF && coupling != Coupling::LINEAR &&
        coupling != Coupling::TOTAL_ABS_POWER) {
        return "unknown coupling mode";
    }
    if (coupling != Coupling::OFF && (!std::isfinite(coupling_limit) || !positive(coupling_weight) ||
                                      (coupling == Coupling::TOTAL_ABS_POWER && coupling_limit <= 0))) {
        return "invalid coupling parameters";
    }
    for (std::size_t axis = 0; axis < dof; ++axis) {
        if (!positive(default_inertia_diag[axis]) || !positive(hocbf_alpha1[axis]) ||
            !positive(hocbf_alpha2[axis])) {
            return "invalid dynamics parameters";
        }
        const auto first = joint_names.begin();
        if (joint_names[axis].empty() ||
            std::find(first, first + axis, joint_names[axis]) != first + axis ||
            !std::isfinite(q_min[axis]) || !std::isfinite(q_max[axis]) ||
            !(q_min[axis] < q_soft_min[axis] && q_soft_min[axis] < q_soft_max[axis] &&
              q_soft_max[axis] < q_max[axis]) ||
            !positive(q_max[axis] - q_soft_max[axis]) || !positive(q_soft_min[axis] - q_min[axis]) ||
            !positive(dq_max[axis]) || !positive(tau_max[axis]) || !positive(dtau_max[axis]) ||
            !positive(power_max[axis]) || !positive(weight[axis]) || !std::isfinite(kd[axis]) ||
            kd[axis] < 0 || (monitor_tau && !positive(tau_trip[axis])) ||
            (monitor_temp && !std::isfinite(temp_trip[axis])) ||
            (coupling == Coupling::LINEAR && !std::isfinite(coupling_row[axis]))) {
            return axis_errors[axis].data();
        }
    }
    return nullptr;
}

void GuardrailConfig::validate() const {
    if (const char* error = validation_error()) {
#if defined(__cpp_exceptions) || defined(_CPPUNWIND)
        throw std::invalid_argument(error);
#else
        // Never permit an unchecked, invalid configuration to enter step().
        // The WASM bridge returns a recoverable failure before construction.
        (void)error;
        std::abort();
#endif
    }
}
} // namespace roboguard
