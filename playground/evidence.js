// Only archived MuJoCo results enter this view. No live state is imported.
(() => {
  "use strict";
  const { text } = Labels;
  const { models, modes, bench, paired } = RoboGuardArchive;
  const container = document.getElementById("archive-content");
  const names = {
    tilted_wipe: ["Tilted wipe", "倾斜面擦拭"], near_singular: ["Near singularity", "近腕奇异"],
    trot: ["Trot", "对角小跑"], support: ["Support", "支撑"], turn: ["Turn", "转向"], landing: ["Landing", "落地"],
    nominal: ["Nominal", "无故障"], jitter: ["Jitter", "通信抖动"], loss: ["Packet loss", "丢包"],
    blackout: ["Blackout", "通信中断"], replayCase: ["Replay", "旧包重放"], noise: ["Noise", "传感噪声"],
    payload: ["Payload", "负载变化"], combined: ["Combined faults", "组合故障"],
    stiff_contact: ["Stiff contact", "高刚度接触"], dry: ["Dry surface", "干燥表面"],
    steep_dry: ["Steep dry surface", "陡斜干燥面"], wrist_blackout: ["Wrist blackout", "腕部断连"],
    burst_replay: ["Burst loss + replay", "突发丢包和重放"], push_reverse: ["Reverse push", "反向推扰"],
    slippery_push: ["Low friction + push", "低摩擦和推扰"], rough_push: ["Rough ground + push", "粗糙地面和推扰"],
    delayed_push: ["Delay + push", "延迟和推扰"], extreme: ["Extreme", "极端扰动"],
    d00_blackout_200ms: ["200 ms blackout", "断连 200 ms"], d40_loss_replay: ["40 ms + loss + replay", "40 ms 延迟、丢包和重放"],
    PASS: ["Pass", "通过"], DEGRADED_SAFE: ["Safe degradation", "安全降级"],
    FALL: ["Fall", "跌倒"], FAIL_TORQUE_SPIKE: ["Torque spike", "力矩尖峰"], FAIL_LIMIT_HIT: ["Limit hit", "越限"],
    FAIL_CONTACT_LOSS: ["Contact loss", "失去接触"], FAIL_SINGULARITY: ["Singular tracking", "奇异跟踪失败"],
    FAIL_ESTOP: ["E-stop", "急停"], TRACKING_LOSS: ["Tracking loss", "跟踪失败"],
  };
  Labels.register({
    ...names,
    archiveTitle: ["352 archived MuJoCo trials", "352 次 MuJoCo 历史试验"],
    archiveNote: ["88 conditions × 4 independent closed loops. Separate from the live 2R simulation.",
      "88 个工况 × 4 条独立闭环。历史归档与实时 2R 沙盒分开统计。"],
    caseCount: ["conditions", "个工况"], trials: ["trials", "次试验"],
    outcomes: ["Outcomes", "试验结局"], other: ["Other", "其他结局"], inspect: ["Select a cell to inspect a trial", "选择任意色块查看试验"],
    timing: ["Historical step() latency", "历史 step() 耗时"],
    timingNote: ["Release · 29 axes · 100,000 calls per row", "Release · 29 轴 · 每组 10 万次调用"],
    rows: ["Coupled rows", "耦合行数"], host: ["Host microbenchmark · No deadline guarantee", "主机微基准 · 不保证截止时间"],
    mode: ["Mode", "模式"], verdict: ["Result", "结局"], peak: ["Peak slew", "变化率峰值"],
    enabled: ["Drive on", "使能时长"], fall: ["Fall time", "跌倒时刻"], case: ["Condition", "工况"],
    trackingError: ["Tracking RMSE", "跟踪 RMSE"], force: ["Force RMSE", "力 RMSE"],
    medianSlew: ["Median peak slew", "峰值变化率中位数"],
    sevenAxes: ["7 axes", "7 轴"],
    pairedCut: ["Median paired reduction", "逐对降幅中位数"],
    pairedHelp: ["Match the same task and condition. Take the median of 1 − V2 / Raw across pairs. The peak values are separate column medians.",
      "同任务、同工况配对。每对先算 1 − V2 / Raw，再取中位数。峰值列分别给出两组中位数。"],
    hazardArm: ["Spikes + limit hits", "尖峰与越限"],
    hazardLeg: ["Falls", "跌倒"],
    worstScope: ["D₃ maxima occur in different cases (Raw · Extreme, V2 · Delay 16 ms).",
      "D₃ 最大值来自不同工况（Raw 极端扰动，V2 延迟 16 ms）。"],
    spikeCount: ["spikes", "次尖峰"],
    hitCount: ["limit hits", "次越限"],
    worstLoad: ["Worst D₃ per mode", "各模式最坏 D₃"],
    passShift: ["Pass → safe degradation", "通过 → 安全降级"],
    pairCount: ["pairs", "对"],
    upright: [
      "Raw ignores link faults and passes requests to the drive cap. In {count} Raw passes, V2’s watchdog intervened and the robot stayed upright, scored DEGRADED_SAFE instead of PASS.",
      "通信故障时 Raw 不降额，仍受驱动限幅。{count} 个 Raw 通过工况中，V2 看门狗主动降级，机器人未跌倒，按保守口径计入 DEGRADED_SAFE，与 PASS 分列。"],
    armScope: ["Spike and limit-hit labels disappear in V2. A trial may still fail on tracking or contact. The matrix separates safe degradation from task completion.",
      "V2 不再出现尖峰、越限标签，仍可能因跟踪或接触失败。矩阵将安全降级与通过分别计数。"],
    urNote: ["UR5e · V2 leaves 5 singular tracking failures and 2 contact losses. On the combined wipe, force RMSE rises from 1.677 to 1.804 N.",
      "UR5e · V2 仍有 5 次奇异跟踪失败和 2 次失去接触。组合故障擦拭中，力 RMSE 从 1.677 升至 1.804 N。"],
    goNote: ["Go2 · V2 has 4 falls and 2 tracking losses. At 20 ms it falls at 1.769 s vs Raw’s 2.108 s. Shorter drive time also reduces load.",
      "Go2 · V2 有 4 次跌倒和 2 次跟踪失败。20 ms 延迟下，V2 在 1.769 s 跌倒，早于 Raw 的 2.108 s。使能缩短也会减少累积载荷。"],
    gNote: ["G1 · During the landing blackout V2 falls 140 ms earlier than Raw. The seven-axis peak drops but the 29-axis D₃ ratio rises to 1.168×.",
      "G1 · 落地断连时，V2 比 Raw 早 140 ms 跌倒，七轴峰值下降，29 轴 D₃ 载荷比却升至 1.168×。"],
    scopeOther: ["Actuator torques · Enabled records · Rainflow sums over all axes divided by the same task’s fault-free Raw run. Tracking units vary by robot.",
      "取使能记录的执行器力矩。雨流比值按所有轴求和，分母为同一任务无故障 Raw。各机型的跟踪单位不同。"],
    scopeG1: ["Peak on waist pitch, knees and ankles (7 axes). Rainflow over all 29 axes including cutoffs, relative to this condition’s Raw in the shared event window",
      "峰值取腰俯仰、膝和踝共 7 轴。雨流取 29 轴，含撤矩，分母为同工况 Raw，使用共同事件窗"],
    driveNote: ["Drive time covers the entire run.", "使能时长统计整次试验。"],
    swipe: ["Swipe the table for tracking, drive time and other channels.", "横向滑动表格可查看跟踪、使能时长等指标。"],
    versionNote: ["V1 and V2 name archival algorithms. Neither is a package version. Safe degradation is counted separately from a pass. Relative loads do not imply service life.",
      "V1、V2 是历史算法名，与开源包版本无关。安全降级与通过分别计数。相对载荷不能推断寿命。"],
    delayCase: ["Delay", "延迟"], lead: ["lead", "预瞄"], burst: ["Burst", "突发丢包"],
    push: ["Push", "推扰"], mu: ["Friction", "摩擦系数"],
  });

  let model = "UR5e";
  const defaults = { UR5e: "combined", Go2: "delay_20", G1: "d00_blackout_200ms" };
  const selection = {};
  for (const name of Object.keys(models)) {
    selection[name] = models[name].findIndex(row =>
      row[1] === defaults[name] && (name !== "G1" || row[0] === "landing"));
  }
  let selectedMode = 3;
  const category = label => label === "PASS" ? 0 : label === "DEGRADED_SAFE" ? 1 : 2;
  const number = (value, digits = 3) => value == null ? "—" : value.toFixed(digits);
  const integer = value => value == null ? "—" : Math.round(value).toLocaleString("en-US");

  function conditionName(code) {
    if (code === "replay") return text("replayCase");
    if (code in names) return text(code);
    const delayed = code.match(/^d(\d+)(_lead)?$/);
    if (delayed) return `${text("delayCase")} ${Number(delayed[1])} ms${delayed[2] ? " + " + text("lead") : ""}`;
    const [family, ...parts] = code.split("_");
    const label = family === "delay" ? text("delayCase") : text(family);
    return label + " " + parts.join(" · ") + (family === "delay" ? " ms" : "");
  }

  const description = row => text(row[0]) + " / " + conditionName(row[1]);

  function comparison() {
    const summary = paired[model];
    const arm = model === "UR5e";
    const scope = model === "G1" ? " · " + text("sevenAxes") : "";
    const medians = summary.peak_medians.map(integer).join(" → ");
    const hazards = summary.hazard_counts.join(" → ");
    const reduction = Math.round(summary.paired_reduction_pct);
    const label = text(arm ? "hazardArm" : "hazardLeg");
    const extra = arm
      ? `<div><small>Raw · ${text("hazardArm")}</small>
           <b>${summary.hazard_breakdown.FAIL_TORQUE_SPIKE[0]} <em>${text("spikeCount")}</em> ·
           ${summary.hazard_breakdown.FAIL_LIMIT_HIT[0]} <em>${text("hitCount")}</em></b></div>`
      : model === "Go2"
        ? `<div title="${summary.max_D3_cases.map(conditionName).join(" → ")}"><small>${text("worstLoad")} · Raw → V2</small>
             <b>${summary.max_D3.map(value => number(value, 2) + "×").join(" → ")}</b></div>`
        : `<div><small>${text("passShift")}</small><b>${summary.pass_to_degraded} <em>/ ${summary.pairs}</em></b></div>`;
    return `<div class="paper comparison">
      <div><small>${text("medianSlew")}${scope} · Raw → V2</small><b>${medians} <em>N·m/s</em></b></div>
      <div title="${text("pairedHelp")}"><small>${text("pairedCut")}</small>
        <b class="type-0">↓ ${reduction}% <em>${summary.pairs} ${text("pairCount")}</em></b></div>
      <div><small>${label} · Raw → V2</small><b class="type-${arm ? 0 : 1}">${hazards}</b></div>
      ${extra}</div>`;
  }

  function matrix(rows) {
    const legend = ["PASS", "DEGRADED_SAFE", "other"].map((key, index) =>
      `<span><i class="grade-${index}"></i>${text(key)}</span>`).join("");
    const grid = modes.map((mode, modeIndex) => {
      const totals = [0, 0, 0];
      const cells = rows.map((row, index) => {
        const outcome = row[modeIndex + 2][0];
        const grade = category(outcome);
        totals[grade]++;
        const title = `${description(row)} · ${mode} · ${text(outcome)}`;
        const selected = index === selection[model] && modeIndex === selectedMode;
        return `<button data-case="${index}" data-mode="${modeIndex}" class="grade-${grade}"
          aria-label="${title}" title="${title}" aria-pressed="${selected}"></button>`;
      }).join("");
      const counts = totals.map((count, index) => `<b class="type-${index}">${count}</b>`).join("");
      return `<div class="case-row"><strong>${mode}</strong><div class="cells">${cells}</div>
        <span class="totals">${counts}</span></div>`;
    }).join("");
    return `<article class="paper matrix">
      <header><h2>${model} · ${text("outcomes")}</h2>
        <span>${rows.length} ${text("caseCount")} × 4 = ${4 * rows.length} ${text("trials")}</span></header>
      <div class="legend">${legend}</div><div class="case-grid" title="${text("inspect")}">${grid}</div>
      <p class="hint outcome-note">${model === "UR5e" ? text("armScope") :
        text("upright").replace("{count}", paired[model].pass_to_degraded)}</p></article>`;
  }

  function timing() {
    const rows = bench.filter(row => row.dof === "29").map(row =>
      `<tr><td>${row.barriers}</td><td>${row.p50_us}</td><td>${row.p99_us}</td><td>${row.p99_9_us}</td></tr>`).join("");
    return `<article class="paper timing"><h2>${text("timing")} <span class="unit">µs</span></h2>
      <p class="hint">${text("timingNote")}</p>
      <table><thead><tr><th>${text("rows")}</th><th>P50</th><th>P99</th><th>P99.9</th></tr></thead>
      <tbody>${rows}</tbody></table><p class="hint">${text("host")}</p></article>`;
  }

  function detail(rows) {
    const active = selection[model];
    const record = rows[active];
    const isArm = model === "UR5e";
    const unit = isArm ? "mm" : model === "Go2" ? "m/s" : "rad";
    const options = rows.map((row, index) =>
      `<option value="${index}" ${index === active ? "selected" : ""}>${description(row)}</option>`).join("");
    const body = modes.map((mode, index) => {
      const [outcome, fall, enabled, peak, damage3, damage10, rmse, force] = record[index + 2];
      return `<tr ${index === selectedMode ? 'class="selected-mode"' : ""}><td>${mode}</td>
        <td class="type-${category(outcome)}">${text(outcome)}</td><td>${integer(peak)}</td>
        <td>${number(damage3)}</td><td>${number(damage10)}</td><td>${number(rmse, isArm ? 3 : 4)}</td>
        <td>${number(enabled)}</td><td>${number(isArm ? force : fall)}</td></tr>`;
    }).join("");
    const scope = model === "G1"
      ? `${text("scopeG1")} [${number(record[2][8])}, ${number(record[2][9])}) s. ${text("driveNote")}`
      : text("scopeOther");
    return `<article class="paper result-table"><header>
      <label class="case-choice">${text("case")}
        <select id="condition" aria-label="${text("case")}">${options}</select></label>
      <span>${String(active + 1).padStart(2, "0")} / ${rows.length}</span></header>
      <p class="swipe-help">${text("swipe")}</p><div class="table-scroll" tabindex="0"><table><thead><tr>
        <th>${text("mode")}</th><th>${text("verdict")}</th><th>${text("peak")}<small>N·m/s</small></th>
        <th>D<sub>rel</sub><small>p = 3</small></th><th>D<sub>rel</sub><small>p = 10/3</small></th>
        <th>${text("trackingError")}<small>${unit}</small></th>
        <th>${text("enabled")}<small>s</small></th>
        <th>${text(isArm ? "force" : "fall")}<small>${isArm ? "N" : "s"}</small></th>
      </tr></thead><tbody>${body}</tbody></table></div>
      <p class="hint">${scope}</p></article>`;
  }

  function render() {
    for (const button of document.querySelectorAll("[data-model]")) {
      button.setAttribute("aria-pressed", button.dataset.model === model);
    }
    const rows = models[model];
    const takeaway = text({ UR5e: "urNote", Go2: "goNote", G1: "gNote" }[model]);
    container.innerHTML = `${comparison()}<div class="overview">${matrix(rows)}${timing()}</div>
      <p class="finding">${takeaway}</p>${detail(rows)}
      <p class="archive-foot">${text("pairedHelp")} ${model === "Go2" ? text("worstScope") : ""} ${text("versionNote")}</p>`;
    document.getElementById("condition").onchange = event => {
      selection[model] = Number(event.target.value);
      render();
      document.getElementById("condition").focus({ preventScroll: true });
    };
  }

  container.addEventListener("click", event => {
    const button = event.target.closest("[data-case]");
    if (!button) return;
    selection[model] = Number(button.dataset.case);
    selectedMode = Number(button.dataset.mode);
    render();
    container.querySelector(".cells [aria-pressed=true]").focus({ preventScroll: true });
  });
  document.querySelectorAll("[data-model]").forEach(button => {
    button.onclick = () => { model = button.dataset.model; selectedMode = 3; render(); };
  });
  globalThis.Evidence = { render };
})();
