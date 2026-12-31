import { chromium } from "@playwright/test";
import { createHash } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";

// Deliberate fixture updates only. CI consumes the same PNG bytes on all hosts.
// The expected strings are hand-written. Never derive them from worker output.
if (process.platform !== "win32") throw Error("Render the reference images on Windows with Arial, Japanese fonts, Tahoma and Microsoft YaHei installed.");
const dir = "tests/fixtures/ocr/typography";
const file = path.join(dir, "manifest.json");
const manifest = JSON.parse(await readFile(file, "utf8"));
const selected = new Set(process.argv.slice(2));
for (const id of selected) if (!manifest.cases.some(item => item.id === id)) throw Error("Unknown typography case " + id);
const browser = await chromium.launch();
try {
  const page = await browser.newPage({ viewport: { width: 1280, height: 416 }, deviceScaleFactor: 1 });
  await page.setContent(`<!doctype html><meta charset="utf-8"><style>
    body { margin:0; display:grid; place-items:center; height:100vh; background:white;
      color:#111; font:64px Arial,Meiryo,"Yu Gothic UI",sans-serif }
    main { line-height:2; white-space:pre }
  </style><main></main>`);
  for (const item of manifest.cases) {
    if (!/^[a-z]{2}(?:-[A-Z]{2})?-[a-z-]+$/.test(item.id)) throw Error("Invalid fixture ID");
    if (selected.size && !selected.has(item.id)) continue;
    const box = page.locator("main");
    await box.evaluate(async (el, { id, lines }) => {
      const rtl = id.startsWith("ar-");
      const font = rtl ? "Tahoma" : id.startsWith("zh-CN-") ? "Microsoft YaHei" : null;
      if (font) await new FontFace("probe", 'local("' + font + '")').load();
      el.style.fontFamily = font ? '"' + font + '"' : "";
      el.dir = rtl ? "rtl" : "ltr";
      el.textContent = lines.join("\n");
      await document.fonts.ready;
    }, item);
    const bounds = await box.boundingBox();
    if (!bounds || bounds.x < 32 || bounds.y < 32 || bounds.x + bounds.width > 1248 || bounds.y + bounds.height > 384) {
      throw Error("Text outside margins for " + item.id);
    }
    const png = await page.screenshot({ animations: "disabled" });
    await writeFile(path.join(dir, item.id + ".png"), png);
    item.sha256 = createHash("sha256").update(png).digest("hex");
  }
  await writeFile(file, JSON.stringify(manifest, null, 2) + "\n");
} finally {
  await browser.close();
}
