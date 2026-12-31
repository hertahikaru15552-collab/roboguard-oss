#include <gtest/gtest.h>
#include <roboguard/roboguard.hpp>

#include <limits>
#include <stdexcept>
#include <string>

namespace roboguard {
namespace {

TEST(Config, DiagnosticAndThrowingApiAgree) {
    const GuardrailConfig valid(32);
    static_assert(noexcept(valid.validation_error()));
    EXPECT_EQ(valid.validation_error(), nullptr);
    for (std::size_t axis = 0; axis < valid.dof; ++axis) {
        EXPECT_EQ(valid.joint_names[axis], "joint_" + std::to_string(axis));
    }
    const auto reject = [&](auto invalidate) {
        auto invalid = valid;
        invalidate(invalid);
        const char* message = invalid.validation_error();
        ASSERT_NE(message, nullptr);
        try {
            invalid.validate();
            FAIL() << "validate() should throw for " << message;
        } catch (const std::invalid_argument& error) {
            EXPECT_STREQ(error.what(), message);
        }
    };
    reject([](auto& config) { config.dof = kMaxDof + 1; });
    reject([](auto& config) { config.qp_tolerance = 0; });
    reject([](auto& config) { config.age_soft = config.age_hard; });
    reject([](auto& config) { config.coupling = static_cast<Coupling>(42); });
    reject([](auto& config) {
        config.coupling = Coupling::TOTAL_ABS_POWER;
        config.coupling_limit = 0;
    });
    reject([](auto& config) { config.hocbf_alpha2[30] = -1; });
    reject([](auto& config) { config.joint_names[31] = config.joint_names[0]; });
    reject([](auto& config) { config.tau_max[31] = std::numeric_limits<double>::quiet_NaN(); });
}

TEST(Config, UniformProfilesMatchLegacyAndPythonConventions) {
    const auto original = uniform_config(6, 24., 10., 50., 8., 9.);
    EXPECT_TRUE(original.hocbf_enabled);
    EXPECT_DOUBLE_EQ(original.nominal_dt, 0.001);
    EXPECT_DOUBLE_EQ(original.dtau_max[5], 1000.);
    EXPECT_DOUBLE_EQ(original.q_soft_max[5], 1.5);
    const auto extended = uniform_config(6, 24., 10., 50., 8., 9., 600., 1.6, 2., false);
    EXPECT_FALSE(extended.hocbf_enabled);
    EXPECT_DOUBLE_EQ(extended.nominal_dt, 0.002);
    EXPECT_DOUBLE_EQ(extended.dtau_max[5], 600.);
    EXPECT_DOUBLE_EQ(extended.q_max[5], 1.6);
    EXPECT_DOUBLE_EQ(extended.q_min[0], -1.6);
    EXPECT_DOUBLE_EQ(extended.q_soft_max[0], 1.2);
    EXPECT_DOUBLE_EQ(extended.q_soft_min[5], -1.2);
    EXPECT_THROW(uniform_config(2, 12., 10., 50., 8., 8., 600., 0., 1., true), std::invalid_argument);
}

TEST(Hocbf, FlagTracksPositiveSlackOnly) {
    GuardrailConfig config(1);
    config.hocbf_enabled = true;
    GuardrailPipeline guard(config);
    GuardrailInput input{};
    input.dt = config.nominal_dt;
    input.enable = input.has_command = true;
    input.q[0] = 1.75;
    input.dq[0] = 1.; // For gains 8, 8 the upper torque bound is exactly zero.
    guard.step(input);
    input.seq_id = 1;
    input.t_now = input.t_issue = input.dt;
    const auto binding = guard.step(input);
    ASSERT_TRUE(binding.drive_enable && binding.qp_converged);
    EXPECT_DOUBLE_EQ(binding.hocbf_margin_min[0], 1.);
    EXPECT_DOUBLE_EQ(binding.hocbf_slack[0], 0.);
    EXPECT_EQ(binding.fault_flags & HOCBF_ACTIVE, 0u);
    input.seq_id = 2;
    input.t_now = input.t_issue = 2 * input.dt;
    input.tau_cmd[0] = 5.;
    const auto relaxed = guard.step(input);
    ASSERT_TRUE(relaxed.drive_enable && relaxed.qp_converged);
    EXPECT_GT(relaxed.hocbf_slack[0], 0.);
    EXPECT_NE(relaxed.fault_flags & HOCBF_ACTIVE, 0u);
}
} // namespace
} // namespace roboguard
