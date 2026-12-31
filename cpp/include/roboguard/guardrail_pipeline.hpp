#pragma once
#include "roboguard/fsm.hpp"
#include "roboguard/ring_buffer.hpp"
#include "roboguard/watchdog.hpp"

namespace roboguard {
/// Owns a fixed-size 256-frame telemetry queue and mutable control history.
/// Allocate the pipeline once, with sufficient storage, outside the control loop.
/// A single producer calls step(). A single consumer may pop telemetry concurrently.
class GuardrailPipeline {
public:
    explicit GuardrailPipeline(const GuardrailConfig&);
    /// No heap allocation on the tested path. Fatal faults disable output immediately.
    GuardrailOutput step(const GuardrailInput&) noexcept;
    bool pop_telemetry(TelemetryFrame& frame) noexcept { return telemetry_.pop(frame); }
    /// Number of new frames rejected while the queue was full.
    std::uint64_t dropped() const noexcept { return telemetry_.dropped(); }
    FsmState state() const noexcept { return fsm_.state(); }

private:
    GuardrailConfig config_;
    Watchdog watchdog_;
    Fsm fsm_;
    RingBuffer<TelemetryFrame, 256> telemetry_;
    bool clock_started_{};
    double last_time_{};
    Axes previous_{};
};
} // namespace roboguard
