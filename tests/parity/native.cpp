// Stream the same binary64 vectors into either the installed reference archive
// or the extracted core. Deliberately independent of the WebAssembly bridge.
#include <roboguard/guardrail_pipeline.hpp>

#include <array>
#include <iostream>
#include <span>

int main() {
    using namespace roboguard;
    std::array<double, 15> profile{};
    std::cin.read(reinterpret_cast<char*>(profile.data()), sizeof(profile));
    if (!std::cin || profile[0] < 1 || profile[0] > kMaxDof) {
        return 2;
    }
    const auto dof = static_cast<std::size_t>(profile[0]);
    GuardrailConfig config(dof);
    config.hocbf_enabled = profile[1] != 0;
    config.tau_max.fill(profile[2]);
    config.dtau_max.fill(profile[3]);
    config.q_min.fill(-profile[4]);
    config.q_max.fill(profile[4]);
    config.q_soft_min.fill(-profile[4] * profile[5]);
    config.q_soft_max.fill(profile[4] * profile[5]);
    config.dq_max.fill(profile[6]);
    config.power_max.fill(profile[7]);
    config.kd.fill(profile[8]);
    config.age_soft = profile[9] / 1000.;
    config.age_hard = profile[10] / 1000.;
    config.hocbf_alpha1.fill(profile[11]);
    config.hocbf_alpha2.fill(profile[12]);
    config.degraded_target_scale = profile[13];
    if (profile[14]) {
        config.coupling = Coupling::TOTAL_ABS_POWER;
        config.coupling_limit = 12. * dof;
    }
    GuardrailPipeline guard(config);
    std::array<double, 704> encoded{};
    while (std::cin.read(reinterpret_cast<char*>(encoded.data()), sizeof(encoded))) {
        GuardrailInput sample{};
        sample.t_now = encoded[0];
        sample.dt = encoded[1];
        sample.t_issue = encoded[2];
        sample.seq_id = static_cast<std::uint64_t>(encoded[3]);
        sample.has_command = encoded[4];
        sample.enable = encoded[5];
        sample.external_estop = encoded[6];
        sample.reset = encoded[7];
        sample.has_dynamics = encoded[8];
        sample.num_barriers = static_cast<std::size_t>(encoded[9]);
        if (sample.num_barriers > kMaxBarriers) {
            return 3;
        }
        auto cursor = encoded.begin() + 16;
        for (std::size_t joint = 0; joint < dof; ++joint) {
            sample.q[joint] = *cursor++;
            sample.dq[joint] = *cursor++;
            sample.tau_cmd[joint] = *cursor++;
            sample.inertia_diag[joint] = *cursor++;
            sample.bias_torque[joint] = *cursor++;
        }
        cursor = encoded.begin() + 176;
        for (std::size_t row = 0; row < sample.num_barriers; ++row) {
            sample.barrier_b[row] = *cursor++;
            for (double& coefficient : sample.barrier_A[row]) {
                coefficient = *cursor++;
            }
        }
        const auto result = guard.step(sample);
        std::array<double, 288> values{double(result.state),
                                       double(result.fault_flags),
                                       double(result.latched_flags),
                                       double(result.command_valid),
                                       double(result.drive_enable),
                                       double(result.accepted_seq),
                                       double(result.sequence_gap),
                                       double(result.missing_sequences),
                                       double(result.ticks_without_accept),
                                       result.plan_age,
                                       result.coupling_slack,
                                       double(result.qp_iterations),
                                       double(result.qp_converged)};
        auto destination = values.begin() + 16;
        for (std::size_t joint = 0; joint < dof; ++joint) {
            for (const auto* series : {&result.tau_raw, &result.tau_safe, &result.dtau_dt,
                                       &result.position_slack, &result.speed_slack, &result.power_slack,
                                       &result.hocbf_margin_min, &result.hocbf_slack}) {
                *destination++ = (*series)[joint];
            }
        }
        destination = values.begin() + 272;
        for (double slack : result.barrier_slack) {
            *destination++ = slack;
        }
        std::cout.write(reinterpret_cast<const char*>(values.data()), sizeof(values));
    }
    return std::cin.eof() && !std::cin.gcount() && std::cout ? 0 : 4;
}
