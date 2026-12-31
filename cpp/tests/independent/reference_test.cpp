#include "reference.hpp"
#include "roboguard/fsm.hpp"
#include "roboguard/hocbf_qp.hpp"
#include "roboguard/watchdog.hpp"
#include <Eigen/Core>
#include <cmath>
#include <cstdio>
#include <cstdlib>
#include <gtest/gtest.h>
#include <limits>

namespace independent {
void start_count() noexcept;
std::size_t stop_count() noexcept;

TEST(Independent, TwoSidedBrakeTorque) {
    GuardrailConfig c(1);
    c.hocbf_enabled = true;
    c.hocbf_alpha1[0] = 2.5;
    c.hocbf_alpha2[0] = 4.;
    GuardrailInput f{};
    f.has_dynamics = true;
    f.dt = .1;
    for (double sign : {-1., 1.}) {
        for (double m : {.7, 1.5, 2.}) {
            f.q[0] = sign * 1.4;
            f.dq[0] = sign * 2.8;
            f.bias_torque[0] = .3;
            f.inertia_diag[0] = m;
            const auto bounds = compute_hocbf_bounds(f.q[0], f.dq[0], {-2, 2}, m, .3, 2.5, 4.);
            Axes target{sign * 8.};
            auto ref = project_frame(c, f, target, {});
            ASSERT_TRUE(ref.valid);
            ASSERT_GT(ref.hocbf_slack[0], 0.);
            const double boundary = sign > 0 ? bounds.hi : bounds.lo;
            EXPECT_LT(std::abs(boundary - (ref.tau[0] - sign * ref.hocbf_slack[0])), 1e-6);
        }
    }
}

TEST(Independent, BoxAndCoupledRow) {
    GuardrailConfig c(3);
    GuardrailInput f{};
    f.dt = .001;
    f.num_barriers = 1;
    f.barrier_A[0] = {1., -.8, .35};
    Row row{3, {}, f.barrier_A[0], {-1, -1, -1}, {1, 1, 1}, 0, c.barrier_slack_weight};
    for (int k = 0; k < 120; ++k) {
        row.b = f.barrier_b[0] = 1.4 * std::sin(.13 * k) - .6;
        row.target = {3. * std::cos(.17 * k), 2. * std::sin(.09 * k), .4};
        Dual d{0, 0, std::numeric_limits<double>::infinity(), {}};
        for (int i = 0; i < 65; ++i) {
            project_dual_step(row, d);
        }
        const auto ref = project_frame(c, f, row.target, {});
        ASSERT_TRUE(ref.valid);
        for (unsigned i = 0; i < row.n; ++i) {
            ASSERT_LT(std::abs(d.tau[i] - ref.tau[i]), 1e-6) << k << " axis " << i;
        }
        ASSERT_LT(std::abs(d.lambda / row.rho - ref.barrier_slack[0]), 1e-6);
    }
}

TEST(Independent, PacketAgeLatchAndRecovery) {
    Watchdog watchdog;
    Fsm fsm;
    GuardrailConfig c;
    GuardrailInput f{};
    Memory m;
    c.age_soft = .010;
    c.age_hard = .020;
    unsigned states = 0;
    for (unsigned k = 0; k < 65; ++k) {
        f.t_now = f.t_issue = k * .001;
        f.seq_id = k;
        f.enable = true;
        f.has_command = k < 4 || k >= 34;
        if (k == 4 || k == 5) {
            f.has_command = true;
            f.seq_id = 2;
            f.t_issue = .002;
        }
        if (k == 42) {
            f.t_issue = f.t_now + .001;
        }
        f.external_estop = k == 46;
        f.reset = (k >= 46 && k <= 52) || k == 55;
        GuardrailOutput out{};
        watchdog.update(c, f, out);
        if (f.external_estop) {
            out.fault_flags |= EXTERNAL_ESTOP;
        }
        auto state = fsm.advance(f.enable, f.reset, out.command_valid, out.fault_flags,
                                 f.external_estop, c.recovery_ticks);
        evaluate_watchdog_and_fsm(c, f, m);
        ASSERT_EQ(m.state, state) << k;
        ASSERT_EQ(m.flags, out.fault_flags);
        ASSERT_EQ(m.latch, fsm.latched());
        ASSERT_EQ(m.seq, out.accepted_seq);
        ASSERT_DOUBLE_EQ(m.age, out.plan_age);
        states |= 1u << static_cast<unsigned>(state);
    }
    EXPECT_EQ(states, 62u); // IDLE through ESTOP visited.
}

TEST(Independent, HotPathHeap) {
    // Confirm the probe is live before interpreting a zero in an optimized build.
    void* (*volatile probe_new)(std::size_t) = ::operator new;
    void* (*volatile probe_malloc)(std::size_t) = std::malloc;
    start_count();
    auto* p = probe_new(32);
    auto* q = probe_malloc(32);
    const auto positive_control = stop_count();
    ::operator delete(p);
    std::free(q);
    ASSERT_GE(positive_control, 2u);
    GuardrailConfig c(3);
    GuardrailInput f{};
    Memory m;
    Row row{3, {1, 2, 3}, {1, 1, 1}, {-2, -2, -2}, {2, 2, 2}, 1, 5000};
    double checksum = 0;
    const bool previous = Eigen::internal::is_malloc_allowed();
    Eigen::internal::set_is_malloc_allowed(false);
    start_count();
    for (int k = 0; k < 10000; ++k) {
        f.has_command = f.enable = true;
        f.t_now = f.t_issue = k * .001;
        f.seq_id = k;
        auto bounds = compute_hocbf_bounds(.4, .3, {-2, 2}, 1., 0., 3., 8.);
        Dual d{0, 0, std::numeric_limits<double>::infinity(), {}};
        project_dual_step(row, d);
        evaluate_watchdog_and_fsm(c, f, m);
        checksum += bounds.hi + d.tau[0] + m.age;
    }
    auto calls = stop_count();
    Eigen::internal::set_is_malloc_allowed(previous);
    std::printf("independent steps=10000 allocation_calls=%zu positive_control=%zu\n", calls,
                positive_control);
    EXPECT_EQ(calls, 0u);
    EXPECT_GT(checksum, 0.);
}
} // namespace independent
