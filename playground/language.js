// The copy for secondary views lives alongside their rendering functions.
(() => {
  "use strict";
  let language = "en";
  const dictionary = {
    navigation: ["Workspace", "工作区"],
    live: ["Motion lab", "实时实验"],
    evidence: ["Evidence", "历史证据"],
    integrate: ["Integrate", "快速接入"],
    runtime: ["WASM · 1 kHz", "WASM · 1 kHz"],
    preset: ["Scenario", "选择场景"],
    reach: ["Joint limit", "关节限位"],
    link: ["Packet loss", "通信故障"],
    pulse: ["Torque spikes", "力矩冲击"],
    reachTitle: ["Brake before the limit", "在触及限位前刹住"],
    reachQuestion: ["Can a torque cap stop a delayed 2R arm in time?", "指令晚到时，力矩限幅能让双关节臂及时刹住吗？"],
    linkTitle: ["When the link goes quiet", "通信中断之后"],
    linkQuestion: ["Compare holding the last command with plan-age checks and damping.", "对比保持最后一条指令与按计划龄降级、切入阻尼的结果。"],
    pulseTitle: ["A shock every 32 ms", "每 32 ms 一次力矩突变"],
    pulseQuestion: ["A ±30 N·m square wave tests torque slew, tracking and load cycles.", "在规划端叠加 ±30 N·m 方波，比较力矩变化率、跟踪和载荷循环。"],
    delay: ["Link delay", "通信延迟"],
    drop: ["Disconnect", "断连"],
    replay: ["Replay old packet", "重放旧包"],
    hocbf: ["Second-order control barrier", "二阶控制屏障"],
    baseline: ["Baseline controller", "对照控制器"],
    leftWorld: ["Baseline arm with a compliant joint stop", "对照机械臂与弹性限位"],
    rightWorld: ["Guarded arm with the same joint stop", "同样限位下的受保护机械臂"],
    minGap: ["Min. gap", "最小余量"],
    stopPeak: ["Peak stop load", "限位峰值"],
    slewPeak: ["Peak slew", "变化率峰值"],
    over: ["ms over limit", "越界"],
    inside: ["Within limit", "未越界"],
    estop: ["Stop latched", "急停锁存"],
    overAndStopped: ["{ms} ms over · E-stop", "越界 {ms} ms · 急停"],
    fullRun: ["Full trial", "全程"],
    currentTick: ["Current tick", "当前拍"],
    partialDrive: ["Partial drive", "使能时间缩短"],
    stoppedDrive: ["Partial drive · E-stop", "急停 · 使能时间缩短"],
    noComparison: ["No travel · not comparable", "未运动 · 不可比"],
    noMove: ["No travel", "未运动"],
    rejected: ["Stale rejected", "已拒绝旧包"],
    held: ["HOLD", "保持指令"],
    tracking: ["TRACKING", "跟踪"],
    contact: ["STOP CONTACT", "限位接触"],
    off: ["HOCBF off", "屏障关闭"],
    brake: ["Brake", "制动角"],
    age: ["Age", "计划龄"],
    pause: ["Pause", "暂停"],
    play: ["Play", "播放"],
    restart: ["Restart trial", "重新播放"],
    critical: ["Min. gap", "跳到最小余量"],
    scrub: ["Simulation time", "仿真时间"],
    speed: ["Playback speed", "播放速度"],
    torque: ["Shoulder torque", "肩关节力矩"],
    margin: ["Barrier h(x)", "屏障 h(x)"],
    fatigue: ["Rainflow load ratio", "雨流载荷比"],
    versus: ["vs", "相对"],
    trial: ["full trial", "完整试验"],
    aboutLab: ["1 kHz · Synthetic 2R simulation · Model and assumptions", "1 kHz · 简化 2R 仿真 · 模型和假设"],
    modelNote: [
      "Each arm runs its own delayed feedback loop for 1.5 s. The plant has coupled planar dynamics, a common ±80 N·m drive cap and compliant stops at ±1 rad. ClampOnly and RoboGuard also cap torque at ±32 N·m. The highlighted zone and gap refer to the upper shoulder stop.",
      "两臂各自形成 1.5 s 延迟闭环。平面动力学含惯量耦合，驱动器统一限幅 ±80 N·m，±1 rad 处有弹性限位。ClampOnly 与 RoboGuard 另有限幅 ±32 N·m。红区和余量只对应肩关节上限。"],
    barrierNote: [
      "h(x) = 1 − q₁ in radians. The colored arc shows the upper gap. Amber estimates braking travel using positive speed squared times diagonal inertia divided by twice the torque cap. HOCBF uses both gains at 8 s⁻¹ and permits slack. Stops remain possible.",
      "h(x) = 1 − q₁，单位 rad。彩色弧线表示上限余量，琥珀色弧线用正向速度平方乘以对角惯量，再除以两倍力矩上限估算制动角。两级增益均为 8 s⁻¹，屏障允许松弛，仍可能越界。"],
    damageNote: [
      "Readouts show full-trial minima and peaks. Curves show both complete forecasts and a live cursor. The ratio uses Σ n·(range/2)³ on both applied torques, including drive cutoffs, divided by the selected baseline in this same trial. Amber marks a stopped, shortened or motionless trial. A smaller ratio in that case cannot show a fatigue benefit. The archive uses different windows.",
      "最小值和峰值来自完整试验，曲线画出全程并标出当前拍。载荷比对两轴实际施加力矩按 Σ n·(极差/2)³ 求和，含撤矩，再除以同次试验所选对照组的结果。琥珀色表示急停、使能缩短或没有运动。此时低比值不能说明疲劳收益。该指标不能预测寿命，历史归档另有统计窗口。"],
    faultNote: [
      "Peak slew in the pulse scene pools both applied torques. After 20 ms of fresh packets, the selected delay starts. Soft/hard timeouts are 35/70 ms. Disconnect suppresses arrivals at [210, 360) ms. Replay sends the 100 ms packet at [380, 425) ms. Buttons toggle events for the whole trial. ROS, hardware and MuJoCo are absent.",
      "力矩冲击场景的变化率峰值取两轴最大值。先用新鲜包启动 20 ms，再施加设定延迟。软、硬超时分别为 35、70 ms。断连在 [210, 360) ms 抑制到包，重放在 [380, 425) ms 反复注入第 100 ms 的旧包。按钮对整次试验生效。此处未接入 ROS、实机或 MuJoCo。"],
    disclaimer: ["Simulation only · No safety certification", "仅供仿真研究 · 未经安全认证"],
    robot: ["Archived robot", "历史机型"],
    INIT: ["INIT", "初始化"], IDLE: ["IDLE", "待机"], ACTIVE: ["ACTIVE", "正常"],
    DEGRADED: ["DEGRADED", "降级"], SAFE_DAMPING: ["SAFE DAMPING", "安全阻尼"],
    ESTOP: ["ESTOP", "急停锁存"],
  };

  function text(key) {
    const pair = dictionary[key];
    if (!pair) throw new Error("Missing label: " + key);
    return pair[language === "en" ? 0 : 1];
  }

  function translate() {
    document.documentElement.lang = language === "en" ? "en" : "zh-CN";
    document.querySelectorAll("[data-t]").forEach(node => { node.textContent = text(node.dataset.t); });
    document.querySelectorAll("[data-label]").forEach(node => {
      const label = text(node.dataset.label);
      node.setAttribute("aria-label", label);
      if (node.matches("button, select, .callout, .values")) node.title = label;
    });
    document.querySelector("#language span").textContent = language === "en" ? "中文" : "English";
  }

  globalThis.Labels = {
    text, translate, register: entries => Object.assign(dictionary, entries),
    toggle: () => { language = language === "en" ? "zh" : "en"; translate(); },
    get chinese() { return language === "zh"; },
  };
})();
