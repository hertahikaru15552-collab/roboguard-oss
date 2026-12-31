#pragma once

#include <array>
#include <cstddef>
#include <cstdint>
#include <string>

namespace roboguard {

inline constexpr std::size_t kMaxDof = 32;
inline constexpr std::size_t kMaxBarriers = 16;
using BarrierVector = std::array<double, kMaxBarriers>;
using Axes = std::array<double, kMaxDof>;

enum class FsmState : std::uint8_t { INIT, IDLE, ACTIVE, DEGRADED, SAFE_DAMPING, ESTOP };
enum class Coupling { OFF, LINEAR, TOTAL_ABS_POWER };
using FaultFlags = std::uint32_t;
enum Fault : FaultFlags {
    NONFINITE = 1u << 0,
    OVER_TEMP = 1u << 1,
    OVER_TORQUE = 1u << 2,
    OVER_SPEED = 1u << 3,
    OVER_TILT = 1u << 4,
    AGE_SOFT = 1u << 5,
    AGE_HARD = 1u << 6,
    EXTERNAL_ESTOP = 1u << 7,
    STALE_PACKET = 1u << 8,
    SEQ_GAP = 1u << 9,
    INVALID_TIME = 1u << 10,
    HARD_POSITION = 1u << 11,
    FILTER_FAILURE = 1u << 12,
    MISSING_FEEDBACK = 1u << 13,
    SOFT_RELAXED = 1u << 14,
    INVALID_FEEDBACK = 1u << 15,
    // Set only for nonzero HOCBF relaxation (hocbf_slack[axis] > 0).
    // A binding barrier with zero slack does not set this bit.
    HOCBF_ACTIVE = 1u << 16,
    BARRIER_RELAXED = 1u << 17
};

/// Construct profiles before starting the servo. validation_error() is allocation-free.
/// All active axes use SI units. Defaults are for synthetic simulations.
struct GuardrailConfig {
    explicit GuardrailConfig(std::size_t axes = 1);
    /// Returns nullptr on success, otherwise a diagnostic with static lifetime.
    [[nodiscard]] const char* validation_error() const noexcept;
    /// Throws std::invalid_argument on invalid input in exception-enabled builds.
    /// In a no-exception build, check validation_error() before constructing a pipeline.
    void validate() const;

    std::size_t dof;
    std::array<std::string, kMaxDof> joint_names;
    Axes q_min{}, q_soft_min{}, q_soft_max{}, q_max{};
    Axes dq_max{}, tau_max{}, dtau_max{}, power_max{}, kd{}, weight{};
    Axes tau_trip{}, temp_trip{}, coupling_row{};
    double nominal_dt = 0.001, age_soft = 0.010, age_hard = 0.050;
    double tilt_trip = 1.0, slack_weight = 1000, coupling_weight = 100;
    double coupling_limit = 100;
    double degraded_target_scale = 0.5, degraded_rate_scale = 1.0;
    std::uint32_t recovery_ticks = 3, max_iterations = 80;
    bool monitor_tau = false, monitor_temp = false, monitor_tilt = false;
    Coupling coupling = Coupling::OFF;
    bool hocbf_enabled = false;
    Axes hocbf_alpha1{}, hocbf_alpha2{}, default_inertia_diag{};
    double hocbf_slack_weight = 5000., barrier_slack_weight = 5000.;
    std::uint32_t qp_max_iterations = 120;
    double qp_tolerance = 1e-8;
};

/// One local feedback sample and, optionally, a newly delivered planner packet.
/// Do not refresh t_issue or seq_id when the link is silent.
struct GuardrailInput {
    double t_now{}, dt{}, t_issue{}, tilt{}; // Monotonic seconds, step seconds, issue seconds, radians.
    std::uint64_t seq_id{};
    bool has_command{}, enable{}, external_estop{}, reset{};
    bool has_tau_meas{}, has_temperature{}, has_tilt{};
    Axes tau_cmd{}, q{}, dq{}, tau_meas{}, temperature{};
    // When absent, the barrier uses default_inertia_diag and zero bias.
    bool has_dynamics{};
    Axes inertia_diag{}, bias_torque{};
    // Each optional soft row is A[row] dot torque <= b[row].
    std::size_t num_barriers{};
    std::array<Axes, kMaxBarriers> barrier_A{};
    BarrierVector barrier_b{};
};

struct FilterResult {
    bool valid{};
    Axes tau{}, position_slack{}, speed_slack{}, power_slack{};
    double coupling_slack{};
    Axes hocbf_margin_min{}, hocbf_slack{};
    BarrierVector barrier_slack{};
    std::uint32_t qp_iterations{};
    bool qp_converged{};
};

/// One control decision. drive_enable is an independent signal for the adapter.
/// tau_raw is the last accepted request. hocbf_margin_min is the minimum first
/// barrier stage (rad/s), distinct from the signed position gap (rad).
/// Read it with hocbf_slack (N·m), the residual after projection. Only a
/// positive residual on at least one axis sets Fault::HOCBF_ACTIVE.
struct GuardrailOutput {
    FsmState state = FsmState::INIT;
    FaultFlags fault_flags{}, latched_flags{};
    bool command_valid{}, drive_enable{};
    std::uint64_t accepted_seq{}, sequence_gap{}, missing_sequences{}, ticks_without_accept{};
    double plan_age{}, solve_us{},
        coupling_slack{}; // Plan age in seconds. Solver time excludes the FSM.
    Axes tau_raw{}, tau_safe{}, dtau_dt{}, position_slack{}, speed_slack{}, power_slack{};
    Axes hocbf_margin_min{}, hocbf_slack{};
    BarrierVector barrier_slack{};
    std::uint32_t qp_iterations{};
    bool qp_converged{};
};

/// Immutable-by-convention snapshot copied into the bounded SPSC queue.
struct TelemetryFrame {
    std::size_t dof{};
    double t_now{}, dt{};
    Axes q{}, dq{};
    GuardrailOutput output{};
};

} // namespace roboguard
