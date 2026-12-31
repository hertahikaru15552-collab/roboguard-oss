#include "roboguard/watchdog.hpp"
#include <algorithm>
#include <cmath>
#include <limits>

namespace roboguard {
void Watchdog::update(const GuardrailConfig& config, const GuardrailInput& input,
                      GuardrailOutput& output, bool clock_valid) noexcept {
    bool accepted = false;
    auto& flags = output.fault_flags;
    if (clock_valid && input.has_command) {
        const auto end = input.tau_cmd.begin() + config.dof;
        if (!std::isfinite(input.t_issue) ||
            !std::all_of(input.tau_cmd.begin(), end, [](double x) { return std::isfinite(x); })) {
            flags |= NONFINITE | FILTER_FAILURE;
        } else if (input.t_issue > input.t_now) {
            flags |= INVALID_TIME;
        } else if (valid_ && (input.seq_id <= seq_ || input.t_issue < issue_)) {
            flags |= STALE_PACKET;
        } else {
            if (valid_ && input.seq_id - seq_ > 1) {
                flags |= SEQ_GAP;
                output.sequence_gap = input.seq_id - seq_ - 1;
                gaps_ += output.sequence_gap;
            }
            valid_ = accepted = true;
            seq_ = input.seq_id;
            issue_ = input.t_issue;
            std::copy(input.tau_cmd.begin(), end, request_.begin());
        }
    }
    if (accepted) {
        ticks_ = 0;
    } else if (ticks_ < std::numeric_limits<std::uint64_t>::max()) {
        ++ticks_;
    }
    output.command_valid = valid_;
    output.accepted_seq = seq_;
    output.missing_sequences = gaps_;
    output.ticks_without_accept = ticks_;
    output.tau_raw = request_;
    if (clock_valid && valid_) {
        age_ = input.t_now - issue_;
    }
    output.plan_age = age_;
    if (!std::isfinite(output.plan_age)) {
        flags |= NONFINITE | FILTER_FAILURE;
    }
    if (output.plan_age >= config.age_hard) {
        flags |= AGE_HARD;
    } else if (output.plan_age >= config.age_soft) {
        flags |= AGE_SOFT;
    }
}
} // namespace roboguard
