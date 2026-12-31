// Additional release test. No timing assertions under instrumentation.
#include <roboguard/roboguard.hpp>

#include <algorithm>
#include <array>
#include <cmath>
#include <iostream>
#include <random>
#include <stdexcept>
#include <thread>

namespace {
using namespace roboguard;

void require(bool condition, const char* message) {
    if (!condition) {
        throw std::runtime_error(message);
    }
}

void exercise_pipeline(std::size_t dof, std::mt19937_64& random) {
    auto config = uniform_config(dof, 24, 12, 55, 8, 11);
    config.degraded_rate_scale = 0.65;
    config.degraded_target_scale = 0.5;
    GuardrailPipeline guard(config);
    GuardrailInput input{};
    input.dt = 0.001;
    input.has_dynamics = true;
    input.num_barriers = std::min(dof / 2, kMaxBarriers);
    for (std::size_t row = 0; row < input.num_barriers; ++row) {
        input.barrier_A[row][2 * row] = 1.0;
        input.barrier_A[row][2 * row + 1] = -0.4;
        input.barrier_b[row] = 0.5;
    }
    std::uniform_real_distribution<double> sample(-1, 1);
    Axes previous{};
    std::array<unsigned, 6> occupancy{};
    for (unsigned tick = 0; tick < 5000; ++tick) {
        input.t_now = input.t_issue = tick * input.dt;
        input.seq_id = tick;
        input.enable = tick % 307 != 306;
        input.has_command = tick % 200 < 130;
        input.external_estop = tick % 500 == 17;
        input.reset = tick % 500 == 30;
        for (std::size_t axis = 0; axis < dof; ++axis) {
            input.q[axis] = sample(random) * 1.99;
            input.dq[axis] = sample(random) * 7.99;
            input.tau_cmd[axis] = sample(random) * 100;
            input.inertia_diag[axis] = 1.1 + sample(random);
            input.bias_torque[axis] = sample(random) * 3;
        }
        const auto result = guard.step(input);
        ++occupancy.at(static_cast<std::size_t>(result.state));
        require(!(result.fault_flags & FILTER_FAILURE), "unexpected solver failure");
        const double rate_scale = result.state == FsmState::DEGRADED ? config.degraded_rate_scale : 1.;
        for (std::size_t axis = 0; axis < dof; ++axis) {
            const double torque = result.tau_safe[axis];
            if (result.drive_enable) {
                require(result.qp_converged, "unconverged command");
                require(std::abs(torque) <= config.tau_max[axis], "torque bound");
                require(std::abs(torque - previous[axis]) <=
                            config.dtau_max[axis] * input.dt * rate_scale,
                        "slew bound");
            } else {
                require(torque == 0, "nonzero disabled output");
            }
        }
        previous = result.tau_safe;
    }
    require(guard.dropped() == 5000 - 256, "overflow accounting");
    for (const auto state : {FsmState::IDLE, FsmState::ACTIVE, FsmState::DEGRADED,
                             FsmState::SAFE_DAMPING, FsmState::ESTOP}) {
        require(occupancy.at(static_cast<std::size_t>(state)) > 0, "missing state");
    }
}

void exercise_spsc() {
    struct Message {
        std::uint64_t sequence;
        std::array<std::uint64_t, 16> copies;
    };
    RingBuffer<Message, 256> fifo;
    constexpr unsigned messages = 100000;
    std::thread producer([&] {
        Message frame{};
        for (std::uint64_t sequence = 1; sequence <= messages; ++sequence) {
            frame.sequence = sequence;
            frame.copies.fill(sequence);
            // Retry in this test to verify all payloads. Production never waits for telemetry.
            while (!fifo.push(frame)) {
                std::this_thread::yield();
            }
        }
    });
    Message frame{};
    bool correct = true;
    for (std::uint64_t sequence = 1; sequence <= messages; ++sequence) {
        while (!fifo.pop(frame)) {
            std::this_thread::yield();
        }
        correct &= frame.sequence == sequence;
        for (const auto value : frame.copies) {
            correct &= value == sequence;
        }
    }
    producer.join();
    require(correct && !fifo.pop(frame), "inconsistent SPSC transfer");
}
} // namespace

int main() {
    std::mt19937_64 random(783112);
    for (std::size_t dof : {1, 2, 6, 12, 29, 32}) {
        exercise_pipeline(dof, random);
    }
    exercise_spsc();
    std::cout << "seed=783112 pipeline_frames=30000 spsc_messages=100000 checks=passed\n";
}
