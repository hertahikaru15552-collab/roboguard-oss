from roboguard import Guardrail
guard = Guardrail(dof=1, tau_max=8)
for tick, seq in enumerate([0, 1, 2, 3] + [3] * 60 + list(range(64, 74))):
    out = guard.step([40], [0], [0], now=tick / 1000, issued=seq / 1000, seq=seq)
    print(f"{tick:2} ms  age={out.age_ms:2.0f} ms  {out.state.name:12}  40 -> {out.tau[0]:4.1f} Nm  drive={out.drive_enable}")
