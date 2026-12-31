// One source of truth for YAML, the Python example and the C++ profile.
(() => {
  "use strict";
  const { text } = Labels;
  const element = id => document.getElementById(id);
  Labels.register({
    integrateTitle: ["Build a guard profile", "生成护栏配置"],
    integrateNote: ["Copy a matching YAML profile, Python example or C++20 control tick.",
      "同一组参数可生成 YAML、五行 Python 示例和 C++20 控制拍。"],
    profile: ["Control parameters", "控制参数"],
    restore: ["Reset defaults", "重置参数"],
    copy: ["Copy", "复制"],
    copied: ["Copied", "已复制"],
    manual: ["Selected. Use Ctrl/Cmd + C to copy.", "已选中，请按 Ctrl/Cmd + C 复制。"],
    dof: ["Active axes", "关节数量"],
    tau_max: ["Torque cap", "力矩上限"],
    dtau_max: ["Slew cap", "力矩变化率上限"],
    q_max: ["Joint limit ±", "对称关节限位 ±"],
    period_ms: ["Period", "控制周期"],
    soft_ms: ["Soft timeout", "软超时"],
    hard_ms: ["Hard timeout", "硬超时"],
    alpha1: ["First gain α₁", "一级增益 α₁"],
    alpha2: ["Second gain α₂", "二级增益 α₂"],
    on: ["On", "开启"], disabled: ["Off", "关闭"],
    invalid: ["Check the marked ranges. Hard timeout must exceed soft timeout.",
      "请检查标记的取值范围，硬超时须大于软超时。"],
    configHint: [
      "Uniform limits apply to every axis. Soft limits begin at 75% of travel. Both examples use zero feedback and fresh 8 N·m commands. Replace the simulation inputs and default 1 kg·m² inertia before evaluating a real plant.",
      "各轴共用对称限位，软限位取行程的 75%。示例反馈为零，每拍发送 8 N·m 新指令。实际评估前请替换仿真输入和默认 1 kg·m² 惯量。"],
    pythonHint: [
      "Save guard.yaml in the working directory. The first tick stays idle. Forward both drive_enable and tau. Keep the original issue time on delayed packets.",
      "将 guard.yaml 放在工作目录。首拍待机，驱动端须处理 drive_enable 和 tau。延迟包须保留原始发送时间。"],
    cppHint: [
      "Link RoboGuard::core. Call control_tick(drive, seq) with a zero-based tick counter and a drive implementing write(axes) and disable(). The first tick disables the drive.",
      "链接 RoboGuard::core。以从零开始的序号调用 control_tick(drive, seq)，驱动适配器须提供 write(axes) 和 disable()。首拍关闭驱动。"],
  });

  // Order also determines the two-column form. A numeric field includes
  // [key, default, minimum, maximum, step, unit]. The switch is boolean.
  const fields = [
    ["dof", 2, 1, 32, 1, "DOF"],
    ["period_ms", 1, 0.01, 1000, 0.01, "ms"],
    ["tau_max", 32, 0.1, 5000, 0.1, "N·m"],
    ["dtau_max", 1000, 1, 1000000, 1, "N·m/s"],
    ["q_max", 2, 0.01, 100, 0.01, "rad"],
    ["hocbf", true],
    ["soft_ms", 10, 0.1, 5000, 0.1, "ms"],
    ["hard_ms", 50, 0.1, 10000, 0.1, "ms"],
    ["alpha1", 8, 0.1, 1000, 0.1, "s⁻¹"],
    ["alpha2", 8, 0.1, 1000, 0.1, "s⁻¹"],
  ];
  const defaults = () => Object.fromEntries(fields.map(([key, initial]) => [key, initial]));
  let language = "python";
  let values = defaults();
  const form = element("parameters");
  form.addEventListener("submit", event => event.preventDefault());

  function showCode(target, code) {
    const node = element(target);
    node.replaceChildren();
    const tokens = code.split(/("[^"]*"|<[^>]+>|\b(?:import|from|as|for|in|auto|const|if|else|void|template|class|true|false|include)\b|-?\b\d+(?:\.\d+)?\b)/g);
    for (const [index, token] of tokens.entries()) {
      if (index % 2 === 0) node.append(document.createTextNode(token));
      else {
        const span = document.createElement("span");
        span.className = /^-?\d/.test(token) ? "numeric" : /^[<"]/.test(token) ? "literal" : "keyword";
        span.textContent = token;
        node.append(span);
      }
    }
  }

  function snippets(profile) {
    const { dof, tau_max, dtau_max, q_max, period_ms, soft_ms, hard_ms, alpha1, alpha2, hocbf } = profile;
    // Always specify both sides. Omitting q_min would retain the default -2 rad.
    const yamlFields = { dof, period_ms, tau_max, dtau_max, q_min: -q_max, q_max,
      soft_ms, hard_ms, hocbf, alpha1, alpha2 };
    const yaml = Object.entries(yamlFields).map(([key, value]) => `${key}: ${value}`).join("\n");
    const seconds = Number((period_ms / 1000).toFixed(5));
    const python = [
      "import roboguard as rg",
      'guard = rg.from_yaml("guard.yaml")',
      "for tick in range(4):",
      `    out = guard.step([8]*${dof}, [0]*${dof}, [0]*${dof}, now=tick*${seconds}, issued=tick*${seconds}, seq=tick)`,
      "    print(out.state.name, out.drive_enable, out.tau)",
    ].join("\n");
    const parameters = [dof, tau_max, soft_ms, hard_ms, alpha1, alpha2,
      dtau_max, q_max, period_ms, hocbf].join(", ");
    const cpp = [
      "#include <roboguard/roboguard.hpp>",
      "const auto profile = roboguard::uniform_config(",
      `    ${parameters});`,
      "roboguard::GuardrailPipeline guard(profile);",
      "",
      "template<class Drive>",
      "void control_tick(Drive& drive, std::uint64_t seq) {",
      "    roboguard::GuardrailInput frame{};",
      "    frame.dt = profile.nominal_dt;",
      "    frame.t_now = frame.t_issue = seq * frame.dt;",
      "    frame.seq_id = seq;",
      "    frame.has_command = frame.enable = true;",
      "    frame.tau_cmd.fill(8.0);",
      "    const auto out = guard.step(frame);",
      "    if (out.drive_enable) drive.write(out.tau_safe);",
      "    else drive.disable();",
      "}",
    ].join("\n");
    return { yaml, python, cpp };
  }

  function generate() {
    let valid = true;
    const profile = {};
    for (const [key] of fields) {
      const input = form.elements.namedItem(key);
      if (key === "hocbf") {
        values[key] = profile[key] = input.checked;
        element("cfg-mode").textContent = text(input.checked ? "on" : "disabled");
        continue;
      }
      values[key] = input.value;
      profile[key] = input.valueAsNumber;
      const acceptable = input.validity.valid && Number.isFinite(profile[key]);
      input.setAttribute("aria-invalid", !acceptable);
      valid = valid && acceptable;
    }
    if (profile.soft_ms >= profile.hard_ms) {
      valid = false;
      form.elements.namedItem("hard_ms").setAttribute("aria-invalid", true);
    }
    element("validation").textContent = valid ? "" : text("invalid");
    for (const button of document.querySelectorAll("[data-copy]")) button.disabled = !valid;
    for (const button of document.querySelectorAll("[data-lang]"))
      button.setAttribute("aria-pressed", button.dataset.lang === language);
    element("snippet-hint").textContent = text(language + "Hint");
    const code = valid ? snippets(profile) : { yaml: "", python: "", cpp: "" };
    showCode("yaml", code.yaml);
    showCode("snippet", code[language]);
  }

  function render() {
    form.replaceChildren();
    for (const [key, , min, max, step, unit] of fields) {
      const label = document.createElement("label");
      if (key === "hocbf") {
        label.innerHTML = `<span>HOCBF</span><span class="option-switch">
          <input name="hocbf" id="cfg-hocbf" type="checkbox" role="switch" aria-label="HOCBF">
          <span id="cfg-mode"></span><span class="switch"></span></span>`;
        label.querySelector("input").checked = values[key];
      } else {
        label.innerHTML = `<span>${text(key)}</span>
          <span class="input-box"><input name="${key}" id="cfg-${key}" required type="number"
          min="${min}" max="${max}" step="${step}" title="${min}–${max} ${unit}"
          aria-label="${text(key)}" aria-describedby="range-${key}"><span>${unit}</span></span>
          <small id="range-${key}">${min}–${max}</small>`;
        label.querySelector("input").value = values[key];
      }
      form.append(label);
    }
    generate();
  }

  async function copy(button) {
    const node = element(button.dataset.copy);
    let copied = false;
    try {
      await navigator.clipboard.writeText(node.textContent);
      copied = true;
    } catch {
      const range = document.createRange();
      range.selectNodeContents(node);
      const selection = window.getSelection();
      selection.removeAllRanges();
      selection.addRange(range);
      try { copied = document.execCommand("copy"); } catch { copied = false; }
      if (copied) selection.removeAllRanges();
    }
    const label = button.querySelector("span");
    label.textContent = text(copied ? "copied" : "copy");
    const status = element("copy-status");
    status.textContent = text(copied ? "copied" : "manual");
    window.setTimeout(() => {
      label.textContent = text("copy");
      status.textContent = "";
    }, 1800);
  }

  form.addEventListener("input", generate);
  for (const button of document.querySelectorAll("[data-lang]")) {
    button.onclick = () => { language = button.dataset.lang; generate(); };
  }
  for (const button of document.querySelectorAll("[data-copy]")) {
    button.onclick = () => copy(button);
  }
  element("restore").onclick = () => { values = defaults(); render(); };
  globalThis.Integrate = { render };
})();
