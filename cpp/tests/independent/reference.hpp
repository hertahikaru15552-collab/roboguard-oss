#pragma once
#include "roboguard/types.hpp"

namespace independent {
using namespace roboguard;
struct Bounds {
    double lo, hi;
};
// Validated inputs: q in rad, dq in rad/s, mass > 0, bias in Nm, gains in 1/s.
// Return physical torque bounds before slack or hard clipping.
Bounds compute_hocbf_bounds(double q, double dq, Bounds position, double mass, double bias, double a1,
                            double a2) noexcept;
struct Row {
    std::size_t n{};
    Axes target{}, a{}, lo{}, hi{};
    double b{}, rho{};
};
// Minimize 1/2 ||tau-target||² + rho/2 max(a*tau-b,0)² in the hard box.
// Start lambda=lower=0, upper=+infinity. Each call makes one safeguarded update.
struct Dual {
    double lambda{}, lower{}, upper{};
    Axes tau{};
};
void project_dual_step(const Row&, Dual&) noexcept;
struct Memory {
    bool valid{}, last_reset{};
    std::uint64_t seq{};
    double issue{}, age{};
    FsmState state = FsmState::INIT;
    unsigned healthy{};
    FaultFlags flags{}, latch{};
};
// Oracle domain: monotonic finite local clock and finite feedback/torque.
// enable, t_issue (s), packet order, external_estop and rising reset drive the state.
void evaluate_watchdog_and_fsm(const GuardrailConfig&, const GuardrailInput&, Memory&) noexcept;
} // namespace independent
