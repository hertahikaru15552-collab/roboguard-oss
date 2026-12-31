#pragma once

#include "roboguard/guardrail_pipeline.hpp"

namespace roboguard {

// Shared by the integration snippets. The first six arguments keep their RC1
// meaning. The symmetric travel profile uses the Python adapter's 1/8 inset.
inline GuardrailConfig uniform_config(std::size_t dof, double torque_limit, double soft_ms,
                                      double hard_ms, double alpha1, double alpha2, double dtau_max,
                                      double q_max, double period_ms, bool hocbf) {
    GuardrailConfig config(dof);
    config.tau_max.fill(torque_limit);
    config.dtau_max.fill(dtau_max);
    const double inset = (q_max - (-q_max)) / 8.0;
    config.q_min.fill(-q_max);
    config.q_max.fill(q_max);
    config.q_soft_min.fill(-q_max + inset);
    config.q_soft_max.fill(q_max - inset);
    config.nominal_dt = period_ms / 1000.0;
    config.age_soft = soft_ms / 1000.0;
    config.age_hard = hard_ms / 1000.0;
    config.hocbf_enabled = hocbf;
    config.hocbf_alpha1.fill(alpha1);
    config.hocbf_alpha2.fill(alpha2);
    config.validate();
    return config;
}

// Preserve the original overload and its 1 kHz, ±2 rad, HOCBF-on defaults.
inline GuardrailConfig uniform_config(std::size_t dof, double torque_limit, double soft_ms,
                                      double hard_ms, double alpha1, double alpha2) {
    return uniform_config(dof, torque_limit, soft_ms, hard_ms, alpha1, alpha2, 1000., 2., 1., true);
}

} // namespace roboguard
