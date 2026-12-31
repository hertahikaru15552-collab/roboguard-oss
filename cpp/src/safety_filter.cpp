#include "roboguard/safety_filter.hpp"

#include <algorithm>
#include <cmath>
#include <limits>
#include <numeric>

#include "projection_axis.hpp"
#include "roboguard/hocbf_qp.hpp"

namespace roboguard {
FilterResult project(const GuardrailConfig& config, const Axes& q, const Axes& dq, const Axes& target,
                     const Axes& previous, double dt) noexcept {
    return project(config, q, dq, target, previous, dt, 1.);
}

FilterResult project(const GuardrailConfig& config, const Axes& q, const Axes& dq, const Axes& target,
                     const Axes& previous, double dt, double rate_scale) noexcept {
    if (config.hocbf_enabled) {
        GuardrailInput input{};
        input.q = q;
        input.dq = dq;
        input.dt = dt;
        return project_frame(config, input, target, previous, rate_scale);
    }
    FilterResult output{};
    if (!(rate_scale > 0 && rate_scale <= 1)) {
        return output;
    }
    if (!config.dof || config.dof > kMaxDof || !std::isfinite(dt) || dt <= 0) {
        return output;
    }
    auto record_slack = [&](std::size_t axis_index, const detail::AxisData<false>& prepared,
                            double torque) {
        output.position_slack[axis_index] = prepared.position.slack(torque);
        output.speed_slack[axis_index] = prepared.speed.slack(torque);
        output.power_slack[axis_index] = prepared.power.slack(torque);
        return std::isfinite(torque) && std::isfinite(output.power_slack[axis_index]);
    };
    if (config.coupling == Coupling::OFF) {
        for (std::size_t axis_index = 0; axis_index < config.dof; ++axis_index) {
            detail::AxisData<false> axis;
            if (!prepare(axis, config, axis_index, q[axis_index], dq[axis_index], target[axis_index],
                         previous[axis_index], dt, rate_scale)) {
                return output;
            }
            output.tau[axis_index] = axis.solve(0.);
            if (!record_slack(axis_index, axis, output.tau[axis_index])) {
                return output;
            }
        }
        output.valid = true;
        return output;
    }
    std::array<detail::AxisData<false>, kMaxDof> axes;
    for (std::size_t axis_index = 0; axis_index < config.dof; ++axis_index) {
        if (!prepare(axes[axis_index], config, axis_index, q[axis_index], dq[axis_index],
                     target[axis_index], previous[axis_index], dt, rate_scale)) {
            return output;
        }
    }
    // At the optimum lambda = rho_group * max(0, group(tau)-limit).
    // Each box-constrained scalar minimizer makes group(tau(lambda)) nonincreasing.
    auto evaluate = [&](double lambda) {
        double group = 0;
        for (std::size_t axis_index = 0; axis_index < config.dof; ++axis_index) {
            const double torque = axes[axis_index].solve(lambda);
            output.tau[axis_index] = torque;
            group += axes[axis_index].coefficient *
                     (config.coupling == Coupling::TOTAL_ABS_POWER ? std::abs(torque) : torque);
        }
        return group;
    };
    double group = evaluate(0);
    if (!std::isfinite(group)) {
        return output;
    }
    if (config.coupling != Coupling::OFF && group > config.coupling_limit) {
        double lo = 0, hi = config.coupling_weight * (group - config.coupling_limit);
        if (!std::isfinite(hi)) {
            return output;
        }
        bool converged = false;
        for (std::uint32_t iteration = 0; iteration < config.max_iterations; ++iteration) {
            const double lambda = std::midpoint(lo, hi);
            group = evaluate(lambda);
            const double residual = (group - config.coupling_limit) - lambda / config.coupling_weight;
            if (!std::isfinite(residual)) {
                return output;
            }
            if (residual == 0 || hi - lo <= 1e-13 * std::max(1.0, lambda)) {
                converged = true;
                break;
            }
            if (residual > 0) {
                lo = lambda;
            } else {
                hi = lambda;
            }
        }
        if (!converged) {
            return output;
        }
    }
    if (config.coupling != Coupling::OFF) {
        output.coupling_slack = std::max(0.0, group - config.coupling_limit);
    }
    for (std::size_t axis_index = 0; axis_index < config.dof; ++axis_index) {
        const auto& prepared = axes[axis_index];
        const double torque = output.tau[axis_index];
        if (!record_slack(axis_index, prepared, torque)) {
            return output;
        }
    }
    output.valid = true;
    return output;
}
} // namespace roboguard
