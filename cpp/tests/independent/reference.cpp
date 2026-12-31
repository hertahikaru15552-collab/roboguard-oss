#include "reference.hpp"
#include <algorithm>
#include <cmath>

namespace independent {
Bounds compute_hocbf_bounds(double q, double dq, Bounds position, double mass, double bias, double a1,
                            double a2) noexcept {
    const double velocity = (a1 + a2) * dq;
    const double stiffness = a1 * a2;
    // psi2 = h'' + (a1+a2) h' + a1*a2*h >= 0, applied to each signed gap.
    return {bias + mass * (-velocity - stiffness * (q - position.lo)),
            bias + mass * (-velocity + stiffness * (position.hi - q))};
}

void project_dual_step(const Row& row, Dual& dual) noexcept {
    double residual = -row.b - dual.lambda / row.rho;
    double curvature = 1 / row.rho;
    for (std::size_t i = 0; i < row.n; ++i) {
        const double free = row.target[i] - dual.lambda * row.a[i];
        residual += row.a[i] * std::clamp(free, row.lo[i], row.hi[i]);
        if (free > row.lo[i] && free < row.hi[i]) {
            curvature += row.a[i] * row.a[i];
        }
    }
    // The residual decreases monotonically. A bracket survives active-set changes.
    if (std::abs(residual) > 1e-13 && (dual.lambda > 0 || residual > 0)) {
        if (residual > 0) {
            dual.lower = dual.lambda;
        } else {
            dual.upper = dual.lambda;
        }
        const double candidate = std::max(0., dual.lambda + residual / curvature);
        if (candidate == 0 && dual.lower == 0) {
            dual.lambda = 0;
        } else if (candidate <= dual.lower || candidate >= dual.upper) {
            dual.lambda = (dual.lower + dual.upper) * .5;
        } else {
            dual.lambda = candidate;
        }
    }
    for (std::size_t i = 0; i < row.n; ++i) {
        dual.tau[i] = std::clamp(row.target[i] - dual.lambda * row.a[i], row.lo[i], row.hi[i]);
    }
}

void evaluate_watchdog_and_fsm(const GuardrailConfig& cfg, const GuardrailInput& in,
                               Memory& m) noexcept {
    m.flags = 0;
    if (in.has_command) {
        if (in.t_issue > in.t_now) {
            m.flags |= INVALID_TIME;
        } else if (m.valid && (in.seq_id <= m.seq || in.t_issue < m.issue)) {
            m.flags |= STALE_PACKET;
        } else {
            if (m.valid && in.seq_id - m.seq > 1) {
                m.flags |= SEQ_GAP;
            }
            m.valid = true;
            m.seq = in.seq_id;
            m.issue = in.t_issue;
        }
    }
    m.age = m.valid ? in.t_now - m.issue : 0.;
    if (m.age >= cfg.age_hard) {
        m.flags |= AGE_HARD;
    } else if (m.age >= cfg.age_soft) {
        m.flags |= AGE_SOFT;
    }
    const bool rising = in.reset && !m.last_reset;
    m.last_reset = in.reset;
    const bool fresh = m.valid && !(m.flags & (AGE_SOFT | AGE_HARD));
    const bool clean = fresh && !(m.flags & (INVALID_TIME | STALE_PACKET | SEQ_GAP));
    if (!clean) {
        m.healthy = 0;
    } else if (m.healthy < cfg.recovery_ticks) {
        ++m.healthy;
    }

    if (in.external_estop) {
        m.flags |= EXTERNAL_ESTOP;
        m.latch |= m.flags;
        m.healthy = 0;
        m.state = FsmState::ESTOP;
    } else if (m.state == FsmState::ESTOP) {
        m.latch |= m.flags;
        if (rising && m.healthy == cfg.recovery_ticks) {
            m.latch = 0;
            m.state = FsmState::IDLE;
        }
    } else if (!in.enable || m.state == FsmState::INIT) {
        m.state = FsmState::IDLE;
    } else if (m.state == FsmState::IDLE) {
        if (fresh) {
            m.state = FsmState::ACTIVE;
        }
    } else if (m.flags & AGE_HARD) {
        m.state = FsmState::SAFE_DAMPING;
        m.healthy = 0;
    } else if (m.state == FsmState::SAFE_DAMPING) {
        if (m.healthy == cfg.recovery_ticks) {
            m.state = FsmState::DEGRADED;
            m.healthy = 0;
        }
    } else if (m.flags & AGE_SOFT) {
        m.state = FsmState::DEGRADED;
        m.healthy = 0;
    } else if (m.state == FsmState::DEGRADED && m.healthy == cfg.recovery_ticks) {
        m.state = FsmState::ACTIVE;
    }
}
} // namespace independent
