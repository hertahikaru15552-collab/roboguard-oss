// All geometry below is drawn locally. The two joint angles, contact load,
// braking arc and tool trail are read from the current integrated experiment.
(() => {
  "use strict";
  const coral = "#ff796f";
  const mint = "#61efc1";
  const fullTurn = Math.PI * 2;
  const baseAngle = 1.12;
  const stopAngle = baseAngle + 1;
  const forearm = 0.91;
  const font = 'Consolas, "Liberation Mono", monospace';

  function prepare(canvas) {
    const width = canvas.clientWidth;
    const height = canvas.clientHeight;
    const scale = Math.min(window.devicePixelRatio || 1, 2);
    const pixelWidth = Math.round(width * scale);
    const pixelHeight = Math.round(height * scale);
    if (canvas.width !== pixelWidth || canvas.height !== pixelHeight) {
      canvas.width = pixelWidth;
      canvas.height = pixelHeight;
    }
    const context = canvas.getContext("2d");
    context.setTransform(scale, 0, 0, scale, 0, 0);
    context.clearRect(0, 0, width, height);
    context.lineCap = "round";
    context.lineJoin = "round";
    return { context, width, height };
  }

  function line(context, startX, startY, endX, endY, color, width = 1) {
    context.beginPath();
    context.moveTo(startX, startY);
    context.lineTo(endX, endY);
    context.strokeStyle = color;
    context.lineWidth = width;
    context.stroke();
  }

  function disk(context, centerX, centerY, radius, color) {
    context.beginPath();
    context.arc(centerX, centerY, radius, 0, fullTurn);
    context.fillStyle = color;
    context.fill();
  }

  function rect(context, left, top, width, height, radius, color) {
    context.fillStyle = color;
    context.beginPath();
    context.roundRect(left, top, width, height, radius);
    context.fill();
  }

  function gradient(context, start, end, colors) {
    const fill = context.createLinearGradient(0, start, 0, end);
    colors.forEach((color, index) => fill.addColorStop(index / (colors.length - 1), color));
    return fill;
  }

  function surface(context, width, height, accent) {
    const ambient = context.createRadialGradient(width * 0.38, height * 0.59, 0,
      width * 0.38, height * 0.59, width * 0.55);
    ambient.addColorStop(0, accent + "13");
    ambient.addColorStop(0.62, "#0c152100");
    ambient.addColorStop(1, "#0a111a88");
    context.fillStyle = ambient;
    context.fillRect(0, 0, width, height);
    const grid = Math.max(22, Math.round(height / 13));
    const horizon = height * 0.821;
    for (let left = 0.5; left < width; left += grid) {
      line(context, left, 0, left, horizon, "#a6c2e407", 1);
      for (let top = horizon; top > 0; top -= grid) {
        context.fillStyle = "#abc0d631";
        context.fillRect(left - 0.5, Math.round(top), 1.35, 1.35);
      }
      line(context, left, horizon, left + (left - width * 0.37) * 0.8, height, "#8597ae16");
    }
    for (let top = horizon, spacing = 3; top < height; top += spacing, spacing *= 1.64)
      line(context, 0, top, width, top, "#94afcd18");
    const floor = gradient(context, horizon, height, ["#1c293755", "#0b121cbb", "#0a111afa"]);
    context.fillStyle = floor;
    context.fillRect(0, horizon, width, height - horizon);
  }

  function arc(context, radius, from, to, color, width) {
    context.beginPath();
    context.arc(0, 0, radius, -from, -to, to > from);
    context.lineWidth = width;
    context.strokeStyle = color;
    context.stroke();
  }

  function polar(context, angle, start, end, color, width) {
    line(context, Math.cos(angle) * start, -Math.sin(angle) * start,
      Math.cos(angle) * end, -Math.sin(angle) * end, color, width);
  }

  function envelope(context, size, frame, accent, label) {
    const angle = baseAngle + frame.shoulder;
    const outer = size * 1.41;
    const inner = size * 0.35;
    const wedge = stopAngle + 0.62;
    context.save();
    context.beginPath();
    context.arc(0, 0, outer, -stopAngle, -wedge, true);
    context.arc(0, 0, inner, -wedge, -stopAngle);
    context.closePath();
    context.fillStyle = frame.gap < 0 ? "#ff505343" : "#ff66661e";
    context.fill();
    context.clip();
    for (let offset = -2 * size; offset < 2 * size; offset += Math.max(6, size * 0.056))
      line(context, offset, 0, offset + size, -outer, "#ff796f52", 1);
    context.restore();

    arc(context, outer, stopAngle, wedge, coral + "aa", 1.2);
    arc(context, outer, baseAngle - 1, stopAngle, "#55718a99", 1);
    arc(context, size, baseAngle - 1, stopAngle, "#9ab3ce35", 1);
    for (let tick = 0; tick <= 50; tick++) {
      polar(context, baseAngle - 1 + tick / 25, outer - (tick % 5 ? 4 : 8), outer,
        tick % 5 ? "#58708888" : "#8fa4b9cc", 1);
    }
    polar(context, stopAngle, size * 0.19, outer + 2, coral, frame.gap < 0 ? 3 : 1.8);
    const safeColor = frame.gap < 0 ? coral : accent;
    arc(context, size * 1.31, angle, stopAngle, safeColor + "d9", Math.max(2, size * 0.022));
    const marker = Math.min(frame.brakingAngle, 1.55);
    if (marker > 0.005) {
      arc(context, size * 1.22, angle, angle + marker, "#ffbf66", Math.max(2, size * 0.023));
      polar(context, angle + marker, size * 1.17, size * 1.265, "#ffbf66", 1.6);
    }
    polar(context, angle, size * 1.18, outer, safeColor, 1.6);
    disk(context, Math.cos(angle) * outer, -Math.sin(angle) * outer, 3, safeColor);
    const labelX = Math.cos(stopAngle) * outer - 9;
    const labelY = -Math.sin(stopAngle) * outer - 4;
    context.fillStyle = "#ff958c";
    context.font = `600 ${Math.max(10, Math.min(13, size * 0.085))}px ${font}`;
    context.textAlign = "right";
    context.fillText(label, labelX, labelY);
    if (frame.reaction && frame.gap < 0) {
      const strength = Math.min(1, Math.abs(frame.reaction) / 40);
      const glow = context.createRadialGradient(-size * 0.6, -size * 0.81, 1,
        -size * 0.6, -size * 0.81, size * 0.81);
      glow.addColorStop(0, "#ff6341cc");
      glow.addColorStop(1, "#fc403200");
      context.globalAlpha = strength;
      disk(context, -size * 0.6, -size * 0.81, size * 0.81, glow);
      context.globalAlpha = 1;
    }
  }

  function trail(context, size, trace, frame, accent) {
    const start = Math.max(0, frame.tick - 350);
    let previous;
    for (let tick = start; tick <= frame.tick; tick += 3) {
      const angle = baseAngle + trace[tick].shoulder;
      const bend = angle + trace[tick].elbow - 1.40;
      const tipX = size * (Math.cos(angle) + forearm * Math.cos(bend));
      const tipY = -size * (Math.sin(angle) + forearm * Math.sin(bend));
      context.globalAlpha = 0.08 + 0.78 * (tick - start) / 350;
      if (previous) line(context, ...previous, tipX, tipY, accent, 1.6);
      if (tick % 24 < 3) disk(context, tipX, tipY, 2.4, accent);
      previous = [tipX, tipY];
    }
    context.globalAlpha = 1;
  }

  // A housing, cable loom and captive fasteners are drawn in link coordinates.
  function housing(context, length, width, accent) {
    const half = width / 2;
    context.save();
    context.beginPath();
    context.moveTo(0, -half * 0.75);
    context.bezierCurveTo(length * 0.27, -width, length * 0.7, -width, length, -half * 0.55);
    context.strokeStyle = "#070e14";
    context.lineWidth = width * 0.15;
    context.stroke();
    context.strokeStyle = "#485765";
    context.lineWidth = width * 0.046;
    context.stroke();
    rect(context, -width * 0.1, -half, length + width * 0.17, width, half * 0.75, "#050b12");
    const shell = gradient(context, -half, half,
      ["#f5faff", "#c8d3de", "#94a4b6", "#d9e5ed", "#75889d", "#3e4c5f"]);
    rect(context, 0, -half * 0.94, length, width * 0.91, half * 0.72, shell);
    line(context, length * 0.2, -half * 0.87, length * 0.82, -half * 0.87, "#fff9", 1.6);
    rect(context, length * 0.22, -half * 0.52, length * 0.56, width * 0.53, width * 0.2, "#738296");
    rect(context, length * 0.23, -half * 0.48, length * 0.54, width * 0.45, width * 0.18,
      gradient(context, -half, half, ["#49596c", "#1d2937", "#101820"]));
    rect(context, length * 0.28, -width * 0.08, length * 0.26, width * 0.1, 2, accent);
    for (let index = 0; index < 4; index++) {
      const position = length * 0.604 + index * width * 0.126;
      line(context, position, width * 0.084, position + width * 0.067, -width * 0.13, "#637184", 1.5);
    }
    context.restore();
  }

  function bearing(context, radius, accent, angle) {
    context.save();
    context.rotate(-angle);
    disk(context, 0, 0, radius * 1.06, "#050b10");
    disk(context, 0, 0, radius, gradient(context, -radius, radius,
      ["#f3f9fa", "#aebdcd", "#45566c", "#8da1b3"]));
    disk(context, 0, 0, radius * 0.79, "#142331");
    disk(context, 0, 0, radius * 0.71, gradient(context, -radius, radius,
      ["#6a7a8c", "#243445", "#0e151d"]));
    for (let bolt = 0; bolt < 6; ++bolt) {
      const angle = bolt * fullTurn / 6;
      disk(context, Math.cos(angle) * radius * 0.875, Math.sin(angle) * radius * 0.875,
        radius * 0.044, "#253446");
    }
    arc(context, radius * 0.57, -2.35, 2.35, accent, Math.max(1.8, radius * 0.09));
    disk(context, 0, 0, radius * 0.39, "#070f19");
    disk(context, 0, 0, radius * 0.29, "#46596c");
    rect(context, -1.2, -0.22 * radius, 2.4, 0.17 * radius, 1, "#a5bbca");
    context.restore();
  }

  function mount(context, size, accent) {
    context.save();
    context.scale(size, size);
    rect(context, -0.235, 0.07, 0.47, 0.11, 0.04, "#070b12");
    rect(context, -0.224, 0.07, 0.448, 0.085, 0.03,
      gradient(context, 0.07, 0.155, ["#7c92a4", "#3b4c5e", "#182331"]));
    rect(context, -0.325, 0.15, 0.65, 0.09, 0.018, "#090d13");
    rect(context, -0.305, 0.15, 0.61, 0.07, 0.016,
      gradient(context, 0.15, 0.22, ["#a5b4c1", "#55657a", "#2e3c50"]));
    rect(context, -0.14, 0.178, 0.28, 0.018, 0.007, accent);
    context.restore();
  }

  function gripper(context, size, accent) {
    context.save();
    context.scale(size, size);
    rect(context, -0.045, -0.09, 0.13, 0.18, 0.018, "#16202c");
    rect(context, 0.035, -0.086, 0.031, 0.172, 0.012, accent);
    for (const sign of [-1, 1]) {
      context.save();
      context.scale(1, sign);
      context.beginPath();
      context.moveTo(0.066, 0.05);
      context.lineTo(0.12, 0.093);
      context.lineTo(0.2, 0.07);
      context.lineTo(0.21, 0.035);
      context.strokeStyle = "#0b1620";
      context.lineWidth = 0.065;
      context.stroke();
      context.strokeStyle = "#bccbd7";
      context.lineWidth = 0.038;
      context.stroke();
      disk(context, 0.12, 0.092, 0.014, "#354557");
      context.restore();
    }
    context.restore();
  }

  function world(canvas, frame, trace, guarded, label) {
    const { context, width, height } = prepare(canvas);
    const accent = guarded ? mint : coral;
    const size = Math.min(height * 0.406, width * 0.223);
    const angle = baseAngle + frame.shoulder;
    const bend = angle + frame.elbow - 1.40;
    surface(context, width, height, accent);
    context.save();
    context.translate(width * 0.37, height * 0.768);
    envelope(context, size, frame, accent, label);
    trail(context, size, trace, frame, accent);
    context.shadowColor = "#0009";
    context.shadowOffsetY = size * 0.035;
    context.shadowBlur = size * 0.055;
    mount(context, size, accent);
    context.save();
    context.rotate(-angle);
    housing(context, size, size * 0.285, accent);
    context.translate(size, 0);
    context.rotate(angle - bend);
    housing(context, size * 0.70, size * 0.197, accent);
    context.shadowColor = "transparent";
    context.save();
    context.translate(size * 0.70, 0);
    gripper(context, size, accent);
    bearing(context, size * 0.098, accent, 0);
    context.restore();
    bearing(context, size * 0.158, accent, 0);
    context.restore();
    context.shadowColor = "transparent";
    bearing(context, size * 0.195, accent, angle);
    context.restore();
  }

  function chart(canvas, baseline, guarded, field, tick) {
    const { context, width, height } = prepare(canvas);
    const left = 39, right = width - 9, top = 9, bottom = height - 20;
    const isGap = field === "gap";
    let low = isGap ? -0.25 : -36;
    let high = isGap ? 1.75 : 36;
    for (const history of [baseline, guarded]) {
      for (const frame of history) {
        low = Math.min(low, frame[field] * 1.05);
        high = Math.max(high, frame[field] * 1.05);
      }
    }
    const horizontal = index => left + index * (right - left) / (ArmLab.ticks - 1);
    const ordinate = value => top + (high - value) * (bottom - top) / (high - low);
    context.font = `12px ${font}`;
    context.fillStyle = "#8a9bb0";
    if (isGap) {
      context.fillStyle = "#ff6c6015";
      context.fillRect(left, ordinate(0), right - left, bottom - ordinate(0));
    }
    const cap = high > 40 || low < -40 ? 80 : 32;
    const labels = isGap ? [0, 0.75, 1.5] : [-cap, 0, cap];
    for (const value of labels) {
      const vertical = ordinate(value);
      context.textAlign = "right";
      context.fillStyle = "#93a6bb";
      context.fillText(String(value), left - 8, vertical + 4);
      line(context, left, vertical, right, vertical,
        value === 0 ? (isGap ? "#ff796f88" : "#455566") : "#263547");
    }
    for (let index = 0; index <= 3; index++) {
      const position = left + (right - left) * index / 3;
      line(context, position, top, position, bottom, "#28364699");
      context.textAlign = index === 0 ? "left" : (index === 3 ? "right" : "center");
      context.fillText(index === 3 ? "1.5 s" : String(index / 2), position, height - 2);
    }
    const cursor = horizontal(tick);
    line(context, cursor, top, cursor, bottom, "#c5d9eb88");
    for (const [data, color] of [[baseline, coral], [guarded, mint]]) {
      context.beginPath();
      for (let index = 0; index < data.length; index++) {
        const x = horizontal(index), y = ordinate(data[index][field]);
        if (index === 0) context.moveTo(x, y);
        else context.lineTo(x, y);
      }
      context.lineWidth = 2;
      context.strokeStyle = color;
      context.stroke();
      disk(context, cursor, ordinate(data[tick][field]), 5, "#111923");
      disk(context, cursor, ordinate(data[tick][field]), 3.5, color);
    }
  }

  globalThis.RobotView = Object.freeze({ world, chart });
})();
