// Exercise real installed IPC with a dedicated WebView profile and no developer tools on PATH.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdir, readFile, readdir, writeFile, stat } from "node:fs/promises";
import { createServer as createHttpServer } from "node:http";
import { createReadStream, realpathSync } from "node:fs";
import { createServer } from "node:net";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { chromium } from "playwright";
import { measureEngineChecks } from "../src-tauri/tests/package/health.js";
import { checkIconMatrix } from "./lib/installed-icons.mjs";
import { checkEmbeddedProfile, releaseProfile, verifyOcrTree } from "./lib/ocr-ensemble-package.mjs";

const [executable, folder, phase, supplement] = process.argv.slice(2);
assert(process.platform === "win32" && executable && folder);
assert(
  [
    "before",
    "after",
    "clean",
    "damaged",
    "repaired",
    "offline",
    "retry",
    "engines",
    "blocked",
  ].includes(phase),
);
const profile = path.resolve(folder, "profile");
const release = phase === "before" ? null : releaseProfile("windows-x64");
const cache = release && path.join(process.env.LOCALAPPDATA,
  "com.multiconverter.desktop", "ocr-ensemble", "windows-x64");
const detector = release?.profile.files["models/detector.onnx"];
if (release) {
  checkEmbeddedProfile(await readFile(executable), release);
  if (phase === "clean" || phase === "after") {
    verifyOcrTree(path.join(path.dirname(executable), "ocr"), release);
  }
}
await mkdir(profile, { recursive: true });
const env = Object.fromEntries(
  Object.entries(process.env).filter(
    ([name]) =>
      !/^(?:CARGO|RUST|TAURI|MULTI_CONVERTER|PYTHON|NODE|FFMPEG|PATH$)/i.test(
        name,
      ),
  ),
);
env.Path = [path.join(env.SystemRoot, "System32"), env.SystemRoot].join(";");
if (phase === "offline" || phase === "blocked") {
  env.HTTPS_PROXY = env.HTTP_PROXY = env.ALL_PROXY = "http://127.0.0.1:1";
  env.NO_PROXY = "localhost,127.0.0.1";
}
const result = { phase };
const digest = async (file) =>
  createHash("sha256")
    .update(await readFile(file))
    .digest("hex");
const listener = createServer();
await new Promise((resolve, reject) =>
  listener
    .once("error", reject)
    .listen(
      Number(process.env.MC_TEST_WEBVIEW_PORT ?? 0),
      "127.0.0.1",
      resolve,
    ),
);
const port = listener.address().port;
await new Promise((resolve) => listener.close(resolve));
let mirror;
if (supplement) {
  assert(["damaged", "retry"].includes(phase));
  const zipSha = await digest(supplement);
  const asset = release
    ? "/repair-ocr-" + zipSha + "/ensemble.zip"
    : "/repair-windows-" + zipSha.slice(0, 24) + "/windows-x64.zip";
  if (release) assert.equal(detector.url, "https://github.com/Amix29/Multi-Converter/releases/download" + asset);
  const { size } = await stat(supplement);
  result.profileRequests = [];
  mirror = createHttpServer((req, res) => {
    const range = /^bytes=(\d+)-(\d+)$/.exec(req.headers.range || "");
    if (req.method !== "GET" || req.url !== asset || !range)
      return res.writeHead(400).end();
    const [start, end] = range.slice(1).map(Number);
    if (start > end || end >= size || end - start + 1 >= size)
      return res.writeHead(416).end();
    result.profileRequests.push({ start, end });
    res.writeHead(206, {
      "Content-Range": "bytes " + start + "-" + end + "/" + size,
      "Content-Length": end - start + 1,
    });
    if (phase === "retry" && result.profileRequests.length === 1)
      return res.end(Buffer.alloc(end - start + 1));
    createReadStream(supplement, { start, end }).pipe(res);
  });
  await new Promise((resolve, reject) =>
    mirror.once("error", reject).listen(0, "127.0.0.1", resolve),
  );
  env.MULTI_CONVERTER_REPAIR_PORT = String(mirror.address().port);
}
const boot = performance.now();
const child = spawn(path.resolve(executable), [], {
  cwd: path.dirname(path.resolve(executable)),
  windowsHide: true,
  env: {
    ...env,
    TMP: profile,
    TEMP: profile,
    WEBVIEW2_USER_DATA_FOLDER: profile,
    WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: `--remote-debugging-port=${port} --remote-debugging-address=127.0.0.1`,
  },
});
const exited = new Promise((resolve) => child.once("exit", resolve));
let browser;
try {
  const endpoint = `http://127.0.0.1:${port}`;
  for (let i = 0; i < 240; i++) {
    assert.equal(
      child.exitCode,
      null,
      "Installed application exited at startup",
    );
    const targets = await fetch(endpoint + "/json/list")
      .then((r) => r.json())
      .catch(() => []);
    if (
      targets.some(
        (t) =>
          t.type === "page" && new URL(t.url).hostname === "tauri.localhost",
      )
    )
      break;
    await delay(250);
  }
  browser = await chromium.connectOverCDP(endpoint, { timeout: 10_000 });
  let page;
  for (let i = 0; i < 100 && !page; i++) {
    page = browser
      .contexts()
      .flatMap((context) => context.pages())
      .find((page) => new URL(page.url()).hostname === "tauri.localhost");
    if (!page) await delay(100);
  }
  assert(page, "Installed application WebView not found");
  await page.waitForFunction(
    () => typeof window.__TAURI_INTERNALS__?.invoke === "function",
  );
  page.setDefaultTimeout(60000);
  const invoke = (command, args = {}) =>
    page.evaluate(
      ([cmd, args]) => window.__TAURI_INTERNALS__.invoke(cmd, args),
      [command, args],
    );
  result.version = await invoke("plugin:app|version");
  assert.equal(result.version, phase === "before" ? "1.0.6" : "1.0.7");
  const language = "multi-converter-language";
  if (phase === "before") {
    await page.evaluate((key) => localStorage.setItem(key, "en"), language);
  } else {
    if (phase === "after") {
      result.keptPreference = await page.evaluate(
        (key) => localStorage.getItem(key),
        language,
      );
      assert.equal(result.keptPreference, "en");
    }
    await page.locator(".goal-card").first().waitFor({ timeout: 60000 });
    if (phase === "clean") {
      const key = "multi-converter-update-installation";
      await page.evaluate(
        ([key, version]) =>
          localStorage.setItem(key, JSON.stringify({ version, progress: 100 })),
        [key, result.version],
      );
      await page.reload();
      await page.locator(".goal-card").first().waitFor({ timeout: 60000 });
      result.pendingCleared = await page.evaluate(
        (key) => !localStorage.getItem(key),
        key,
      );
      console.log("Cleared completed installation", result.pendingCleared);
    }
    if (phase === "retry") {
      // Only the detection model should be absent for this scenario.
      assert(mirror);
      await page
        .getByRole("button", { name: /^(Paramètres|Settings)$/ })
        .click();
      const panel = page.locator(".engine-diagnostics");
      await panel.getByRole("alert").first().waitFor();
      const root = cache || path.dirname(executable);
      const model = path.join(root, release ? "models/detector.onnx" : "ocr/native-v1/models/text-detection/inference.onnx");
      assert.deepEqual(await invoke("damaged_resources"), ["ocr"]);
      await assert.rejects(stat(model), { code: "ENOENT" });
      assert(
        !(await readdir(root)).some((name) => name.startsWith(".mc-repair-")),
      );
      result.rejectedBadContent = true;
      await page.screenshot({
        path: path.join(folder, "repair-incomplete.png"),
      });
      const retryStart = performance.now();
      await panel.getByRole("button").click();
      await panel.getByRole("status").waitFor();
      result.recoveryMs = Math.ceil(performance.now() - retryStart);
      assert.equal(await panel.getByRole("alert").count(), 0);
      assert.equal(result.profileRequests.length, 2);
      assert.deepEqual(result.profileRequests[0], result.profileRequests[1]);
      result.retriedSameRange = true;
      await page.keyboard.press("Escape");
    }
    if (phase === "blocked") {
      await page
        .getByRole("button", { name: /^(Paramètres|Settings)$/ })
        .click();
      const panel = page.locator(".engine-diagnostics");
      await panel.getByRole("alert").first().waitFor({ timeout: 120_000 });
      result.blocked = await invoke("damaged_resources");
      assert.deepEqual(result.blocked, [
        "ffprobe",
        "libreoffice",
        "libvips",
        "pandoc",
      ]);
      const { checks } = await invoke("bootstrap_dependencies");
      for (const id of result.blocked)
        assert.equal(checks.find((c) => c.id === id)?.available, false, id);
      assert(
        !(await readdir(path.dirname(executable))).some((name) =>
          name.startsWith(".mc-repair-"),
        ),
      );
      await page.screenshot({ path: path.join(folder, "repair-offline.png") });
      result.passed = true;
    }
    if (phase === "damaged" || phase === "engines") {
      // No repair IPC or button click before the boot report.
      await page
        .getByRole("button", { name: /^(Paramètres|Settings)$/ })
        .click();
      const panel = page.locator(".engine-diagnostics");
      const status = panel.getByRole("status");
      await status.waitFor({ timeout: 240_000 });
      result.recoveryMs = Math.ceil(performance.now() - boot);
      result.automaticRepair = await status.innerText();
      const expected =
        phase === "damaged"
          ? ["ffmpeg", "pdfium", "ocr"]
          : ["ffprobe", "libreoffice", "libvips", "pandoc"];
      for (const name of expected)
        assert(result.automaticRepair.toLowerCase().includes(name));
      assert.equal(await panel.getByRole("alert").count(), 0);
      await status.scrollIntoViewIfNeeded();
      await page.screenshot({
        path: path.join(
          folder,
          phase === "damaged" ? "automatic-repair.png" : "engines.png",
        ),
      });
      const requests = result.profileRequests?.length;
      if (mirror) assert(requests > 0);
      await panel.getByRole("button").click();
      await page
        .locator('.engine-diagnostics[aria-busy="false"]')
        .waitFor({ timeout: 240_000 });
      assert.equal(await panel.getByRole("alert").count(), 0);
      assert.equal(result.profileRequests?.length, requests);
      assert.equal(await status.count(), 0, "A second pass must be a no-op");
      await page.keyboard.press("Escape");
    }
  }
  if (phase !== "before" && phase !== "blocked") {
    if (phase === "offline") {
      await page
        .getByRole("button", { name: /^(Paramètres|Settings)$/ })
        .click();
      await page
        .locator('.engine-diagnostics[aria-busy="false"] dt')
        .first()
        .waitFor();
      await page.keyboard.press("Escape");
      result.engineChecks = await page.evaluate(measureEngineChecks);
    }
    if (phase === "clean") {
      const idle = await invoke("repair_resources", { installVisualCpp: false });
      result.needsVisualCpp = idle.needsVisualCpp;
      assert.equal(idle.needsVisualCpp, false);
      assert.equal(idle.downloadedBytes, 0);
      const runtime = release ? path.join(path.dirname(executable), "ocr/ensemble")
        : path.join(path.dirname(executable), "ocr/native-v1/runtime/windows-x64");
      assert.deepEqual((await readdir(runtime)).filter(name => /^(?:msvcp|vcruntime)/i.test(name)), []);
      result.noBundledCrt = true;
    }
    result.damaged = await invoke("damaged_resources");
    if (release) {
      const info = await invoke("get_ocr_runtime_info");
      assert.equal(info.available, true, "Installed ensemble unavailable");
      assert.equal(info.runtime, "native");
      const overlay = phase === "damaged" || phase === "retry";
      if (overlay) {
        const request = { start: detector.offset, end: detector.offset + detector.compressed - 1 };
        assert.deepEqual(result.profileRequests, phase === "retry" ? [request, request] : [request]);
        const missing = path.join(path.dirname(executable), "ocr/ensemble/models/detector.onnx");
        await assert.rejects(stat(missing), { code: "ENOENT" });
        assert(!(await readdir(cache)).some(name => name.startsWith(".mc-repair-")));
      }
      for (const [name, pin] of Object.entries(release.profile.files)) {
        const base = !overlay && name.startsWith("models/")
          ? path.join(path.dirname(executable), "ocr/ensemble") : cache;
        assert.equal(await digest(path.join(base, name)), pin.sha256, "Installed OCR mismatch: " + name);
      }
      result.ensemble = { sha256: release.sha256, overlay, verified: Object.keys(release.profile.files).length };
    }
    console.log("Inventory", result.damaged);
    const checks = (await invoke("bootstrap_dependencies")).checks;
    result.engines = checks.map(({ id, available, path: location }) => {
      if (location) console.log(id, location);
      const relative =
        location &&
        path.relative(
          path.dirname(realpathSync.native(executable)),
          realpathSync.native(location),
        );
      const fromInstall =
        !location ||
        (!path.isAbsolute(relative) && relative.split(path.sep)[0] !== "..");
      assert(fromInstall, id + " resolved outside installation");
      return { id, available, fromInstall };
    });
    assert.deepEqual(result.damaged, []);
    assert(result.engines.every((e) => e.available));
    if (["clean", "after", "offline", "damaged"].includes(phase)) {
      try {
        result.update = await invoke("plugin:updater|check", {
          timeout: 20000,
        });
      } catch (error) {
        result.updateError = String(error);
      }
      console.log("Update check", result.update, result.updateError);
    }
    if (phase === "clean" && result.update === null && result.pendingCleared) {
      await page
        .getByRole("button", { name: /^(Paramètres|Settings)$/ })
        .click();
      const check = page.getByRole("button", {
        name: /^(Rechercher une mise à jour|Check for updates)$/,
      });
      await check.click({ timeout: 60000 });
      const status = page
        .locator(".update-settings-card")
        .getByText(/Multi-Converter (est à jour|is up to date)/);
      await status.waitFor({ timeout: 60000 });
      result.updateStatus = await status.innerText();
      await page.screenshot({ path: path.join(folder, "update.png") });
      await page.keyboard.press("Escape");
    }
    const routes = [
      ["png", "jpg"],
      ["wav", "mp3"],
      ["mp4", "webm"],
      ["docx", "pdf"],
      ["md", "docx"],
      ["pdf", "png"],
      ["mixed.pdf", "txt"],
    ];
    const outputDir = await invoke("create_temp_output_folder");
    const destinationDir = path.resolve(folder, "exports-" + phase);
    await mkdir(destinationDir, { recursive: true });
    result.routes = [];
    for (const [input, targetFormat] of routes) {
      const inputPath = path.resolve(
        "tests/fixtures/formats",
        input.includes(".") ? input : "sample." + input,
      );
      const before = await digest(inputPath);
      const desc = await invoke("describe_paths", { paths: [inputPath] });
      assert.equal(desc.files.length, 1, input);
      const job = {
        id: "audit-" + crypto.randomUUID(),
        inputPath,
        outputDir,
        targetFormat,
        qualityProfile: "balanced",
        operation: "convert",
      };
      if (phase === "repaired" && input === "docx") {
        const first = invoke("start_conversion", { job }).then(
          () => "unexpected completion",
          (error) => String(error),
        );
        await delay(100);
        const accepted = await invoke("cancel_conversion", { jobId: job.id });
        const error = await first;
        assert(accepted && /annul|cancel/i.test(error), error);
        const partials = await readdir(path.join(outputDir, job.id)).catch(
          (error) => {
            if (error.code === "ENOENT") return [];
            throw error;
          },
        );
        assert.deepEqual(partials, []);
        assert.equal(await digest(inputPath), before);
        result.cancelledWithoutOutput = true;
      }
      const { outputPath, outputBytes, engine } = await invoke(
        "start_conversion",
        { job },
      );
      assert(outputBytes > 0 && (await stat(outputPath)).size === outputBytes);
      const exported = await invoke("export_to_folder", {
        filePaths: [outputPath],
        outputDir,
        destinationDir,
        entries: null,
      });
      assert.equal(exported.files.length, 1);
      const name = exported.files[0];
      const saved = path.isAbsolute(name)
        ? name
        : path.join(destinationDir, name);
      assert.equal(await digest(saved), await digest(outputPath));
      if (input === "mixed.pdf") {
        const text = await readFile(saved, "utf8");
        assert.match(text, /Café Atlas 73111/);
        assert.match(text, /Budget 41911/);
      }
      assert.equal(await digest(inputPath), before);
      console.log(input, targetFormat, outputBytes, engine);
      result.routes.push({ input, targetFormat, outputBytes, engine });
    }
    if (phase === "repaired")
      result.iconMatrix = await checkIconMatrix(invoke, outputDir);
    assert(await invoke("cleanup_temp_output_folder", { folder: outputDir }));
    if (phase === "offline")
      assert(
        result.updateError,
        "Expected the proxy to block the online update check",
      );
    if (phase === "clean" || phase === "damaged")
      assert.equal(result.update, null, "Unexpected updater response");
  }
  if (phase === "clean")
    assert(
      result.pendingCleared,
      "Completed update marker remained on next launch",
    );
  result.passed = true;
} finally {
  mirror?.close();
  await writeFile(
    path.join(folder, phase + ".json"),
    JSON.stringify(result, null, 2),
  );
  if (browser) await browser.close().catch(() => {});
  if (child.exitCode === null) child.kill();
  await exited;
}
