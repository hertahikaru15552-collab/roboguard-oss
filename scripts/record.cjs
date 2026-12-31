// Re-render the live WASM experiment, then encode the actual browser pixels.
// No audio, external images, fonts, network assets or prerecorded state.
const { spawn } = require("node:child_process");
const { once } = require("node:events");
const { mkdirSync } = require("node:fs");
const assert = require("node:assert/strict");
const path = require("node:path");
const { launch, home, instrument } = require("./browser_tools.cjs");

const folder = path.resolve(process.argv[2] || "media");
const ffmpeg = process.env.FFMPEG || "ffmpeg";
mkdirSync(folder, { recursive: true });

function encoder(name, fps, codec) {
  const process = spawn(ffmpeg, [
    "-nostdin", "-v", "error", "-y", "-f", "image2pipe", "-framerate", String(fps),
    "-vcodec", "png", "-i", "pipe:0", "-an", "-map_metadata", "-1",
    ...codec, path.join(folder, name),
  ], { windowsHide: true, stdio: ["pipe", "ignore", "inherit"] });
  const finished = once(process, "close");
  return {
    async push(image) {
      if (!process.stdin.write(image)) await once(process.stdin, "drain");
    },
    async finish() {
      process.stdin.end();
      const [code] = await finished;
      assert.equal(code, 0, "FFmpeg encoding failed");
    },
    abort() { process.kill(); },
  };
}

async function open(browser, width, height) {
  const page = await browser.newPage({
    viewport: { width, height }, reducedMotion: "reduce", deviceScaleFactor: 1,
    serviceWorkers: "block",
  });
  const audit = await instrument(page, home);
  await page.goto(home);
  await page.waitForSelector("#live[data-revision]");
  await page.addStyleTag({ content: "*{transition:none!important;animation:none!important}" });
  return { page, audit };
}

async function captureHero(browser) {
  const { page, audit } = await open(browser, 1280, 448);
  await page.addStyleTag({ content: `
    .topbar,.headline,.toolbar,.transport,.charts,.notes,footer{display:none}
    main.wrap{width:100%}.console,.stage{border:0;border-radius:0}
    .bay{height:386px}.bay>header{font-size:22px}
    .callout b{font-size:28px}.callout strong{font-size:22px}
    .callout small,.bay-strip,.verdict{font-size:14px}
    #hero-head{height:62px;display:flex;align-items:center;gap:12px;padding:0 26px;
      border-bottom:1px solid #293543;font-size:23px;letter-spacing:-.02em;font-weight:650}
    #hero-head small{margin-left:auto;color:#b7cadd;font:16px var(--mono)}
    #hero-head b{font:600 17px var(--mono);color:var(--mint);width:88px;text-align:right}
  ` });
  await page.evaluate(() => {
    const heading = document.createElement("div");
    heading.id = "hero-head";
    heading.innerHTML = '<img src="assets/mark.svg" width="30" height="30" alt="">30 ms late. Same torque cap.' +
      '<small>2R simulation · 1 kHz</small><b></b>';
    document.body.prepend(heading);
  });
  const video = encoder("hero.webp", 20, [
    "-c:v", "libwebp_anim", "-quality", "86", "-compression_level", "6", "-loop", "0",
  ]);
  try {
    for (let frame = 0; frame < 108; ++frame) {
      const tick = (400 + Math.round(Math.max(0, frame - 8) * 15)) % 1500;
      await page.evaluate(tick => {
        const slider = document.getElementById("scrub");
        slider.value = tick;
        slider.dispatchEvent(new Event("input"));
        document.querySelector("#hero-head b").textContent = (tick / 1000).toFixed(3) + " s";
      }, tick);
      await video.push(await page.screenshot());
    }
    await video.finish();
    assert.deepEqual([...audit.issues, ...audit.external], []);
    console.log("hero.webp 1280 × 448 · 5.4 seconds");
  } finally {
    video.abort();
    await page.close();
  }
}

const scenes = [
  [0, "DELAYED REACH", "Both arms receive commands 30 ms late. Only the right arm uses local feedback to brake."],
  [4, "AT THE STOP", "ClampOnly crosses the upper stop for 86 ms. RoboGuard keeps 0.037 rad of clearance."],
  [7, "ZERO DELAY", "Remove the delay. Both controllers now stay inside the shoulder limit."],
  [10, "BARRIER OFF", "The arm hits the stop. Drive time falls to 0.363 s, so the lower load ratio is misleading."],
  [14, "LINK LOSS", "Disconnect for 150 ms. Watch the guard switch from reduced torque to damping."],
  [18, "STALE PACKETS", "The sender repeats an old command. The guard rejects it without refreshing the clock."],
  [21, "TORQUE SPIKES", "A square wave tests slew limiting. The load ratio compares both axes over the same 1.5 s."],
  [25, "ARCHIVED SIMULATION", "352 separate MuJoCo trials. Each column compares four independent closed loops."],
  [28, "A FAILURE CASE", "Go2 falls earlier with V2 at 20 ms. A shorter drive window also reduces the load sum."],
  [31, "A TRADE-OFF", "G1 hits a lower seven-axis peak, yet falls 140 ms earlier with higher 29-axis load."],
  [34, "INTEGRATE", "Choose your limits. Copy the YAML profile and a Python or C++ control hook."],
];

async function captureDemo(browser) {
  const { page, audit } = await open(browser, 1920, 1080);
  await page.addStyleTag({ content: `
    :root { --world: 414px; --pad: 26px; }
    .top-inner{height:68px}.headline{padding:20px 0}
    .notes,footer,.archive-foot{display:none}
    .finding{margin-block:16px}.paper:not(.editor){padding:22px 26px}
    .transport #toggle,.transport #restart{display:none}
    #archive-content .paper{padding-block:15px}
    #archive-content .comparison{padding-block:13px}
    #archive-content .finding{margin-block:11px}
    #archive-content th,#archive-content td{padding-block:7px}
    .editor header{padding-block:10px}
    .editor pre{font-size:16px;line-height:1.3;padding-block:18px}
    .editor .hint{padding-block:14px}
    .fatigue.highlight{outline-color:var(--gold)}
    #caption{position:fixed;bottom:0;width:100%;height:79px;padding:0 max(4.2%,(100vw - 1660px) / 2);
      background:#101a25;border-top:1px solid #344355;display:flex;gap:28px;align-items:center;
      font-size:23px;font-weight:500;color:#edf4f9}
    #caption b{font:600 17px var(--mono);letter-spacing:.06em;color:#61efc1}
    #caption i{height:3px;background:#61efc1;position:absolute;bottom:0;left:0}
    .highlight{outline:2px solid var(--mint);outline-offset:5px;border-radius:6px}
  ` });
  await page.evaluate(() => {
    const caption = document.createElement("div");
    caption.id = "caption";
    caption.innerHTML = "<b></b><span></span><i></i>";
    document.body.append(caption);
  });
  const fps = 24;
  const duration = 38;
  const video = encoder("walkthrough.mp4", fps, [
    "-c:v", "libx264", "-crf", "16", "-preset", "slow", "-threads", "6",
    // Strip H.264 supplemental encoder strings. The recording is silent SDR.
    "-pix_fmt", "yuv420p", "-bsf:v", "filter_units=remove_types=6", "-movflags", "+faststart",
  ]);
  try {
    for (let frame = 0; frame < duration * fps; ++frame) {
      const time = frame / fps;
      const chapter = scenes.findLastIndex(scene => scene[0] <= time);
      const [start, heading, narration] = scenes[chapter];
      // Capture from the actual scrubber. The controller still integrates every
      // intervening millisecond. Reduced motion keeps the playback paused between seeks.
      if (time === 34) {
        await page.locator("nav a[href='#integrate']").click();
        await page.locator("#cfg-dof").waitFor();
      }
      const info = await page.evaluate(({ time, start, heading, narration, chapter, duration }) => {
        const find = selector => document.querySelector(selector);
        const click = selector => find(selector).click();
        const input = (selector, value) => {
          const control = find(selector);
          control.value = value;
          control.dispatchEvent(new Event("input", { bubbles: true }));
        };
        const elapsed = time - start;
        let tick;
        let emphasis;
        if (elapsed === 0) {
          if (start === 7) input("#delay", 0);
          if (start === 10) { input("#delay", 30); click("#hocbf"); }
          if (start === 14) click("[data-scene=link]");
          if (start === 21) click("[data-scene=pulse]");
          if (start === 25) click("nav a[href='#evidence']");
          if (start === 28) click("[data-model=Go2]");
          if (start === 31) click("[data-model=G1]");
        }
        switch (start) {
          case 0: tick = 50 + elapsed * 87.5; break;
          case 4: tick = 400 + Math.max(0, elapsed - 1.15) * 535; break;
          case 7: tick = 40 + elapsed * 285; emphasis = "#delay"; break;
          case 10:
            tick = 165 + elapsed * 125;
            emphasis = elapsed < 1.8 ? "#hocbf" : ".fatigue";
            break;
          case 14: tick = 100 + elapsed * 70; emphasis = "#drop"; break;
          case 18: tick = 380 + elapsed * 15; emphasis = "#replay"; break;
          case 21: tick = 115 + elapsed * 280; emphasis = ".fatigue"; break;
          case 34:
            if (elapsed === 1) {
              input("#cfg-dof", 6);
              input("#cfg-period_ms", 2);
              input("#cfg-dtau_max", 750);
              input("#cfg-q_max", 1.6);
            }
            if (elapsed === 2) click("[data-lang=cpp]");
            emphasis = elapsed < 2 ? "#cfg-dof" : "[data-lang=cpp]";
            break;
        }
        if (tick !== undefined) input("#scrub", Math.round(tick));
        document.querySelectorAll(".highlight").forEach(node => node.classList.remove("highlight"));
        if (emphasis && (elapsed < 1.9 || start === 10 || start === 34)) find(emphasis).classList.add("highlight");
        find("#caption b").textContent = String(chapter + 1).padStart(2, "0") + "  /  " + heading;
        find("#caption span").textContent = narration;
        find("#caption i").style.width = (100 * time / duration) + "%";
        window.scrollTo(0, 0);
        return find("#live").dataset.wasmSteps;
      }, { time, start, heading, narration, chapter, duration });
      if (time === start) {
        await page.waitForSelector(time < 25 ? "#live" : time < 34 ? "#evidence" : "#integrate");
        console.log(start + " s · " + heading + " · current trial WASM calls " + info);
      }
      if (time === start || time === 36) {
        const panel = time < 25 ? ".charts" : time < 34 ? ".result-table" : ".generator";
        const bottom = await page.locator(panel).evaluate(node => node.getBoundingClientRect().bottom);
        assert(bottom < 1001, `${panel} overlaps the caption at ${time} s (${bottom})`);
      }
      if (time === 12) {
        assert.match(await page.locator("#right-status").innerText(), /124 ms over · E-stop/);
        assert.equal(await page.locator("#ratio.caution").innerText(), "0.262×");
        assert.match(await page.locator("#ratio-note").innerText(), /0.363 s vs 1.500 s/);
        await page.waitForSelector("#right-state[data-state=ESTOP]");
        console.log("12 s · verified E-stop, partial drive and load warning");
      }
      await video.push(await page.screenshot());
    }
    await video.finish();
    assert.deepEqual([...audit.issues, ...audit.external], []);
    console.log("walkthrough.mp4 1920 × 1080 · 38 seconds · 912 frames");
  } finally {
    video.abort();
    await page.close();
  }
}

(async () => {
  const browser = await launch();
  try {
    if (!process.argv.includes("--demo-only")) await captureHero(browser);
    if (!process.argv.includes("--hero-only")) await captureDemo(browser);
  } finally { await browser.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
