// Injected only by the package-webview-tests feature in a disposable runner.
const invoke = (name, args = {}) => window.__TAURI_INTERNALS__.invoke(name, args);
const emit = (event, payload) => invoke("plugin:event|emit", { event, payload });
const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
const check = (condition, message) => { if (!condition) throw Error(message); };
const report = { phase: fixture.phase, routes: [] };
const query = selector => document.querySelector(selector);
async function waitFor(get, description, ms = 30000) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    const value = get();
    if (value) return value;
    await pause(80);
  }
  throw Error("Timeout " + description + " " + document.body.innerText.slice(-450));
}

async function reader() {
  const button = regex => Array.from(document.querySelectorAll("button")).find(
    item => !item.disabled && item.offsetWidth && regex.test(item.innerText.trim()));
  const card = await waitFor(() => document.querySelectorAll(".goal-card")[2], "OCR objective");
  card.click();
  await waitFor(() => button(/^(Browse|Parcourir)$/i), "file import");
  const started = Date.now();
  await emit("tauri://drag-drop", { paths: [fixture.png] });
  await waitFor(() => query('[data-testid="workspace-file"]'), "first file");
  report.importMs = Date.now() - started;
  check(report.importMs < 5000, "Slow first import");
  (await waitFor(() => button(/^(Extract text|Extraire le texte)$/i), "OCR action", 120000)).click();
  await waitFor(() => query(".reader-modes, .ocr-processing-error"), "OCR", 180000);
  check(!query(".ocr-processing-error"), query(".ocr-processing-error")?.textContent);
  await waitFor(() => query(".reader-text-overlay"), "OCR text overlay");
  check(!query(".reader-geometry-note"), "unaligned OCR");
  document.querySelectorAll(".reader-modes button")[1].click();
  const text = await waitFor(() => query(".reader-text pre")?.innerText, "OCR output");
  const normalize = s => s.normalize("NFC").toLowerCase().replace(/\s+/gu, " ");
  for (const line of fixture.lines) check(normalize(text).includes(normalize(line)), line);
  report.verifiedLines = fixture.lines.length;
}

async function run() {
  if (fixture.phase === "imports") {
    report.imports = await measureImports(fixture);
    report.passed = true;
    return;
  }
  report.version = await invoke("plugin:app|version");
  check(report.version === fixture.version, "unexpected version");
  const key = "multi-converter-language";
  if (fixture.phase === "clean") localStorage.setItem(key, "en");
  else check(localStorage.getItem(key) === "en", "lost language preference");
  if (["permission", "missing", "corrupt"].includes(fixture.phase)) {
    const settings = await waitFor(() => query(".topbar-actions > button:last-child"), "settings");
    settings.click();
    const status = await waitFor(() => query('.engine-diagnostics[aria-busy="false"] .repair-result'), "automatic repair", 60000);
    check(/OCR/.test(status.textContent), "Expected OCR repair");
    report.recoveryMs = Math.ceil(performance.now());
    query(".settings-header button").click();
    await waitFor(() => !query(".settings-header"), "close settings");
  }
  await reader();
  const info = await invoke("get_ocr_runtime_info");
  check(info.available && info.provider === "cpu" && info.runtime === "official", JSON.stringify(info));
  report.runtime = info.runtime;
  if (fixture.phase === "clean") report.engineChecks = await measureEngineChecks();
  const idle = await invoke("repair_resources", { installVisualCpp: false });
  check(idle.downloadedBytes === 0 && !idle.damagedResources.length && !idle.repairedResources.length, JSON.stringify(idle));
  const { checks } = await invoke("bootstrap_dependencies");
  report.tools = {};
  for (const id of ["ffmpeg", "ffprobe", "pdfium", "pandoc", "libreoffice", "libvips"]) {
    const tool = checks.find(t => t.id === id);
    check(tool?.available && tool.path, JSON.stringify(tool ?? id));
    report.tools[id] = tool.path;
  }
  const outputDir = await invoke("create_temp_output_folder");
  try {
    for (const [source, targetFormat] of fixture.routes) {
      const inputPath = fixture.inputs + "/sample." + source;
      const desc = await invoke("describe_paths", { paths: [inputPath] });
      check(desc.files.length === 1, source);
      const job = { inputPath, targetFormat, outputDir, operation: "convert",
        qualityProfile: "balanced", id: "package-" + Date.now() + "-" + source };
      const { outputBytes, outputPath, engine } = await invoke("start_conversion", { job });
      check(outputBytes > 0, targetFormat);
      const saved = await invoke("export_to_folder", { filePaths: [outputPath], outputDir,
        destinationDir: fixture.destination, entries: null });
      check(saved.files.length === 1, "export " + targetFormat);
      report.routes.push({ source, targetFormat, outputBytes, engine, file: saved.files[0] });
    }
  } finally {
    check(await invoke("cleanup_temp_output_folder", { folder: outputDir }), "cleanup");
  }
  report.passed = true;
}

run().catch(error => { report.error = String(error); })
  .finally(() => emit("mc-package-result", report));
