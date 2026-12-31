#include "roboguard/guardrail_pipeline.hpp"
#include <algorithm>
#include <chrono>
#include <cmath>
#include <iomanip>
#include <iostream>
#include <string_view>
#include <vector>

using namespace roboguard;

int main(int argc, char** argv) {
    const bool coupled = argc == 2 && std::string_view(argv[1]) == "--total-abs-power";
    const std::string_view mode = argc > 1 ? argv[1] : "";
    const bool multi = mode == "--hocbf-coupled";
    const bool hocbf = mode == "--hocbf" || multi;
    std::size_t barriers = multi ? 8 : 0;
    if (multi && argc == 3 && std::string_view(argv[2]) == "16") {
        barriers = 16;
    } else if (!(argc == 1 || (argc == 2 && (coupled || hocbf)) ||
                 (multi && argc == 3 && std::string_view(argv[2]) == "8"))) {
        return 1;
    }
    using Clock = std::chrono::steady_clock;
    constexpr int warmup = 2000, samples = 100000;
    if (hocbf) {
        std::cout << "barriers,mean_iterations,relaxed_frames,";
    }
    std::cout << "dof,steps,p50_us,p95_us,p99_us,p99_9_us\n";
    for (const std::size_t dof : {6, 12, 29}) {
        GuardrailConfig config(dof);
        config.hocbf_enabled = hocbf;
        if (coupled) {
            config.coupling = Coupling::TOTAL_ABS_POWER;
            config.coupling_limit = 12.0 * dof;
        }
        GuardrailPipeline pipeline(config);
        GuardrailInput input{};
        input.num_barriers = barriers;
        for (std::size_t row = 0; row < barriers; ++row) {
            input.barrier_A[row][row % dof] = 0.8;
            input.barrier_A[row][(row + 1 + row / dof) % dof] = -0.45;
            input.barrier_b[row] = 4. + row % 3;
        }
        std::uint64_t iterations = 0, relaxed = 0;
        input.enable = true;
        input.dt = config.nominal_dt;
        std::vector<double> times;
        times.reserve(samples);
        TelemetryFrame frame{};
        for (int tick = 0; tick < samples + warmup; ++tick) {
            input.t_now = tick * input.dt;
            input.has_command = tick % 500 < 430;
            input.t_issue = input.t_now;
            input.seq_id = tick;
            for (std::size_t axis = 0; axis < dof; ++axis) {
                const double phase = 0.011 * tick + 0.31 * axis;
                input.q[axis] = 1.98 * std::sin(phase);
                input.dq[axis] = (tick % 500 < 50 ? 8.5 : 7.8) * std::cos(phase);
                input.tau_cmd[axis] = 38 * std::sin(phase + 0.7);
            }
            const auto start = Clock::now();
            const auto output = pipeline.step(input);
            const auto elapsed = Clock::now() - start;
            if (output.state == FsmState::ESTOP || (tick >= warmup && !output.drive_enable) ||
                !pipeline.pop_telemetry(frame)) {
                std::cerr << "benchmark failed: dof=" << dof << " tick=" << tick
                          << " flags=" << output.fault_flags
                          << " qp_iterations=" << output.qp_iterations << '\n';
                return 2;
            }
            if (hocbf && tick >= warmup) {
                if (!output.qp_converged) {
                    return 3;
                }
                iterations += output.qp_iterations;
                relaxed += bool(output.fault_flags & BARRIER_RELAXED);
            }
            if (tick >= warmup) {
                times.push_back(std::chrono::duration<double, std::micro>(elapsed).count());
            }
        }
        std::sort(times.begin(), times.end());
        auto percentile = [&](double quantile) {
            return times[std::size_t(std::ceil(quantile * samples)) - 1];
        };
        if (hocbf) {
            std::cout << barriers << ',' << double(iterations) / samples << ',' << relaxed << ',';
        }
        std::cout << dof << ',' << samples << std::fixed << std::setprecision(3) << ','
                  << percentile(.50) << ',' << percentile(.95) << ',' << percentile(.99) << ','
                  << percentile(.999) << '\n';
    }
}
