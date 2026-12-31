// Run with Node and Playwright. Outputs are written only to the requested folders.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const http = require("node:http");
const { pathToFileURL } = require("node:url");
const { launch, site, home, instrument } = require("../scripts/browser_tools.cjs");

const output = path.resolve(process.argv[2]);
const media = process.argv[3] ? path.resolve(process.argv[3]) : null;
fs.mkdirSync(output, { recursive: true });
if (media) fs.mkdirSync(media, { recursive: true });

async function localServer() {
  const prefix = "/preview/roboguard/";
  const server = http.createServer((request, response) => {
    const url = new URL(request.url, "http://127.0.0.1");
    const file = decodeURIComponent(url.pathname.slice(prefix.length)) || "index.html";
    const resolved = path.resolve(site, file);
    if (!url.pathname.startsWith(prefix) || !resolved.startsWith(site + path.sep)
        || !fs.existsSync(resolved) || !fs.statSync(resolved).isFile()) {
      response.writeHead(404).end();
      return;
    }
    const types = { ".svg": "image/svg+xml", ".html": "text/html", ".css": "text/css", ".js": "text/javascript" };
    response.writeHead(200, { "Content-Type": types[path.extname(file)] + "; charset=utf-8" });
    response.end(fs.readFileSync(resolved));
  });
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  return { server, url: "http://127.0.0.1:" + server.address().port + prefix };
}

async function layout(page) {
  const result = await page.evaluate(() => {
    const panel = document.querySelector("main section:not([hidden])");
    const overflow = [...panel.querySelectorAll("article, input, button, nav, canvas, pre")].filter(node => {
      const bounds = node.getBoundingClientRect();
      return bounds.left < -1 || bounds.right > window.innerWidth + 1;
    }).map(node => node.id || node.tagName);
    return { overflow, width: document.documentElement.scrollWidth, viewport: window.innerWidth };
  });
  assert.deepEqual(result.overflow, []);
  assert.equal(result.width, result.viewport);
}

async function changeTick(page, tick) {
  await page.locator("#scrub").evaluate((slider, value) => {
    slider.value = value;
    slider.dispatchEvent(new Event("input", { bubbles: true }));
  }, tick);
}

async function checkProfile(page, save) {
  const field = key => page.locator("#cfg-" + key);
  const fit = await page.evaluate(() => {
    const form = document.getElementById("parameters");
    const widths = getComputedStyle(form).gridTemplateColumns.split(" ");
    const controls = [...form.querySelectorAll("input")];
    return [widths.length, controls.length, controls.every(control =>
      control.getBoundingClientRect().right <= form.getBoundingClientRect().right + 1)];
  });
  assert.deepEqual(fit, [2, 10, true]);
  for (const [key, invalid] of [["dof", 33], ["hard_ms", 5], ["dtau_max", 0],
    ["q_max", -1], ["period_ms", 0]]) {
    const previous = await field(key).inputValue();
    await field(key).fill(String(invalid));
    assert(await page.locator("[data-copy=yaml]").isDisabled());
    assert(await page.locator("[data-copy=snippet]").isDisabled());
    assert.equal(await page.locator("#yaml").textContent(), "");
    await field(key).fill(previous);
  }
  const values = { dof: 6, tau_max: 12.5, dtau_max: 750, q_max: 1.6, period_ms: 2,
    soft_ms: 14, hard_ms: 60, alpha1: 7.5, alpha2: 10 };
  for (const [key, value] of Object.entries(values)) await field(key).fill(String(value));
  for (const enabled of [true, false]) {
    const count = await page.evaluate(() => window.clipboardWrites.length);
    await field("hocbf").setChecked(enabled);
    await page.locator("[data-lang=python]").click();
    await page.locator("[data-copy=yaml]").click();
    await page.locator("[data-copy=snippet]").click();
    await page.locator("[data-lang=cpp]").click();
    await layout(page);
    await page.locator("[data-copy=snippet]").click();
    const results = await page.evaluate(offset => window.clipboardWrites.slice(offset), count);
    assert.equal(results.length, 3, "Each press must send a new YAML, Python or C++ payload");
    const [yaml, python, cpp] = results;
    for (const [key, value] of Object.entries({ ...values, q_min: -1.6, hocbf: enabled }))
      assert(yaml.split("\n").includes(key + ": " + value), key);
    assert.equal(python.split("\n").length, 5);
    assert(python.includes("now=tick*0.002") && python.includes("issued=tick*0.002"));
    assert(cpp.includes(`6, 12.5, 14, 60, 7.5, 10, 750, 1.6, 2, ${enabled}`));
    for (const key of ["t_now", "t_issue", "seq_id", "has_command", "enable", "drive_enable",
      "drive.disable()", "drive.write", "guard.step"]) assert(cpp.includes(key), key);
    assert.equal(await page.locator("#snippet").textContent(), cpp);
    assert(await page.locator(".editor pre").evaluateAll(blocks =>
      blocks.every(block => block.scrollWidth <= block.clientWidth + 1)));
    if (save) {
      const directory = enabled ? output : path.join(output, "hocbf-off");
      fs.mkdirSync(directory, { recursive: true });
      for (const [index, name] of ["guard.yaml", "snippet.py", "snippet.cpp"].entries())
        fs.writeFileSync(path.join(directory, name), results[index] + "\n");
    }
  }
  await page.locator("#restore").click();
  assert.equal(await field("dof").inputValue(), "2");
  assert.equal(await field("period_ms").inputValue(), "1");
  assert.equal(await field("dtau_max").inputValue(), "1000");
  assert(await field("hocbf").isChecked());
  await page.locator("[data-lang=python]").click();
}

async function checkRatioColor(page, caution) {
  const info = await page.evaluate(() => {
    const ratio = document.getElementById("ratio");
    const marker = document.createElement("span");
    marker.style.color = "var(--gold)";
    document.body.append(marker);
    const isAmber = getComputedStyle(marker).color === getComputedStyle(ratio).color;
    marker.remove();
    return [isAmber, ratio.classList.contains("caution")];
  });
  assert.deepEqual(info, [caution, caution]);
}

async function exercise(browser, url, width, height, standalone = false) {
  const direct = url.startsWith("file:");
  const capture = media && direct && width === 1920 && !standalone;
  const context = await browser.newContext({
    viewport: { width, height }, deviceScaleFactor: 1, reducedMotion: "reduce",
    isMobile: width < 500, hasTouch: width < 500, serviceWorkers: "block",
  });
  const page = await context.newPage();
  page.setDefaultTimeout(6000);
  const audit = await instrument(page, url);
  // Capture exactly what the copy handler sends, without replacing the user's clipboard.
  await page.addInitScript(() => {
    window.clipboardWrites = [];
    Object.defineProperty(navigator, "clipboard", {
      value: { writeText: async value => { window.clipboardWrites.push(value); } },
    });
  });
  await page.goto(url);
  await page.locator("#live[data-revision]").waitFor();
  const click = selector => page.locator(selector).click();
  const read = selector => page.locator(selector).innerText();
  async function navigate(target) {
    const link = "nav a[href='#" + target + "']";
    await click(link);
    await page.locator(link + "[aria-current=page]").waitFor();
    await page.locator("#" + target).waitFor();
  }
  const attr = (selector, key) => page.locator(selector).getAttribute(key);
  await layout(page);
  assert.equal(await read("#left-status"), "86 ms over limit");
  assert.equal(await read("#right-status"), "Within limit");
  assert.equal(await read("#ratio"), "0.405×");
  await checkRatioColor(page, false);
  assert.deepEqual(await page.locator(".scope-label").allTextContents(), ["Full trial", "Full trial"]);
  assert.equal(await attr("#gap-values", "title"), "Current tick");
  const geometry = await page.evaluate(() => ({
    bottom: document.querySelector(".transport").getBoundingClientRect().bottom,
    charts: document.querySelector(".charts").getBoundingClientRect().bottom,
    pixels: [...document.querySelectorAll("canvas")].map(canvas => {
      const context = canvas.getContext("2d");
      const bytes = context.getImageData(0, 0, canvas.width, canvas.height).data;
      let bright = 0;
      for (let offset = 0; offset < bytes.length; offset += 4)
        if (Math.max(bytes[offset], bytes[offset + 1], bytes[offset + 2]) > 165) bright++;
      return bright;
    }),
  }));
  assert(geometry.bottom <= height);
  if (width > 1000) assert(geometry.charts <= height, JSON.stringify(geometry));
  assert(geometry.pixels.every(count => count > 180));
  if (capture) await page.screenshot({ path: path.join(media, "01-motion-lab.png") });

  // Count calls to the real exported WASM function through its existing wrapper.
  await page.evaluate(() => {
    const original = RoboGuard.GuardEngine.prototype.step;
    window.measuredSteps = 0;
    RoboGuard.GuardEngine.prototype.step = function() {
      if (!(this.native.memory instanceof WebAssembly.Memory)) throw new Error("No WASM memory");
      const sample = original.call(this);
      window.measuredSteps++;
      return sample;
    };
  });
  const changes = [];
  async function recompute(action) {
    const before = await page.evaluate(() => window.measuredSteps);
    const revision = Number(await attr("#live", "data-revision"));
    await action();
    const steps = (await page.evaluate(() => window.measuredSteps)) - before;
    assert(steps >= 1500, "A live control did not re-integrate the WASM loop");
    assert(Number(await attr("#live", "data-revision")) > revision);
    changes.push(steps);
  }
  const slider = page.locator("#delay");
  await recompute(() => slider.press("Home"));
  assert.equal(await read("#delay-value"), "0 ms");
  assert.equal(await read("#left-status"), "Within limit");
  await recompute(() => slider.press("End"));
  assert.equal(await read("#delay-value"), "80 ms");
  assert.equal(await read("#right-status"), "No travel");
  assert.equal(await read("#ratio"), "0.000×");
  assert.equal(await read("#ratio-note"), "No travel · not comparable");
  await checkRatioColor(page, true);
  await click("#language");
  assert.equal(await read("#ratio-note"), "未运动 · 不可比");
  await click("#language");
  await recompute(() => click("[data-scene=reach]"));
  await click("#critical");
  assert.equal(await read("#elapsed"), "0.400");
  await page.locator("#baseline").selectOption("raw");
  assert.equal(await read("#left-status"), "48 ms over limit");
  await page.locator("#baseline").selectOption("clamp");
  await recompute(() => click("#hocbf"));
  assert.equal(await attr("#hocbf", "aria-checked"), "false");
  assert.equal(await read("#right-status"), "124 ms over · E-stop");
  assert.equal(await read("#ratio"), "0.262×");
  assert.match(await read("#ratio-note"), /Partial drive · E-stop\s+0.363 s vs 1.500 s/);
  await checkRatioColor(page, true);
  await click("#language");
  assert.equal(await read("#right-status"), "越界 124 ms · 急停");
  assert.match(await read("#ratio-note"), /急停 · 使能时间缩短\s+0.363 s 相对 1.500 s/);
  await layout(page);
  await click("#language");
  await recompute(() => click("#hocbf"));
  await checkRatioColor(page, false);
  await recompute(() => click("#drop"));
  assert.equal(await read("#elapsed"), "0.325");
  assert.equal(await read("#right-state"), "SAFE DAMPING");
  await recompute(() => click("#replay"));
  assert((await read("#right-state")).includes("Stale rejected"));
  assert.equal(await read("#elapsed"), "0.407");
  for (const [button, position] of [["drop", 912], ["replay", 1151]]) {
    await changeTick(page, position);
    await recompute(() => click("#" + button));
    assert.equal(await attr("#" + button, "aria-pressed"), "false");
    assert.equal(await page.locator("#scrub").inputValue(), String(position));
  }
  await recompute(() => click("[data-scene=link]"));
  assert.equal(await read("#delay-value"), "12 ms");
  await recompute(() => click("[data-scene=pulse]"));
  assert.equal(await read("#ratio"), "0.161×");
  await changeTick(page, 250);
  const previous = await read("#torque-values");
  await click("#toggle");
  await page.waitForFunction(() => Number(document.getElementById("scrub").value) > 295);
  await click("#toggle");
  assert.notEqual(await read("#torque-values"), previous);
  await click("#restart");
  await page.waitForFunction(() => Number(document.getElementById("scrub").value) > 1);
  await click("#toggle");
  await click("[data-scene=reach]");
  await click("#critical");
  await click("#language");
  assert.equal(await read("#right-status"), "未越界");
  assert.deepEqual(await page.locator(".scope-label").allTextContents(), ["全程", "全程"]);
  await layout(page);
  if (media && direct && width === 390 && !standalone)
    await page.screenshot({ path: path.join(media, "mobile-cn.png") });
  await click("#live summary");
  assert((await read("#fault-note")).includes("425"));
  await click("#live summary");
  await navigate("evidence");
  await layout(page);
  const totalRows = {};
  for (const [robot, count] of [["UR5e", 104], ["Go2", 128], ["G1", 120]]) {
    await click(`[data-model="${robot}"]`);
    totalRows[robot] = await page.locator("[data-case]").count();
    assert.equal(totalRows[robot], count);
    const metrics = {
      UR5e: ["31,289 → 8,000", "73%", "12 → 0", "10 次尖峰", "2 次越限"],
      Go2: ["21,480 → 3,400", "84%", "4 → 4", "66.97× → 3.51×"],
      G1: ["45,967 → 40,160", "16%", "4 → 4", "7 轴"],
    };
    const comparison = await read(".comparison");
    for (const value of metrics[robot]) assert(comparison.includes(value), value);
    if (robot !== "UR5e") {
      const explanation = await read(".outcome-note");
      assert(explanation.includes("DEGRADED_SAFE") && explanation.includes("未跌倒"));
      assert(explanation.includes(robot === "Go2" ? "12 个" : "14 个"));
    }
    await layout(page);
    assert((await read(".timing")).includes("19.093"));
    const cell = page.locator(".cells [data-mode='0']").first();
    await cell.click();
    assert.equal(await page.locator("#condition").inputValue(), "0");
    assert.equal(await page.locator(".selected-mode td").first().innerText(), "Raw");
    if (robot === "Go2") {
      await page.locator("#condition").selectOption("5");
      const table = await read(".result-table");
      assert(table.includes("1.769") && table.includes("2.108"));
    }
  }
  await click("#language");
  await click('[data-model="Go2"]');
  assert((await read(".outcome-note")).includes("DEGRADED_SAFE"));
  assert((await read(".comparison")).includes("66.97× → 3.51×"));
  await click('[data-model="G1"]');
  assert((await read(".finding")).includes("140 ms"));
  assert((await read(".finding")).includes("1.168×"));
  await page.locator("#condition").selectOption("29");
  const landing = await read(".result-table");
  for (const metric of ["14.780", "14.920", "1.168", "1.138", "[14.380, 14.780)"])
    assert(landing.includes(metric), metric);
  await layout(page);
  if (capture) {
    await page.evaluate(() => { document.activeElement.blur(); window.scrollTo(0, 0); });
    await page.screenshot({ path: path.join(media, "02-archive.png") });
  }
  await navigate("integrate");
  await layout(page);
  await click("[data-lang=cpp]");
  await layout(page);
  if (capture) {
    await page.evaluate(() => { document.activeElement.blur(); window.scrollTo(0, 0); });
    await page.screenshot({ path: path.join(media, "03-integrate.png") });
  }
  await checkProfile(page, direct && width === 1920 && !standalone);
  await click("#language");
  assert.equal(await read("#integrate h1"), "生成护栏配置");
  await layout(page);
  await checkProfile(page, false);
  await navigate("live");
  assert.equal(await attr("nav a[href='#live']", "aria-current"), "page");
  if (standalone) {
    assert.equal(audit.requests.length, 1, "standalone HTML should make one document request");
    assert((await page.locator("#licenses pre").textContent()).includes("Emscripten authors"));
  }
  await context.close();
  assert.deepEqual(audit.issues, []);
  assert.deepEqual(audit.external, []);
  const result = {
    protocol: direct ? "file" : "loopback", width, height, languages: ["en", "zh-CN"],
    localRequests: audit.requests.length, externalRequests: audit.external.length,
    errorsAndWarnings: audit.issues.length, recomputeTests: changes.length,
    minimumObservedWasmStepsPerChange: Math.min(...changes), archivedCells: totalRows,
    jointStopAndEstopBadge: true, cautionStates: ["E-stop", "No travel"],
    faultRemovalPreservesTime: true, generatorColumns: 2, generatedHocbf: [true, false],
  };
  console.log(JSON.stringify(result));
  return result;
}

async function checkImage(browser, file) {
  const page = await browser.newPage({ viewport: { width: 1400, height: 860 } });
  await page.goto(pathToFileURL(file).href);
  const inspected = await page.evaluate(() => ({
    width: document.documentElement.width.baseVal.value,
    height: document.documentElement.height.baseVal.value,
    curves: Array.from(document.querySelectorAll("polyline"), curve => curve.points.length),
    text: document.documentElement.textContent,
  }));
  assert.equal(inspected.width, 1400);
  assert.equal(inspected.height, 860);
  assert.deepEqual(inspected.curves, Array(6).fill(1500));
  assert(inspected.text.includes("ClampOnly") && inspected.text.includes("RoboGuard"));
  await page.screenshot({ path: path.join(output, "arm-plot.png") });
  await page.close();
}

(async () => {
  const browser = await launch();
  const { server, url } = await localServer();
  const results = [];
  try {
    for (const entry of [home, url]) {
      for (const [width, height] of [[1920, 1080], [1366, 768], [390, 844]])
        results.push(await exercise(browser, entry, width, height));
    }
    // Put the document in a new empty directory so relative assets cannot rescue it.
    const isolated = path.join(output, "portable");
    fs.mkdirSync(isolated, { recursive: true });
    const portable = path.join(isolated, "RoboGuard.html");
    fs.copyFileSync(path.join(site, "..", "media", "RoboGuard.html"), portable);
    const standalone = [];
    for (const [width, height] of [[1920, 1080], [390, 844]])
      standalone.push(await exercise(browser, pathToFileURL(portable).href, width, height, true));
    await checkImage(browser, path.join(output, "arm.svg"));
    fs.writeFileSync(path.join(output, "browser.json"), JSON.stringify({
      chromium: browser.version(), playwright: require("playwright/package.json").version,
      clipboard: "captured writeText payloads in an isolated test page", results, standalone,
    }, null, 2) + "\n");
  } finally {
    await browser.close();
    server.close();
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
