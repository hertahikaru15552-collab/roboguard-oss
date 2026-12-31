"""Low-level fixed-capacity bindings and a small, explicit control-loop API."""
from ._native import (
    Coupling, FaultFlags, FilterResult, FsmState, GuardrailConfig, GuardrailInput,
    GuardrailOutput, GuardrailPipeline, TelemetryFrame, kMaxBarriers, kMaxDof,
    project, project_frame,
)
from .api import Decision, Guardrail, from_yaml
from .telemetry import export_telemetry

__version__ = "1.0.0rc2"
__all__ = [
    "Coupling", "Decision", "FaultFlags", "FilterResult", "FsmState", "Guardrail",
    "GuardrailConfig", "GuardrailInput", "GuardrailOutput", "GuardrailPipeline",
    "TelemetryFrame", "export_telemetry", "from_yaml", "kMaxBarriers", "kMaxDof",
    "project", "project_frame",
]
