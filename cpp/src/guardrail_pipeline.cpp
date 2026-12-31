#include "roboguard/guardrail_pipeline.hpp"
#include "roboguard/hocbf_qp.hpp"
#include <algorithm>
#include <chrono>
#include <cmath>
#include <limits>
#include <numbers>

namespace roboguard {
namespace {
FaultFlags feedback(const GuardrailConfig& config, const GuardrailInput& input) {
    FaultFlags flags = input.external_estop ? FaultFlags(EXTERNAL_ESTOP) : 0;
    if ((config.monitor_tau && !input.has_tau_meas) ||
        (config.monitor_temp && !input.has_temperature) || (config.monitor_tilt && !input.has_tilt)) {
        flags |= MISSING_FEEDBACK;
    }
    for (std::size_t axis = 0; axis < config.dof; ++axis) {
        if (!std::isfinite(input.q[axis]) || !std::isfinite(input.dq[axis])) {
            flags |= NONFINITE;
        }
        if (input.q[axis] < config.q_min[axis] || input.q[axis] > config.q_max[axis]) {
            flags |= HARD_POSITION;
        }
        if (std::abs(input.dq[axis]) > config.dq_max[axis]) {
            flags |= OVER_SPEED;
        }
        if (config.monitor_tau && input.has_tau_meas) {
            if (!std::isfinite(input.tau_meas[axis])) {
                flags |= NONFINITE;
            }
            if (std::abs(input.tau_meas[axis]) >= config.tau_trip[axis]) {
                flags |= OVER_TORQUE;
            }
        }
        if (config.monitor_temp && input.has_temperature) {
            if (!std::isfinite(input.temperature[axis])) {
                flags |= NONFINITE;
            }
            if (input.temperature[axis] >= config.temp_trip[axis]) {
                flags |= OVER_TEMP;
            }
        }
    }
    if (config.monitor_tilt && input.has_tilt) {
        if (!std::isfinite(input.tilt)) {
            flags |= NONFINITE;
        }
        if (input.tilt < 0 || input.tilt > std::numbers::pi) {
            flags |= INVALID_FEEDBACK;
        }
        if (input.tilt >= config.tilt_trip) {
            flags |= OVER_TILT;
        }
    }
    if (flags & NONFINITE) {
        flags |= FILTER_FAILURE;
    }
    return flags;
}
} // namespace

GuardrailPipeline::GuardrailPipeline(const GuardrailConfig& config) : config_(config) {
    config_.validate();
}

GuardrailOutput GuardrailPipeline::step(const GuardrailInput& input) noexcept {
    using Clock = std::chrono::steady_clock;
    // Check feedback first so a faulty sensor can trip even without a new packet.
    const auto& config = config_;
    GuardrailOutput output{};
    output.fault_flags = feedback(config, input);
    if (config.hocbf_enabled || input.num_barriers) {
        output.fault_flags |= barrier_input_faults(config, input);
    }
    const double expected = clock_started_ ? input.t_now - last_time_ : config.nominal_dt;
    // Subtracting two absolute timestamps loses up to a few ulps of precision.
    const double tolerance =
        std::min(1e-5 * std::abs(expected),
                 8 * std::numeric_limits<double>::epsilon() * std::max(1.0, std::abs(input.t_now)));
    const bool clock_ok = std::isfinite(input.t_now) && std::isfinite(input.dt) &&
                          std::isfinite(expected) && expected > 0 && input.dt > 0 &&
                          std::abs(input.dt - expected) <= tolerance;
    watchdog_.update(config, input, output, clock_ok);
    if (!clock_ok) {
        output.fault_flags |= INVALID_TIME;
        if (!std::isfinite(input.t_now) || !std::isfinite(input.dt)) {
            output.fault_flags |= NONFINITE | FILTER_FAILURE;
        }
    }
    // A finite increasing timestamp re-anchors the next cycle even after a bad dt.
    if (std::isfinite(input.t_now) && (!clock_started_ || input.t_now > last_time_)) {
        last_time_ = input.t_now;
        clock_started_ = true;
    }
    constexpr FaultFlags trips = FILTER_FAILURE | EXTERNAL_ESTOP | HARD_POSITION | OVER_TORQUE |
                                 OVER_TEMP | OVER_TILT | MISSING_FEEDBACK | INVALID_FEEDBACK;
    // Recheck a latched numerical failure at the disabled (zero-torque) start point.
    // A persistent solver failure must not accumulate healthy ticks or clear its latch.
    if (fsm_.state() == FsmState::ESTOP && (fsm_.latched() & FILTER_FAILURE) && clock_ok &&
        !(output.fault_flags & trips) && output.command_valid) {
        if (!project_frame(config, input, output.tau_raw, previous_).valid) {
            output.fault_flags |= FILTER_FAILURE;
        }
    }
    output.state = fsm_.advance(input.enable, input.reset, output.command_valid, output.fault_flags,
                                !clock_ok || (output.fault_flags & trips), config.recovery_ticks);
    output.drive_enable = output.state == FsmState::ACTIVE || output.state == FsmState::DEGRADED ||
                          output.state == FsmState::SAFE_DAMPING;
    if (output.drive_enable) {
        Axes target = output.tau_raw;
        for (std::size_t axis = 0; axis < config.dof; ++axis) {
            if (output.state == FsmState::SAFE_DAMPING) {
                target[axis] = -config.kd[axis] * input.dq[axis];
            } else if (output.state == FsmState::DEGRADED) {
                target[axis] *= config.degraded_target_scale;
            }
        }
        const auto start = Clock::now();
        const double rate_scale = output.state == FsmState::DEGRADED ? config.degraded_rate_scale : 1.;
        const auto result = project_frame(config, input, target, previous_, rate_scale);
        output.solve_us = std::chrono::duration<double, std::micro>(Clock::now() - start).count();
        output.qp_iterations = result.qp_iterations;
        output.qp_converged = result.qp_converged;
        bool valid = result.valid;
        if (valid) {
            for (std::size_t axis = 0; axis < config.dof; ++axis) {
                output.dtau_dt[axis] = (result.tau[axis] - previous_[axis]) / input.dt;
                valid = valid && std::isfinite(output.dtau_dt[axis]);
            }
        }
        if (!valid) {
            output.fault_flags |= FILTER_FAILURE;
            fsm_.stop(output.fault_flags);
            output.drive_enable = false;
            output.dtau_dt = {};
        } else {
            if (result.qp_converged) {
                output.hocbf_margin_min = result.hocbf_margin_min;
                output.hocbf_slack = result.hocbf_slack;
                output.barrier_slack = result.barrier_slack;
                for (std::size_t axis = 0; axis < config.dof; ++axis) {
                    if (output.hocbf_slack[axis] > 0) {
                        output.fault_flags |= HOCBF_ACTIVE | SOFT_RELAXED;
                    }
                }
                for (std::size_t row = 0; row < input.num_barriers; ++row) {
                    if (output.barrier_slack[row] > 0) {
                        output.fault_flags |= BARRIER_RELAXED | SOFT_RELAXED;
                    }
                }
            }
            output.tau_safe = result.tau;
            output.position_slack = result.position_slack;
            output.speed_slack = result.speed_slack;
            output.power_slack = result.power_slack;
            output.coupling_slack = result.coupling_slack;
            for (std::size_t axis = 0; axis < config.dof; ++axis) {
                if (output.position_slack[axis] > 0 || output.speed_slack[axis] > 0 ||
                    output.power_slack[axis] > 0 || output.coupling_slack > 0) {
                    output.fault_flags |= SOFT_RELAXED;
                }
            }
        }
    }
    if (config.hocbf_enabled && !output.drive_enable) {
        for (std::size_t axis = 0; axis < config.dof; ++axis) {
            const double margin = minimum_hocbf_margin(config, input, axis);
            if (std::isfinite(margin)) {
                output.hocbf_margin_min[axis] = margin;
            }
        }
    }
    // Disabling returns a zero command. A later re-enable ramps from zero.
    previous_ = output.tau_safe;
    output.state = fsm_.state();
    output.latched_flags = fsm_.latched();
    telemetry_.write_frame([&](TelemetryFrame& frame) noexcept {
        frame.dof = config.dof;
        frame.t_now = input.t_now;
        frame.dt = input.dt;
        // Capacity is zero-initialized and dof is fixed for this pipeline.
        std::copy_n(input.q.begin(), config.dof, frame.q.begin());
        std::copy_n(input.dq.begin(), config.dof, frame.dq.begin());
        frame.output = output;
    });
    return output;
}
} // namespace roboguard
