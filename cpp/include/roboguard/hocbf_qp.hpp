#pragma once
#include "roboguard/types.hpp"
#include <algorithm>

namespace roboguard {
/// Minimum of the two signed velocity margins. The input must have a valid axis.
inline double minimum_hocbf_margin(const GuardrailConfig& config, const GuardrailInput& input,
                                   std::size_t axis) noexcept {
    return std::min(config.hocbf_alpha1[axis] * (config.q_max[axis] - input.q[axis]) - input.dq[axis],
                    config.hocbf_alpha1[axis] * (input.q[axis] - config.q_min[axis]) + input.dq[axis]);
}
// Config is validated before entering the control loop.
FaultFlags barrier_input_faults(const GuardrailConfig&, const GuardrailInput&) noexcept;
FilterResult project_frame(const GuardrailConfig&, const GuardrailInput&, const Axes& target,
                           const Axes& previous, double rate_scale = 1.) noexcept;
} // namespace roboguard
