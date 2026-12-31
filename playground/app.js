(() => {
  "use strict";
  const element = id => document.getElementById(id);
  const { text } = Labels;
  const icon = name => `<svg aria-hidden="true"><use href="#${name}"/></svg>`;
  const signed = (value, precision = 3) => (value < 0 ? "−" : "+") + Math.abs(value).toFixed(precision);
  const rangeFill = input => input.style.setProperty("--fill",
    100 * (Number(input.value) - Number(input.min)) / (Number(input.max) - Number(input.min)) + "%");

  let settings = { ...ArmLab.presets.reach };
  let experiment;
  let revision = 0;
  let baseline = "clamp";
  let tick = 0;
  let playing = !matchMedia("(prefers-reduced-motion: reduce)").matches;
  let lastTime = null;
  let playhead = 0;
  let page = "live";

  function setTransport(enabled) {
    playing = enabled;
    lastTime = null;
    const action = playing ? "pause" : "play";
    const button = element("toggle");
    button.dataset.label = action;
    button.setAttribute("aria-label", text(action));
    button.title = text(action);
    button.innerHTML = icon(action);
  }

  function verdict(side, result) {
    const node = element(side + "-status");
    let label = text("inside");
    let category = "";
    if (result.outsideMs && result.stoppedMs) {
      label = text("overAndStopped").replace("{ms}", result.outsideMs);
      category = "danger";
    } else if (result.outsideMs) {
      label = Labels.chinese ? `越界 ${result.outsideMs} ms` : result.outsideMs + " " + text("over");
      category = "danger";
    } else if (result.stoppedMs || result.minimumGap >= 1.54) {
      label = text(result.stoppedMs ? "estop" : "noMove");
      category = "caution";
    }
    node.className = "verdict " + category;
    node.innerHTML = icon(category ? "warning" : "check") + label;
    element(side + "-gap").innerHTML = signed(result.minimumGap) + " <em>rad</em>";
    element(side + "-gap").dataset.severity = category;
    const peak = element(side + "-peak");
    const pulse = settings.scene === "pulse";
    peak.previousElementSibling.textContent = text(pulse ? "slewPeak" : "stopPeak");
    peak.innerHTML = pulse
      ? (result.peakSlew / 1000).toFixed(1) + " <em>kN·m/s</em>"
      : result.stopPeak.toFixed(1) + " <em>N·m</em>";
  }

  function displayRatio(left, right) {
    const ratio = left.damage > 0 ? right.damage / left.damage : null;
    const label = baseline === "raw" ? "Raw" : "ClampOnly";
    element("ratio").textContent = ratio === null ? "—" : ratio.toFixed(3) + "×";
    // A lower load after drive removal or a missed motion is not evidence
    // of better tracking or a fatigue benefit. Keep the measured ratio visible.
    const noTravel = right.minimumGap >= 1.54;
    const shortened = right.enabledMs < left.enabledMs - 5;
    const stopped = right.stoppedMs > 0;
    const caution = stopped || noTravel || shortened;
    element("ratio").classList.toggle("caution", caution);
    element("bars").classList.toggle("caution", caution);
    const note = element("ratio-note");
    if (noTravel) {
      note.textContent = text("noComparison");
    } else if (stopped || shortened) {
      const seconds = milliseconds => (milliseconds / 1000).toFixed(3) + " s";
      const times = seconds(right.enabledMs) + " " + text("versus") + " " + seconds(left.enabledMs);
      note.textContent = text(stopped ? "stoppedDrive" : "partialDrive") + "\n" + times;
    } else {
      note.textContent = `${text("versus")} ${label} · ${text("trial")}`;
    }
    const largest = Math.max(left.damage, right.damage, 1e-12);
    const bar = (name, value) => `<div class="bar"><span>${name}</span>
      <b><i style="width:${100 * value / largest}%"></i></b></div>`;
    element("bars").innerHTML = bar(label, left.damage) + bar("RoboGuard", right.damage);
  }

  function controls() {
    element("scene-title").textContent = text(settings.scene + "Title");
    element("scene-question").textContent = text(settings.scene + "Question");
    element("delay").value = settings.delay;
    element("delay-value").textContent = settings.delay + " ms";
    rangeFill(element("delay"));
    for (const fault of ["drop", "replay"]) {
      element(fault).setAttribute("aria-pressed", settings[fault]);
    }
    element("hocbf").setAttribute("aria-checked", settings.hocbf);
    element("hocbf").setAttribute("aria-label", text("hocbf"));
    element("guard-tag").textContent = settings.hocbf ? "HOCBF" : text("off");
    for (const button of document.querySelectorAll("[data-scene]")) {
      button.setAttribute("aria-pressed", button.dataset.scene === settings.scene);
    }
    const left = experiment.metrics[baseline];
    const right = experiment.metrics.guard;
    verdict("left", left);
    verdict("right", right);
    displayRatio(left, right);
    element("model-note").textContent = text("modelNote");
    element("fault-note").textContent = text("faultNote");
    const events = element("events");
    events.replaceChildren();
    function mark(start, duration, type) {
      const segment = document.createElement("i");
      segment.style.left = start / 15 + "%";
      segment.style.width = duration / 15 + "%";
      segment.className = type;
      events.append(segment);
    }
    if (settings.drop) mark(210, 150, "fault");
    if (settings.replay) mark(380, 45, "fault");
    let start = null;
    for (const point of experiment.traces[baseline]) {
      if (point.gap < 0 && start === null) start = point.tick;
      if (point.gap >= 0 && start !== null) {
        mark(start, point.tick - start, "contact");
        start = null;
      }
    }
    if (start !== null) mark(start, ArmLab.ticks - start, "contact");
  }

  function draw(index) {
    tick = index;
    if (page !== "live") return;
    const samples = experiment.seek(index);
    const left = samples[baseline], right = samples.guard;
    const history = experiment.traces[baseline], filtered = experiment.traces.guard;
    const stopLabel = "+1.00 rad";
    RobotView.world(element("left-world"), left, history, false, stopLabel);
    RobotView.world(element("right-world"), right, filtered, true, stopLabel);
    RobotView.chart(element("torque-chart"), history, filtered, "torque", tick);
    RobotView.chart(element("gap-chart"), history, filtered, "gap", tick);
    element("left-state").textContent = text(left.gap < 0 ? "contact" : left.blackout ? "held" : "tracking");
    element("right-state").dataset.state = right.state;
    element("right-state").textContent = text(right.state) + (right.flags & 256 ? " · " + text("rejected") : "");
    for (const [name, frame] of [["left", left], ["right", right]]) {
      element(name + "-detail").textContent =
        `${text("age")} ${Math.round(frame.age)} ms  ·  ${text("brake")} ${frame.brakingAngle.toFixed(3)} rad`;
    }
    const pair = (field, precision) =>
      `<span>${signed(left[field], precision)}</span><span>${signed(right[field], precision)}</span>`;
    element("torque-values").innerHTML = pair("torque", 1);
    element("gap-values").innerHTML = pair("gap", 3);
    element("elapsed").textContent = (tick / 1000).toFixed(3);
    element("scrub").value = tick;
    rangeFill(element("scrub"));
    element("live").dataset.wasmSteps = experiment.engine.calls;
  }

  function seek(index) {
    playhead = index;
    lastTime = null;
    draw(index);
  }

  function recompute(index = tick) {
    experiment = new ArmLab.Experiment(settings);
    element("live").dataset.revision = ++revision;
    controls();
    seek(index);
  }

  function animate(time) {
    if (playing && page === "live" && !document.hidden) {
      if (lastTime !== null) {
        playhead = (playhead + Math.min(100, time - lastTime) * Number(element("speed").value))
          % ArmLab.ticks;
        const next = Math.floor(playhead);
        if (next !== tick) draw(next);
      }
      lastTime = time;
    } else lastTime = null;
    requestAnimationFrame(animate);
  }

  function navigate() {
    const route = location.hash.slice(1);
    page = ["live", "evidence", "integrate"].includes(route) ? route : "live";
    document.querySelectorAll("main > section").forEach(node => { node.hidden = node.id !== page; });
    document.querySelectorAll("nav a").forEach(link => {
      if (link.hash === "#" + page) link.setAttribute("aria-current", "page");
      else link.removeAttribute("aria-current");
    });
    document.title = "RoboGuard · " + text(page);
    if (page === "live") {
      controls();
      draw(tick);
    }
    if (page === "evidence") Evidence.render();
    if (page === "integrate") Integrate.render();
    lastTime = null;
  }

  document.querySelectorAll("[data-scene]").forEach(button => {
    button.onclick = () => {
      settings = { ...ArmLab.presets[button.dataset.scene] };
      recompute(playing ? 0 : 385);
    };
  });
  element("delay").oninput = event => {
    settings.delay = Number(event.target.value);
    recompute();
  };
  element("baseline").onchange = event => {
    baseline = event.target.value;
    controls();
    draw(tick);
  };
  element("drop").onclick = () => {
    settings.drop = !settings.drop;
    recompute(settings.drop ? (playing ? 175 : 325) : tick);
  };
  element("replay").onclick = () => {
    settings.replay = !settings.replay;
    recompute(settings.replay ? (playing ? 325 : 407) : tick);
  };
  element("hocbf").onclick = () => {
    settings.hocbf = !settings.hocbf;
    recompute();
  };
  element("scrub").oninput = event => { setTransport(false); seek(Number(event.target.value)); };
  element("toggle").onclick = () => setTransport(!playing);
  element("restart").onclick = () => { seek(0); setTransport(true); };
  element("critical").onclick = () => { setTransport(false); seek(experiment.metrics[baseline].peakIndex); };
  element("language").onclick = () => { Labels.toggle(); setTransport(playing); navigate(); };
  window.addEventListener("hashchange", () => { navigate(); window.scrollTo(0, 0); });
  window.addEventListener("resize", () => draw(tick));
  document.addEventListener("visibilitychange", () => { lastTime = null; });

  Labels.translate();
  setTransport(playing);
  recompute(playing ? 145 : 400);
  navigate();
  requestAnimationFrame(animate);
  window.addEventListener("load", () => { if (location.hash) window.scrollTo(0, 0); });
})();
