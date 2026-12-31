// Shared Playwright launch options for offline verification and media capture.
const { chromium } = require("playwright");
const { existsSync } = require("node:fs");
const path = require("node:path");
const { pathToFileURL } = require("node:url");

const site = path.resolve(__dirname, "..", "playground");
const home = pathToFileURL(path.join(site, "index.html")).href;

async function launch() {
  if (process.env.CHROME_BIN && !existsSync(process.env.CHROME_BIN)) {
    throw new Error("CHROME_BIN does not point to a browser executable");
  }
  return chromium.launch({
    executablePath: process.env.CHROME_BIN || undefined,
    headless: true,
    args: [
      "--disable-background-networking", "--disable-component-update", "--disable-sync",
      "--no-first-run", "--disable-extensions", "--disable-default-apps",
      "--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1",
    ],
  });
}

async function instrument(page, base) {
  const issues = [];
  const requests = [];
  const external = [];
  const allowed = new URL(".", base).href;
  page.on("pageerror", error => issues.push(error.message));
  page.on("console", event => {
    if (["error", "warning", "assert"].includes(event.type())) issues.push(event.text());
  });
  page.on("request", request => {
    requests.push(request.url());
    if (!request.url().startsWith(allowed)) external.push(request.url());
  });
  page.on("response", response => {
    if (response.status() >= 400) issues.push(response.url() + " " + response.status());
  });
  page.on("requestfailed", request => issues.push(request.url() + " failed"));
  await page.route(/^https?:/, route => route.request().url().startsWith(allowed)
    ? route.continue() : route.abort("blockedbyclient"));
  return { issues, requests, external };
}

module.exports = { launch, site, home, instrument };
