"""Independent bounded least-squares oracle for the torque/slack QP (SciPy BVLS)."""
from pathlib import Path

import numpy as np
from scipy.optimize import lsq_linear

import roboguard as rg


def reference(u, w, lo, hi, A, b, rho):
    # min_y>=0 (A*x - b + y)^2 eliminates y to give the squared positive part.
    # Rows which cannot activate anywhere in the box do not affect the minimizer.
    possible = (np.maximum(A, 0) @ hi + np.minimum(A, 0) @ lo) > b
    A, b, rho = A[possible], b[possible], rho[possible]
    n, m = len(u), len(b)
    root = np.sqrt(rho)
    design = np.block([[np.diag(np.sqrt(w)), np.zeros((n, m))],
                       [root[:, None] * A, np.diag(root)]])
    fit = lsq_linear(design, np.r_[np.sqrt(w)*u, root*b],
                     bounds=(np.r_[lo, np.zeros(m)], np.r_[hi, np.full(m, np.inf)]),
                     method="bvls", tol=1e-14, max_iter=300)
    if not fit.success:
        raise RuntimeError(fit.message)
    x = fit.x[:n]
    x = np.where(abs(x-lo) < 1e-11, lo, np.where(abs(x-hi) < 1e-11, hi, x))
    # Independently reconstruct the dual hinge multipliers and the normal cone.
    grad = w*(x-u) + A.T @ (rho*np.maximum(A@x-b, 0.))
    residual = np.where(x<=lo, np.minimum(grad, 0.), np.where(x>=hi, np.maximum(grad, 0.), grad))
    return x, np.max(abs(residual))


def sample(rng, k):
    group = k % 4
    n = (32 if k%101==0 else int(rng.integers(2, 10)))
    m = 16 if group==3 else int(rng.integers(0, 8))
    c, f = rg.GuardrailConfig(n), rg.GuardrailInput()
    c.hocbf_enabled = True
    f.has_dynamics = k%7 != 0
    f.num_barriers = m
    f.dt = 0.001 if group==2 else rng.uniform(.003, .04)
    q = rng.uniform(-1.9, 1.9, n)
    v = rng.uniform(-9, 9, n)
    inertia = 10**rng.uniform(-4, 2, n) if group==3 else rng.uniform(.1, 5, n)
    bias = rng.uniform(-5, 5, n) if f.has_dynamics else np.zeros(n)
    a1, a2 = rng.uniform(2, 9, (2,n))
    cap, rate = rng.uniform(8, 45, n), rng.uniform(500, 2500, n)
    w = rng.uniform(.6, 3, n)
    u, prev = rng.uniform(-1.5, 1.5, n)*cap, rng.uniform(-.9, .9, n)*cap
    if group in (1, 2):
        side = rng.choice([-1, 1], n)
        q = side*(2-rng.uniform(0, .04, n))
        v = side*rng.uniform(1, 10, n)
        if group==2:
            prev = .85*side*cap
    A = rng.normal(0, 1/np.sqrt(n), (m,n))
    bounds = rng.uniform(-8, 8, m)
    if group==3:
        A[-1] = A[0] + 1e-7*A[-1]   # nearly dependent rows
        A[-2] = -A[0]
        bounds[[0,-2,-1]] = [-2.,-2.,-1.99]
    f.q[:n], f.dq[:n] = q, v
    f.inertia_diag[:n], f.bias_torque[:n] = inertia,bias
    c.default_inertia_diag[:n] = inertia if not f.has_dynamics else 1.
    c.hocbf_alpha1[:n], c.hocbf_alpha2[:n] = a1, a2
    c.tau_max[:n], c.dtau_max[:n], c.weight[:n] = cap, rate, w
    c.power_max[:n] = power = rng.uniform(10, 60, n)
    f.barrier_A[:m,:n], f.barrier_b[:m] = A, bounds
    eye = np.eye(n)
    hi_cbf = bias+inertia*(a2*(a1*(2-q)-v)-a1*v)
    lo_cbf = bias-inertia*(a2*(a1*(2+q)+v)+a1*v)
    pos = np.where(abs(q)>=1.5, np.sign(q), 0.)
    speed = np.where(abs(v)>=8, np.sign(v), 0.)
    rows = np.vstack([pos[:,None]*eye, speed[:,None]*eye, v[:,None]*eye, eye, -eye, A])
    rhs = np.r_[cap*np.clip((2-abs(q))/.5,0,1), np.zeros(n), power, hi_cbf, -lo_cbf, bounds]
    weights = np.repeat([c.slack_weight,c.hocbf_slack_weight,c.barrier_slack_weight], [3*n,2*n,m])
    lo, hi = np.maximum(-cap,prev-rate*f.dt), np.minimum(cap,prev+rate*f.dt)
    if k%5==0:
        row = rng.uniform(-1,1,n)
        c.coupling, c.coupling_limit = rg.Coupling.LINEAR, 2.
        c.coupling_row[:n] = row
        rows, rhs, weights = np.vstack([rows,row]), np.r_[rhs,2.], np.r_[weights,c.coupling_weight]
    elif group==2:
        # On this narrow box every torque retains its sign. The legacy absolute
        # power budget is an exact affine row here; a GTest covers a zero crossing.
        assert np.all(lo*hi > 0.)
        row = np.sign(lo)*abs(v)
        c.coupling, c.coupling_limit = rg.Coupling.TOTAL_ABS_POWER, 10.
        rows, rhs, weights = np.vstack([rows,row]), np.r_[rhs,10.], np.r_[weights,c.coupling_weight]
    expected, kkt = reference(u,w,lo,hi,rows,rhs,weights)
    result = rg.project_frame(c,f,u,prev)
    assert result.valid and result.qp_converged, (k,"solver",result.qp_iterations)
    x = np.array(result.tau[:n])
    assert np.all(abs(x)<=cap) and np.all(abs(x-prev)<=rate*f.dt)
    error = np.max(abs(x-expected))
    np.testing.assert_allclose(result.hocbf_margin_min[:n], np.minimum(a1*(2-q)-v,a1*(2+q)+v))
    np.testing.assert_allclose(result.hocbf_slack[:n], np.maximum.reduce([x-hi_cbf,lo_cbf-x,np.zeros(n)]), atol=1e-9)
    np.testing.assert_allclose(result.barrier_slack[:m], np.maximum(A@x-bounds,0), atol=1e-10)
    assert error < 1e-6 and kkt < 5e-7, (k,error,kkt)
    return error,kkt,result.qp_iterations


def check_telemetry():
    from tempfile import TemporaryDirectory
    c, f = rg.GuardrailConfig(2), rg.GuardrailInput()
    c.hocbf_enabled = f.enable = f.has_command = True
    f.dt = .001
    f.num_barriers = 1
    f.barrier_A[0,:2], f.barrier_b[0] = [1., .5], -3.
    pipe = rg.GuardrailPipeline(c)
    pipe.step(f)
    f.t_now = f.t_issue = f.dt
    f.seq_id = 1
    out = pipe.step(f)
    assert out.qp_converged and out.fault_flags & int(rg.FaultFlags.BARRIER_RELAXED)
    frames = pipe.drain_telemetry()
    with TemporaryDirectory() as tmp:
        for suffix in ("npy", "csv"):
            file = Path(tmp)/("frames."+suffix)
            rg.export_telemetry(file, frames, 2, include_qp=True)
            data = np.load(file) if suffix=="npy" else np.genfromtxt(
                file, delimiter=",", names=True, dtype=None, encoding="utf-8")
            assert data["qp_iterations"][-1] == out.qp_iterations
            assert data["qp_converged"][-1]
            assert data["barrier_slack_0"][-1] == out.barrier_slack[0]
            assert data["hocbf_margin_min_1_rad_s"][-1] == out.hocbf_margin_min[1]


if __name__=="__main__":
    check_telemetry()
    rng=np.random.default_rng(602029)
    stats=np.array([sample(rng,k) for k in range(2000)])
    for i,name in enumerate(("random","boundary","slew_conflict","16_rows_ill_conditioned")):
        print(f"{name}: frames=500 max_abs_error_Nm={stats[i::4,0].max():.9g}")
    print(f"seed=602029 frames=2000 max_abs_error_Nm={stats[:,0].max():.9g} "
          f"oracle_max_KKT={stats[:,1].max():.9g} max_iterations={stats[:,2].max():.0f}")
