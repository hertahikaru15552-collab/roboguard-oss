// Compile the exact C++ snippet captured from the browser, once per HOCBF mode.
#include "snippet.cpp"
#include <algorithm>
#include <cmath>
#include <iostream>

struct TestDrive {
    bool enabled = false;
    unsigned writes = 0;
    unsigned disables = 0;
    roboguard::Axes last{};

    void write(const roboguard::Axes& torque) {
        last = torque;
        enabled = true;
        ++writes;
    }
    void disable() {
        enabled = false;
        ++disables;
    }
};

int main() {
    constexpr bool expected_hocbf = EXPECT_HOCBF != 0;
    if (profile.dof != 6 || profile.hocbf_enabled != expected_hocbf || profile.tau_max[5] != 12.5 ||
        profile.dtau_max[5] != 750. || profile.q_min[0] != -1.6 || profile.q_max[5] != 1.6 ||
        std::abs(profile.q_soft_max[5] - 1.2) > 1e-12 || profile.hocbf_alpha1[5] != 7.5 ||
        profile.hocbf_alpha2[5] != 10 || profile.age_soft != 0.014 || profile.age_hard != 0.060 ||
        profile.nominal_dt != 0.002) {
        return 1;
    }

    TestDrive drive;
    for (unsigned tick = 0; tick < 20; ++tick) {
        control_tick(drive, tick);
        roboguard::TelemetryFrame snapshot{};
        if (!guard.pop_telemetry(snapshot)) {
            return 2;
        }
        const auto& result = snapshot.output;
        if (snapshot.dt != 0.002 || snapshot.t_now != tick * snapshot.dt || result.plan_age != 0. ||
            result.accepted_seq != tick || result.fault_flags != 0) {
            return 3;
        }
        if (drive.enabled != (tick > 0) || result.drive_enable != drive.enabled ||
            result.qp_converged != (expected_hocbf && drive.enabled)) {
            return 4;
        }
        for (std::size_t axis = 0; axis < profile.dof; ++axis) {
            const double expected = std::min(8., 1.5 * tick);
            if (std::abs(drive.last[axis] - expected) > 1e-9 ||
                drive.last[axis] != result.tau_safe[axis]) {
                return 5;
            }
        }
    }
    if (drive.disables != 1 || drive.writes != 19) {
        return 6;
    }
    std::cout << "Generated C++: hocbf=" << expected_hocbf
              << " frames=20 disable=1 writes=19 period_ms=2 passed\n";
}
