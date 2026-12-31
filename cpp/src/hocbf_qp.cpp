#include "roboguard/hocbf_qp.hpp"
#include "projection_axis.hpp"
#include "roboguard/safety_filter.hpp"

namespace roboguard {
FaultFlags barrier_input_faults(const GuardrailConfig& config, const GuardrailInput& input) noexcept {
    if (input.num_barriers > kMaxBarriers) {
        return INVALID_FEEDBACK | FILTER_FAILURE;
    }
    if (config.hocbf_enabled && input.has_dynamics) {
        for (std::size_t axis = 0; axis < config.dof; ++axis) {
            if (!std::isfinite(input.inertia_diag[axis]) || !std::isfinite(input.bias_torque[axis])) {
                return NONFINITE | FILTER_FAILURE;
            }
            if (input.inertia_diag[axis] <= 0) {
                return INVALID_FEEDBACK | FILTER_FAILURE;
            }
        }
    }
    for (std::size_t row = 0; row < input.num_barriers; ++row) {
        if (!std::isfinite(input.barrier_b[row])) {
            return NONFINITE | FILTER_FAILURE;
        }
        for (std::size_t axis = 0; axis < config.dof; ++axis) {
            if (!std::isfinite(input.barrier_A[row][axis])) {
                return NONFINITE | FILTER_FAILURE;
            }
        }
    }
    return 0;
}

namespace {
// The optional linear or absolute-power group occupies one extra dual coordinate.
constexpr std::size_t capacity = kMaxBarriers + 1;
using Dual = std::array<double, capacity>;
using Gram = std::array<Dual, capacity>;

struct Problem {
    const GuardrailConfig& config;
    const GuardrailInput& input;
    std::array<detail::AxisData<true>, kMaxDof> axes;
    Axes lower{}, upper{};
    std::size_t rows;
    bool absolute;

    double bound(std::size_t row) const {
        return row < input.num_barriers ? input.barrier_b[row] : config.coupling_limit;
    }
    double weight(std::size_t row) const {
        return row < input.num_barriers ? config.barrier_slack_weight : config.coupling_weight;
    }
    double coefficient(std::size_t row, std::size_t axis_index, double torque) const {
        if (row < input.num_barriers) {
            return input.barrier_A[row][axis_index];
        }
        return absolute ? std::copysign(std::abs(input.dq[axis_index]), torque)
                        : config.coupling_row[axis_index];
    }

    // Minimize each scalar Lagrangian exactly. At the abs-power kink or a
    // clamped endpoint the local derivative of the minimizer can be zero.
    bool evaluate(const Dual& lambda, Axes& torque, Axes& inverse_curvature, Dual& gradient) const {
        Axes shift{};
        for (std::size_t row = 0; row < input.num_barriers; ++row) {
            for (std::size_t axis_index = 0; axis_index < config.dof; ++axis_index) {
                shift[axis_index] += lambda[row] * input.barrier_A[row][axis_index];
            }
        }
        const double group = config.coupling == Coupling::OFF ? 0. : lambda[input.num_barriers];
        for (std::size_t axis_index = 0; axis_index < config.dof; ++axis_index) {
            const auto& axis = axes[axis_index];
            for (std::size_t piece = 0; piece < axis.count; ++piece) {
                const auto& segment = axis.pieces[piece];
                const double root =
                    (segment.rhs - shift[axis_index] - group * segment.coupling_gradient) /
                    segment.slope;
                if (!std::isfinite(root)) {
                    return false;
                }
                if (root <= segment.hi || piece + 1 == axis.count) {
                    torque[axis_index] = std::clamp(root, segment.lo, segment.hi);
                    inverse_curvature[axis_index] =
                        (root > segment.lo && root < segment.hi) ? 1. / segment.slope : 0.;
                    break;
                }
            }
        }
        for (std::size_t row = 0; row < rows; ++row) {
            double value = 0.;
            for (std::size_t axis_index = 0; axis_index < config.dof; ++axis_index) {
                value += coefficient(row, axis_index, torque[axis_index]) * torque[axis_index];
            }
            gradient[row] = lambda[row] / weight(row) + (bound(row) - value);
            if (!std::isfinite(gradient[row])) {
                return false;
            }
        }
        return true;
    }
};

// Restricted positive definite Newton system. Delete a blocking coordinate
// at zero and refactor until the direction is feasible at the current face.
bool direction(const Problem& problem, const Dual& lambda, const Dual& gradient, const Axes& torque,
               const Axes& inverse_curvature, Dual& delta) {
    std::array<std::size_t, capacity> free_rows{};
    std::size_t dimension = 0;
    for (std::size_t row = 0; row < problem.rows; ++row) {
        if (lambda[row] > 0 || gradient[row] < 0) {
            free_rows[dimension++] = row;
        }
    }
    while (dimension > 0) {
        Gram cholesky;
        Dual rhs{};
        for (std::size_t i = 0; i < dimension; ++i) {
            const auto row = free_rows[i];
            rhs[i] = -gradient[row];
            for (std::size_t j = 0; j <= i; ++j) {
                double entry = i == j ? 1. / problem.weight(row) : 0.;
                for (std::size_t axis = 0; axis < problem.config.dof; ++axis) {
                    entry += problem.coefficient(row, axis, torque[axis]) * inverse_curvature[axis] *
                             problem.coefficient(free_rows[j], axis, torque[axis]);
                }
                for (std::size_t column = 0; column < j; ++column) {
                    entry -= cholesky[i][column] * cholesky[j][column];
                }
                if (i == j) {
                    if (!(entry > 0) || !std::isfinite(entry)) {
                        return false;
                    }
                    cholesky[i][j] = std::sqrt(entry);
                } else {
                    cholesky[i][j] = entry / cholesky[j][j];
                    rhs[i] -= cholesky[i][j] * rhs[j];
                }
            }
            rhs[i] /= cholesky[i][i];
        }
        delta.fill(0.);
        std::size_t blocked = dimension;
        for (std::size_t i = dimension; i-- > 0;) {
            for (std::size_t j = i + 1; j < dimension; ++j) {
                rhs[i] -= cholesky[j][i] * delta[free_rows[j]];
            }
            delta[free_rows[i]] = rhs[i] / cholesky[i][i];
            if (lambda[free_rows[i]] == 0 && delta[free_rows[i]] < 0) {
                blocked = i;
            }
        }
        if (blocked == dimension) {
            return true;
        }
        free_rows[blocked] = free_rows[--dimension];
    }
    return false;
}

// A coordinate sweep can leave a nearly singular combination of active faces
// without throttling every multiplier to the first blocking coordinate.
bool coordinate_sweep(const Problem& problem, Dual& lambda, Axes& torque, Axes& inverse_curvature) {
    Dual gradient{};
    for (std::size_t row = 0; row < problem.rows; ++row) {
        const double previous = lambda[row];
        lambda[row] = 0.;
        if (!problem.evaluate(lambda, torque, inverse_curvature, gradient)) {
            return false;
        }
        if (gradient[row] >= 0) {
            continue;
        }
        double lo = 0., hi = -gradient[row] * problem.weight(row);
        if (!std::isfinite(hi)) {
            return false;
        }
        lambda[row] = std::clamp(previous, lo, hi);
        for (int iteration = 0; iteration < 48; ++iteration) {
            if (!problem.evaluate(lambda, torque, inverse_curvature, gradient)) {
                return false;
            }
            if (std::abs(gradient[row]) <= problem.config.qp_tolerance) {
                break;
            }
            if (gradient[row] > 0) {
                hi = lambda[row];
            } else {
                lo = lambda[row];
            }
            double curvature = 1. / problem.weight(row);
            for (std::size_t axis = 0; axis < problem.config.dof; ++axis) {
                const double coefficient = problem.coefficient(row, axis, torque[axis]);
                curvature += inverse_curvature[axis] * coefficient * coefficient;
            }
            const double next = lambda[row] - gradient[row] / curvature;
            lambda[row] = next > lo && next <= hi && iteration % 3 != 2 ? next : std::midpoint(lo, hi);
        }
    }
    return true;
}

// Solve the nonnegative dual. Failure to meet the residual tolerance is reported
// to the caller, which suppresses partial solutions and latches ESTOP.
bool solve(const Problem& problem, const Axes& previous, FilterResult& output) {
    Dual lambda{}, gradient{}, delta{};
    // Previous torque is always in the hard box. Even permanently conflicting
    // rows then start near their nonzero penalty multipliers at short dt.
    for (std::size_t row = 0; row < problem.rows; ++row) {
        double previous_value = 0.;
        for (std::size_t axis = 0; axis < problem.config.dof; ++axis) {
            previous_value += problem.coefficient(row, axis, previous[axis]) * previous[axis];
        }
        lambda[row] = problem.weight(row) * std::max(0., previous_value - problem.bound(row));
    }
    Axes inverse_curvature{};
    for (std::uint32_t iteration = 0; iteration < problem.config.qp_max_iterations; ++iteration) {
        output.qp_iterations = iteration + 1;
        if (!problem.evaluate(lambda, output.tau, inverse_curvature, gradient)) {
            return false;
        }
        bool converged = true;
        for (std::size_t row = 0; row < problem.rows; ++row) {
            const double residual =
                lambda[row] > 0 ? std::abs(gradient[row]) : std::max(0., -gradient[row]);
            converged &= residual <= problem.config.qp_tolerance;
        }
        if (converged) {
            return true;
        }
        if (iteration >= 10 && iteration % 5 == 0) {
            if (!coordinate_sweep(problem, lambda, output.tau, inverse_curvature)) {
                return false;
            }
            continue;
        }
        if (!direction(problem, lambda, gradient, output.tau, inverse_curvature, delta)) {
            return false;
        }
        double step = 1.;
        for (std::size_t row = 0; row < problem.rows; ++row) {
            if (delta[row] < 0) {
                step = std::min(step, -lambda[row] / delta[row]);
            }
        }
        // For a piecewise quadratic dual the directional derivative is monotone.
        // Keep a full Newton step unless it overshoots the line minimum.
        Dual trial{};
        auto derivative = [&](double alpha) {
            for (std::size_t row = 0; row < problem.rows; ++row) {
                trial[row] = (delta[row] < 0 && alpha >= -lambda[row] / delta[row])
                                 ? 0.
                                 : std::max(0., lambda[row] + alpha * delta[row]);
            }
            Dual trial_gradient{};
            if (!problem.evaluate(trial, output.tau, inverse_curvature, trial_gradient)) {
                return std::numeric_limits<double>::quiet_NaN();
            }
            return std::inner_product(trial_gradient.begin(), trial_gradient.begin() + problem.rows,
                                      delta.begin(), 0.);
        };
        const double initial_slope =
            std::inner_product(gradient.begin(), gradient.begin() + problem.rows, delta.begin(), 0.);
        const double end_slope = derivative(step);
        if (!std::isfinite(end_slope) || !(initial_slope < 0)) {
            return false;
        }
        if (end_slope > -1e-8 * initial_slope) {
            double lo = 0., hi = step;
            double g_lo = initial_slope, g_hi = end_slope;
            for (int probe = 0; probe < 26; ++probe) {
                // Secant interpolation is exact within a quadratic piece.
                // Periodic bisection also handles widely separated curvatures.
                const double mid =
                    (probe % 3 == 2) ? std::midpoint(lo, hi) : lo + (hi - lo) * (-g_lo / (g_hi - g_lo));
                const double slope = derivative(mid);
                if (!std::isfinite(slope)) {
                    return false;
                }
                if (std::abs(slope) < -1e-9 * initial_slope) {
                    break;
                }
                if (slope > 0) {
                    hi = mid;
                    g_hi = slope;
                } else {
                    lo = mid;
                    g_lo = slope;
                }
            }
        }
        lambda = trial;
    }
    return false;
}
} // namespace

FilterResult project_frame(const GuardrailConfig& config, const GuardrailInput& input,
                           const Axes& target, const Axes& previous, double scale) noexcept {
    if (!config.hocbf_enabled && input.num_barriers == 0) {
        return project(config, input.q, input.dq, target, previous, input.dt, scale);
    }
    FilterResult output{};
    if (!config.dof || config.dof > kMaxDof || !(scale > 0 && scale <= 1) || !std::isfinite(input.dt) ||
        input.dt <= 0 || barrier_input_faults(config, input)) {
        return output;
    }
    Problem problem{config,
                    input,
                    {},
                    {},
                    {},
                    input.num_barriers + (config.coupling != Coupling::OFF),
                    config.coupling == Coupling::TOTAL_ABS_POWER};
    for (std::size_t axis = 0; axis < config.dof; ++axis) {
        std::array<detail::Row, 2> barriers{};
        if (config.hocbf_enabled) {
            const double inertia =
                input.has_dynamics ? input.inertia_diag[axis] : config.default_inertia_diag[axis];
            const double bias = input.has_dynamics ? input.bias_torque[axis] : 0.;
            // Each signed position gap h obeys h_ddot + (a1+a2) h_dot + a1*a2 h >= 0
            // before slack. Substitute inertia * q_ddot = torque - bias.
            const double alpha1 = config.hocbf_alpha1[axis], alpha2 = config.hocbf_alpha2[axis];
            const double upper_gap = config.q_max[axis] - input.q[axis],
                         lower_gap = input.q[axis] - config.q_min[axis];
            problem.upper[axis] =
                bias + inertia * (alpha1 * alpha2 * upper_gap - (alpha1 + alpha2) * input.dq[axis]);
            problem.lower[axis] =
                bias - inertia * (alpha1 * alpha2 * lower_gap + (alpha1 + alpha2) * input.dq[axis]);
            output.hocbf_margin_min[axis] = minimum_hocbf_margin(config, input, axis);
            if (!std::isfinite(problem.upper[axis]) || !std::isfinite(problem.lower[axis]) ||
                !std::isfinite(output.hocbf_margin_min[axis])) {
                return output;
            }
            barriers = {detail::Row{1, problem.upper[axis]}, detail::Row{-1, -problem.lower[axis]}};
        }
        if (!detail::prepare(problem.axes[axis], config, axis, input.q[axis], input.dq[axis],
                             target[axis], previous[axis], input.dt, scale, barriers)) {
            return output;
        }
    }
    if (!solve(problem, previous, output)) {
        return output;
    }
    for (std::size_t axis = 0; axis < config.dof; ++axis) {
        const double torque = output.tau[axis];
        output.position_slack[axis] = problem.axes[axis].position.slack(torque);
        output.speed_slack[axis] = problem.axes[axis].speed.slack(torque);
        output.power_slack[axis] = problem.axes[axis].power.slack(torque);
        if (config.hocbf_enabled) {
            output.hocbf_slack[axis] =
                std::max({0., torque - problem.upper[axis], problem.lower[axis] - torque});
        }
        if (!std::isfinite(output.power_slack[axis]) || !std::isfinite(output.hocbf_slack[axis])) {
            return output;
        }
    }
    for (std::size_t row = 0; row < problem.rows; ++row) {
        double sum = 0.;
        for (std::size_t axis = 0; axis < config.dof; ++axis) {
            sum += problem.coefficient(row, axis, output.tau[axis]) * output.tau[axis];
        }
        const double slack = std::max(0., sum - problem.bound(row));
        if (!std::isfinite(slack)) {
            return output;
        }
        if (row < input.num_barriers) {
            output.barrier_slack[row] = slack;
        } else {
            output.coupling_slack = slack;
        }
    }
    output.qp_converged = output.valid = true;
    return output;
}
} // namespace roboguard
