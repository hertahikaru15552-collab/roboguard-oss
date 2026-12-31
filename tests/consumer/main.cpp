#include <iostream>
#include <roboguard/guardrail_pipeline.hpp>

int main() {
    roboguard::GuardrailConfig config(2);
    config.hocbf_enabled = true;
    roboguard::GuardrailPipeline guard(config);
    roboguard::GuardrailInput sample{};
    sample.dt = config.nominal_dt;
    sample.has_command = sample.enable = true;
    sample.tau_cmd[0] = 15.0;
    if (guard.step(sample).drive_enable) {
        return 1;
    }
    sample.t_now = sample.t_issue = sample.dt;
    sample.seq_id = 1;
    const auto output = guard.step(sample);
    if (!output.drive_enable || output.tau_safe[0] != 1.0) {
        return 2;
    }
    std::cout << "RoboGuard::core linked and limited the first active tick.\n";
}
