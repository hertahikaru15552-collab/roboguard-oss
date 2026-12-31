#pragma once
#include "roboguard/types.hpp"
#include <algorithm>
#include <cmath>
#include <limits>
#include <numeric>

namespace roboguard::detail {
// Each soft row contributes rho/2 * max(0, a*t-b)^2.
struct Row {
    double a{}, b{};
    double slack(double torque) const { return std::max(0.0, a * torque - b); }
};
struct Segment {
    double lo, hi, slope, rhs, coupling_gradient;
};
template <bool Dynamics> struct AxisData {
    Row position{}, speed{}, power{};
    double coefficient{};
    std::array<Segment, Dynamics ? 7 : 5> pieces;
    std::size_t count{};

    double solve(double lambda) const {
        for (std::size_t piece_index = 0; piece_index < count; ++piece_index) {
            const auto& segment = pieces[piece_index];
            const double x = (segment.rhs - lambda * segment.coupling_gradient) / segment.slope;
            if (!std::isfinite(x)) {
                return std::numeric_limits<double>::quiet_NaN();
            }
            if (x <= segment.hi || piece_index + 1 == count) {
                return std::clamp(x, segment.lo, segment.hi);
            }
        }
        return std::numeric_limits<double>::quiet_NaN();
    }
};

template <bool Dynamics>
bool prepare(AxisData<Dynamics>& axis, const GuardrailConfig& config, std::size_t axis_index, double q,
             double velocity, double target, double previous, double dt, double rate_scale,
             const std::array<Row, 2>& cbf = {}) {
    const double cap = config.tau_max[axis_index];
    const double step = (config.dtau_max[axis_index] * dt) * rate_scale;
    if (!std::isfinite(q) || !std::isfinite(velocity) || !std::isfinite(target) ||
        !std::isfinite(previous) || !std::isfinite(step) || std::abs(previous) > cap) {
        return false;
    }
    double lo = std::max(-cap, previous - step);
    double hi = std::min(cap, previous + step);
    // Round inward if floating-point addition put an endpoint beyond the hard rate.
    if (previous - lo > step) {
        lo = std::nextafter(lo, previous);
    }
    if (hi - previous > step) {
        hi = std::nextafter(hi, previous);
    }
    if (!(lo <= hi)) {
        return false;
    }

    if (q >= config.q_soft_max[axis_index]) {
        const double fraction =
            (config.q_max[axis_index] - q) / (config.q_max[axis_index] - config.q_soft_max[axis_index]);
        axis.position = {1, cap * std::clamp(fraction, 0.0, 1.0)};
    } else if (q <= config.q_soft_min[axis_index]) {
        const double fraction =
            (q - config.q_min[axis_index]) / (config.q_soft_min[axis_index] - config.q_min[axis_index]);
        axis.position = {-1, cap * std::clamp(fraction, 0.0, 1.0)};
    }
    if (std::abs(velocity) >= config.dq_max[axis_index]) {
        axis.speed = {std::copysign(1.0, velocity), 0};
    }
    axis.power = {velocity, config.power_max[axis_index]};
    const bool absolute = config.coupling == Coupling::TOTAL_ABS_POWER;
    axis.coefficient = absolute ? std::abs(velocity) : config.coupling_row[axis_index];
    if (config.coupling == Coupling::OFF) {
        axis.coefficient = 0;
    }

    if constexpr (!Dynamics) {
        // If no outward force in this box can engage a penalty, the old
        // piecewise objective has exactly one segment with the tracking slope.
        const auto inactive = [lo, hi](const Row& row) {
            return row.a * (row.a < 0 ? lo : hi) <= row.b;
        };
        if (config.coupling == Coupling::OFF && inactive(axis.position) && inactive(axis.speed) &&
            inactive(axis.power)) {
            const double rhs = config.weight[axis_index] * target;
            if (!std::isfinite(rhs)) {
                return false;
            }
            axis.pieces[axis.count++] = {lo, hi, config.weight[axis_index], rhs, 0.};
            return true;
        }
    }
    // Three ordinary hinge breakpoints, two optional HOCBF hinges, plus zero
    // for the absolute-power subgradient. The two box ends complete the partition.
    std::array<double, Dynamics ? 8 : 6> knots{lo};
    std::size_t knot_count = 1;
    auto insert = [&](double x) {
        if (!(lo < x && x < hi)) {
            return;
        }
        std::size_t pos = knot_count;
        while (pos > 0 && knots[pos - 1] > x) {
            knots[pos] = knots[pos - 1];
            --pos;
        }
        knots[pos] = x;
        ++knot_count;
    };
    const std::array rows{axis.position, axis.speed, axis.power};
    for (const Row& row : rows) {
        if (row.a != 0) {
            insert(row.b / row.a);
        }
    }
    if constexpr (Dynamics) {
        for (const Row& row : cbf) {
            if (row.a != 0) {
                insert(row.b / row.a);
            }
        }
    }
    if (absolute) {
        insert(0);
    }
    knots[knot_count++] = hi;
    for (std::size_t piece_index = 1; piece_index < knot_count; ++piece_index) {
        if (knots[piece_index] == knots[piece_index - 1] && lo < hi) {
            continue;
        }
        const double mid = std::midpoint(knots[piece_index - 1], knots[piece_index]);
        double slope = config.weight[axis_index], rhs = slope * target;
        for (const Row& row : rows) {
            if (row.a * mid > row.b) {
                slope += config.slack_weight * row.a * row.a;
                rhs += config.slack_weight * row.a * row.b;
            }
        }
        if constexpr (Dynamics) {
            for (const auto& row : cbf) {
                if (row.a * mid > row.b) {
                    slope += config.hocbf_slack_weight * row.a * row.a;
                    rhs += config.hocbf_slack_weight * row.a * row.b;
                }
            }
        }
        if (!std::isfinite(slope) || !std::isfinite(rhs)) {
            return false;
        }
        const double a = absolute && mid < 0 ? -axis.coefficient : axis.coefficient;
        axis.pieces[axis.count++] = {knots[piece_index - 1], knots[piece_index], slope, rhs, a};
    }
    return true;
}
} // namespace roboguard::detail
