#include "roboguard/guardrail_pipeline.hpp"
#include "roboguard/hocbf_qp.hpp"
#include <cmath>
#include <cstdio>
#include <gtest/gtest.h>
#include <limits>

namespace roboguard {
namespace {
TEST(Hocbf, Configuration) {
    GuardrailConfig c(2);
    c.hocbf_enabled = true;
    for (auto field : {&GuardrailConfig::hocbf_alpha1, &GuardrailConfig::hocbf_alpha2,
                       &GuardrailConfig::default_inertia_diag}) {
        auto bad = c;
        (bad.*field)[1] = 0;
        EXPECT_THROW(bad.validate(), std::invalid_argument);
    }
    for (auto field : {&GuardrailConfig::hocbf_slack_weight, &GuardrailConfig::barrier_slack_weight,
                       &GuardrailConfig::qp_tolerance}) {
        auto bad = c;
        bad.*field = std::numeric_limits<double>::infinity();
        EXPECT_THROW(bad.validate(), std::invalid_argument);
    }
    c.qp_max_iterations = 0;
    EXPECT_THROW(c.validate(), std::invalid_argument);
}

TEST(Hocbf, BrakeBeforeEitherLimit) {
    for (double sign : {-1., 1.}) {
        for (bool enabled : {false, true}) {
            GuardrailConfig c(1);
            c.hocbf_enabled = enabled;
            c.hocbf_alpha1[0] = c.hocbf_alpha2[0] = 4.;
            c.default_inertia_diag[0] = 4.;
            c.dtau_max[0] = 40000.;
            GuardrailPipeline pipe(c);
            GuardrailInput f{};
            f.dt = .001;
            f.q[0] = sign;
            f.dq[0] = 3. * sign;
            f.has_command = f.enable = true;
            bool hit = false;
            double peak = 0.;
            for (int k = 0; k < 3000; ++k) {
                f.seq_id = k;
                f.t_issue = f.t_now = k * f.dt;
                auto out = pipe.step(f);
                if (out.state == FsmState::ESTOP) {
                    ASSERT_TRUE(out.fault_flags & HARD_POSITION);
                    hit = true;
                    break;
                }
                f.dq[0] += f.dt * out.tau_safe[0] / 4.;
                f.q[0] += f.dt * f.dq[0];
                peak = std::max(peak, std::abs(f.q[0]));
            }
            std::printf("braking: sign=%g hocbf=%d max_abs_q=%.9f final_dq=%.9f hard_trip=%d\n", sign,
                        int(enabled), peak, f.dq[0], int(hit));
            EXPECT_EQ(hit, !enabled);
            if (enabled) {
                EXPECT_LT(peak, 2.);
                EXPECT_LT(std::abs(f.dq[0]), .001);
            }
        }
    }
}

TEST(Hocbf, SlewConflictAndTelemetry) {
    GuardrailConfig c(1);
    c.hocbf_enabled = true;
    GuardrailPipeline pipe(c);
    GuardrailInput f{};
    f.has_command = f.enable = f.has_dynamics = true;
    f.dt = .001;
    f.inertia_diag[0] = 2.;
    f.bias_torque[0] = 5.;
    f.q[0] = 1.99;
    f.dq[0] = 3.;
    f.tau_cmd[0] = 30.;
    const auto idle = pipe.step(f);
    EXPECT_FALSE(idle.drive_enable);
    EXPECT_NEAR(idle.hocbf_margin_min[0], 8. * .01 - 3., 1e-12);
    f.seq_id = 1;
    f.t_now = f.t_issue = .001;
    const auto o = pipe.step(f);
    EXPECT_TRUE(o.drive_enable && o.qp_converged);
    EXPECT_TRUE(o.fault_flags & HOCBF_ACTIVE);
    EXPECT_FALSE(o.fault_flags & FILTER_FAILURE);
    EXPECT_DOUBLE_EQ(o.tau_safe[0], -1.);
    EXPECT_NEAR(o.hocbf_margin_min[0], 8 * .01 - 3, 1e-12);
    EXPECT_NEAR(o.hocbf_slack[0], -1. - (5. + 2. * (64. * .01 - 16. * 3.)), 1e-11);
    TelemetryFrame frame{};
    ASSERT_TRUE(pipe.pop_telemetry(frame));
    ASSERT_TRUE(pipe.pop_telemetry(frame));
    EXPECT_EQ(frame.output.hocbf_slack, o.hocbf_slack);
}

TEST(Hocbf, SimultaneousRowsWithoutDynamics) {
    GuardrailConfig c(3);
    GuardrailInput f{};
    f.dt = .1;
    f.num_barriers = 2;
    f.barrier_A[0] = {1, 1, 0};
    f.barrier_A[1] = {0, 1, 1};
    f.barrier_b = {1, 1};
    const Axes target{3, 3, 3};
    const auto r = project_frame(c, f, target, {});
    ASSERT_TRUE(r.qp_converged);
    const double lambda = 5. / (3. + 1. / c.barrier_slack_weight);
    EXPECT_NEAR(r.tau[0], 3. - lambda, 1e-10);
    EXPECT_NEAR(r.tau[1], 3. - 2. * lambda, 1e-10);
    EXPECT_NEAR(r.tau[2], 3. - lambda, 1e-10);
    EXPECT_NEAR(r.barrier_slack[1], lambda / c.barrier_slack_weight, 1e-10);
    c.qp_max_iterations = 1;
    EXPECT_FALSE(project_frame(c, f, target, {}).valid);
}

// Reproduces a cold-start corner from the full 16-row microbenchmark.
TEST(Hocbf, NearParallelRowsAtNarrowBoxCorner) {
    GuardrailConfig c(6);
    c.hocbf_enabled = true;
    GuardrailInput f{};
    f.dt = .001;
    f.num_barriers = 16;
    f.q = {-1.9602178311241572, -1.9519500183963061, -1.7575972273914804,
           -1.3956876655697112, -.90072320660328709, -.31989022807730916};
    f.dq = {-1.0998323278900675, 1.30827697200528,   3.5916644861890177,
            5.5326483519222123,  6.9461890256283496, 7.6975296318326158};
    const Axes target{-32.225444654145704, -24.546240743136121, -14.526973494221057,
                      -3.1228083116410135, 8.5790631192374356,  19.463067924873496};
    const Axes prev{14.42244308476724,  14.627429657561485, 15.645202554269913,
                    13.875319859222422, 14.738522393243251, 15.653275468679016};
    for (std::size_t k = 0; k < 16; ++k) {
        f.barrier_A[k][k % 6] = .8;
        f.barrier_A[k][(k + 1 + k / 6) % 6] = -.45;
        f.barrier_b[k] = 4. + k % 3;
    }
    const auto r = project_frame(c, f, target, prev);
    ASSERT_TRUE(r.valid && r.qp_converged);
    for (std::size_t i = 0; i < 6; ++i) {
        EXPECT_LE(std::abs(r.tau[i] - prev[i]), 1.);
    }
}

TEST(Hocbf, AbsolutePowerKinkAndLinearRow) {
    GuardrailConfig c(3);
    c.hocbf_enabled = true;
    c.coupling = Coupling::TOTAL_ABS_POWER;
    c.coupling_limit = 3. - 3. / c.coupling_weight;
    GuardrailInput f{};
    f.dt = .1;
    f.dq = {1, 1, 1};
    f.num_barriers = 1;
    f.barrier_A[0] = {1, 1, 1};
    f.barrier_b[0] = -1. - 1. / c.barrier_slack_weight;
    auto r = project_frame(c, f, {5, 2.5, -4}, {});
    ASSERT_TRUE(r.qp_converged);
    EXPECT_NEAR(r.tau[0], 1., 1e-8);
    EXPECT_NEAR(r.tau[1], 0., 1e-8);
    EXPECT_NEAR(r.tau[2], -2., 1e-8);
}

TEST(Hocbf, InvalidDynamicsAndBarriersLatchEvenAtStartup) {
    for (int fault = 0; fault < 5; ++fault) {
        GuardrailConfig c(2);
        c.hocbf_enabled = true;
        c.recovery_ticks = 1;
        GuardrailPipeline pipe(c);
        GuardrailInput f{};
        f.dt = .001;
        f.enable = f.has_command = f.has_dynamics = true;
        f.inertia_diag.fill(1);
        f.num_barriers = 1;
        const double nan = std::numeric_limits<double>::quiet_NaN();
        if (fault == 0) {
            f.inertia_diag[0] = -1;
        }
        if (fault == 1) {
            f.inertia_diag[1] = nan;
        }
        if (fault == 2) {
            f.bias_torque[1] = nan;
        }
        if (fault == 3) {
            f.barrier_A[0][1] = nan;
        }
        if (fault == 4) {
            f.num_barriers = kMaxBarriers + 1;
        }
        auto o = pipe.step(f);
        EXPECT_EQ(o.state, FsmState::ESTOP);
        EXPECT_TRUE(o.latched_flags & FILTER_FAILURE);
        EXPECT_FALSE(o.drive_enable);
        f.t_now = f.t_issue = .001;
        ++f.seq_id;
        f.reset = true;
        EXPECT_EQ(pipe.step(f).state, FsmState::ESTOP);
        f.has_dynamics = false;
        f.num_barriers = 0;
        f.reset = false;
        f.t_now = f.t_issue = .002;
        ++f.seq_id;
        EXPECT_EQ(pipe.step(f).state, FsmState::ESTOP);
        f.reset = true;
        f.t_now = f.t_issue = .003;
        ++f.seq_id;
        EXPECT_EQ(pipe.step(f).state, FsmState::IDLE);
    }
}
} // namespace
} // namespace roboguard
