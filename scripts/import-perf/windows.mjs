import { chromium } from "playwright";
import { readFile } from "node:fs/promises";
import { setTimeout as wait } from "node:timers/promises";
import { measureImports } from "../../src-tauri/tests/package/imports.js";

const [, , directory, port] = process.argv;
const cases = JSON.parse(await readFile(directory + "/cases.json", "utf8"));
const endpoint = "http://127.0.0.1:" + port;
const app = target => new URL(target.url).hostname === "tauri.localhost";
for (let i = 0; i < 240; i++) {
  const targets = await fetch(endpoint + "/json/list").then(r => r.json()).catch(() => []);
  if (targets.some(t => t.type === "page" && app(t))) break;
  await wait(250);
}
const browser = await chromium.connectOverCDP(endpoint, { timeout: 10000 });
try {
  let page;
  for (let i = 0; i < 100 && !page; i++) {
    page = browser.contexts().flatMap(c => c.pages()).find(p => app({ url: p.url() }));
    if (!page) await wait(100);
  }
  if (!page) throw Error("No installed WebView2");
  await page.waitForFunction(() => window.__TAURI_INTERNALS__?.invoke);
  const imports = await page.evaluate(measureImports, { directory, cases });
  console.log("MC_PACKAGE_RESULT " + JSON.stringify({ passed: true, imports }));
} finally {
  await browser.close();
}
