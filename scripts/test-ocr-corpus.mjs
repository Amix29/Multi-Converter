import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import process from "node:process";
import { nativeSidecarName } from "./lib/host-sidecar.mjs";
import { openOcrTestWorker } from "./lib/ocr-test-worker.mjs";

const root = process.cwd();
const manifestPath = path.join(root, "tests", "fixtures", "ocr", "corpus-manifest.json");
const requestedIds = new Set((process.env.MULTI_CONVERTER_OCR_CORPUS_CASES ?? "").split(",").map((value) => value.trim()).filter(Boolean));
const partial = requestedIds.size > 0;
const reportPath = process.env.MULTI_CONVERTER_OCR_CORPUS_REPORT
  ? path.resolve(process.env.MULTI_CONVERTER_OCR_CORPUS_REPORT)
  : path.join(root, "test-results", "phase-6", partial ? "ocr-corpus-partial.json" : "ocr-corpus.json");

const manifest = JSON.parse(await fs.readFile(manifestPath, "utf8"));
await validateManifest(manifest);
const selectedCases = partial ? manifest.cases.filter(({ id }) => requestedIds.has(id)) : manifest.cases;
if (partial && selectedCases.length !== requestedIds.size) throw new Error("Un identifiant demandé est absent du manifeste OCR.");
const temporary = await fs.mkdtemp(path.join(os.tmpdir(), "multi-converter-ocr-corpus-"));
let worker;
let runFailed = false;
try {
  const session = await openOcrTestWorker(temporary);
  worker = session.worker;
  const { platform, runtimeArchive, directExecutable, models, workerPrefix, extractionMs } = session;
  const results = [];
  const failures = [];
  const recognitionCache = new Map();
  for (const fixture of selectedCases.filter(({ kind }) => kind === "ocr-image")) {
    const result = await recognizeFixture(worker, fixture, temporary, recognitionCache);
    results.push(result);
    validateAccuracy(fixture, result, failures);
    logResult(result);
  }
  const pdfCases = selectedCases.filter(({ kind }) => kind === "pdf-hybrid");
  const pdfium = pdfCases.length ? await pdfiumExecutable() : null;
  for (const fixture of pdfCases) {
    const result = await recognizePdfFixture(worker, pdfium, fixture, temporary);
    results.push(result);
    validateAccuracy(fixture, result, failures);
    logResult(result);
  }
  const formatCases = selectedCases.filter(({ kind }) => kind === "rust-normalization");
  if (formatCases.length) {
    const normalized = await fs.mkdtemp(path.join(temporary, "normalized-"));
    runRustNormalizationTest(normalized);
    for (const fixture of formatCases) {
      const input = path.join(normalized, path.parse(fixture.input).name + ".png");
      await assertFile(input, "image normalisée par Rust");
      const result = await recognizeFixture(worker, fixture, temporary, recognitionCache, input);
      results.push(result);
      validateAccuracy(fixture, result, failures);
      logResult(result);
    }
  }
  const clean = results.filter(({ id }) => id.startsWith("clean-"));
  const difficult = results.filter(({ kind, id }) => kind === "ocr-image" && !id.startsWith("clean-") && id !== "blank");
  const measured = results.filter(({ elapsedMs }) => elapsedMs > 0);
  const memorySamples = results.map(({ workerWorkingSetBytes }) => workerWorkingSetBytes)
    .filter((value) => Number.isFinite(value) && value > 0);
  const distinctInputFiles = new Set(selectedCases.map(({ sha256 }) => sha256)).size;
  const network = await worker.network.stop();
  const report = {
    network,
    schemaVersion: 1,
    partial,
    distinctInputFiles,
    recognitionRequests: worker.recognitionRequests,
    platform,
    runtimeArchiveSha256: directExecutable ? null : await sha256(runtimeArchive),
    directExecutable: directExecutable ? path.relative(root, directExecutable).replaceAll("\\", "/") : null,
    directExecutableSha256: directExecutable ? await sha256(directExecutable) : null,
    workerPrefix,
    modelsDirectory: path.relative(root, models).replaceAll("\\", "/"),
    runtimeExtractionMs: extractionMs,
    runtimeInitializationMs: worker.initializationMs,
    peakWorkerWorkingSetBytes: memorySamples.length ? Math.max(...memorySamples) : null,
    memoryMeasurement: "Maximum of sampled main-process RSS/working-set values; child processes excluded.",
    medianRecognitionMs: median(measured.map(({ elapsedMs }) => elapsedMs)),
    cleanMean: clean.length ? mean(clean.map(({ accuracy }) => accuracy)) : null,
    difficultMean: difficult.length ? mean(difficult.map(({ accuracy }) => accuracy)) : null,
    networkSamples: worker.network.samples,
    observedWorkerConnections: worker.network.connections,
    results,
  };
  await fs.mkdir(path.dirname(reportPath), { recursive: true });
  await fs.writeFile(reportPath, `${JSON.stringify(report, null, 2)}\n`, "utf8");
  if (network.error) failures.push(network.error);
  if (worker.network.connections.length) {
    failures.push(`le worker OCR a créé ${worker.network.connections.length} connexion(s) distante(s)`);
  }
  if (failures.length) throw new Error(`Corpus OCR insuffisant:\n- ${failures.join("\n- ")}`);
  console.log(
    `OCR ${partial ? "corpus probe" : "corpus"} passed: ${results.length} cases on ${distinctInputFiles} distinct input files, ${worker.recognitionRequests} worker requests, clean mean ${formatAccuracy(report.cleanMean)}, difficult mean ${formatAccuracy(report.difficultMean)}, median ${report.medianRecognitionMs} ms, peak ${formatBytes(report.peakWorkerWorkingSetBytes)} (${platform}, CPU).`,
  );
  console.log("OCR worker network observation", network);
} catch (error) {
  runFailed = true;
  throw error;
} finally {
  await worker?.close(runFailed);
  await fs.rm(temporary, { recursive: true, force: true });
}

async function validateManifest(manifest) {
  const failures = [];
  if (manifest.schemaVersion !== 1) failures.push("schemaVersion doit valoir 1");
  if (manifest.cases?.length < 40) failures.push("au moins 40 cas sont requis");
  const counts = countBy(manifest.cases ?? [], ({ category }) => category);
  if (counts.clean !== 21) failures.push("21 blocs de texte propres sont requis");
  if ((counts.difficult ?? 0) < 9) failures.push("au moins 9 cas difficiles sont requis");
  if (counts["image-format"] !== 5) failures.push("les cinq formats image sont requis");
  if (counts.pdf !== 3) failures.push("les PDF natif, scanné et mixte sont requis");
  const cleanLanguages = countBy(manifest.cases.filter(({ category }) => category === "clean"), ({ language }) => language);
  for (const language of ["fr", "en", "es", "de", "it", "pt", "ja"]) {
    if (cleanLanguages[language] !== 3) failures.push(`trois blocs propres ${language} sont requis`);
  }
  const ids = new Set();
  const fixtureRoot = `${path.resolve(root, "tests", "fixtures", "ocr")}${path.sep}`.toLowerCase();
  for (const fixture of manifest.cases ?? []) {
    if (!/^[a-z0-9][a-z0-9-]*$/u.test(fixture.id ?? "") || ids.has(fixture.id)) {
      failures.push(`identifiant invalide ou dupliqué: ${fixture.id}`);
    }
    ids.add(fixture.id);
    if (!["ocr-image", "pdf-hybrid", "rust-normalization"].includes(fixture.kind)) {
      failures.push(`${fixture.id}: type de cas inconnu`);
    }
    if (!fixture.input || typeof fixture.expected !== "string" || !fixture.language ||
        !Number.isFinite(fixture.threshold) || fixture.threshold <= 0 || fixture.threshold > 1) {
      failures.push(`${fixture.id ?? "cas inconnu"}: contrat incomplet`);
      continue;
    }
    if (!fixture.provenance || !fixture.license) failures.push(`${fixture.id}: provenance ou licence absente`);
    const input = path.resolve(root, fixture.input);
    if (!input.toLowerCase().startsWith(fixtureRoot)) failures.push(`${fixture.id}: entrée hors du corpus`);
    else if (await sha256(input) !== fixture.sha256) failures.push(`${fixture.id}: SHA-256 inattendu`);
  }
  if (failures.length) throw new Error(`Manifeste OCR invalide:\n- ${failures.join("\n- ")}`);
}

async function recognizeFixture(workerInstance, fixture, temporaryRoot, cache, input = path.resolve(root, fixture.input)) {
  let recognized = cache.get(input);
  const cacheHit = Boolean(recognized);
  if (!recognized) {
    const output = path.join(temporaryRoot, `${fixture.id}.json`);
    const started = performance.now();
    const payload = await workerInstance.recognize(fixture.id, input, output);
    recognized = {
      payload,
      elapsedMs: Math.round(performance.now() - started),
      workerWorkingSetBytes: await workingSet(workerInstance.pid),
    };
    cache.set(input, recognized);
  }
  const actual = fixture.blockIndex === undefined
    ? recognized.payload.text
    : recognized.payload.pages[0].blocks[fixture.blockIndex]?.text;
  if (typeof actual !== "string") throw new Error(`${fixture.id}: bloc OCR absent`);
  return scoredResult(fixture, actual, cacheHit ? 0 : recognized.elapsedMs, recognized.workerWorkingSetBytes);
}

async function recognizePdfFixture(workerInstance, pdfium, fixture, temporaryRoot) {
  const input = path.resolve(root, fixture.input);
  const inspectionPath = path.join(temporaryRoot, `${fixture.id}-inspection.json`);
  run(pdfium, ["--inspect-text", input, inspectionPath], "inspection PDFium");
  const inspection = JSON.parse(await fs.readFile(inspectionPath, "utf8"));
  const actualSources = inspection.pages.map(({ usable }) => usable ? "native" : "ocr");
  if (JSON.stringify(actualSources) !== JSON.stringify(fixture.expectedSources)) {
    throw new Error(`${fixture.id}: sources ${JSON.stringify(actualSources)} au lieu de ${JSON.stringify(fixture.expectedSources)}`);
  }
  const pages = [];
  const started = performance.now();
  for (const page of inspection.pages) {
    if (page.usable) {
      pages.push(page.text);
      continue;
    }
    const rendered = path.join(temporaryRoot, `${fixture.id}-page-${page.pageNumber}.png`);
    const cropped = path.join(temporaryRoot, `${fixture.id}-page-${page.pageNumber}-cropped.png`);
    const output = path.join(temporaryRoot, `${fixture.id}-page-${page.pageNumber}.json`);
    run(pdfium, ["--render", input, rendered, "--page", String(page.pageNumber), "--format", "png", "--dpi", "300"], "rendu PDFium");
    cropLightPageBorder(rendered, cropped);
    const result = await workerInstance.recognize(`${fixture.id}-${page.pageNumber}`, cropped, output);
    pages.push(result.text);
  }
  return scoredResult(fixture, pages.join(" "), Math.round(performance.now() - started), await workingSet(workerInstance.pid));
}

function validateAccuracy(fixture, result, failures) {
  if (fixture.id === "blank" && result.actual !== "") failures.push(`blank: résultat non vide « ${result.actual} »`);
  if (result.accuracy < fixture.threshold) failures.push(
    `${fixture.id}: précision ${(result.accuracy * 100).toFixed(2)} % < ${(fixture.threshold * 100).toFixed(0)} %, résultat « ${result.actual} »`,
  );
}

function scoredResult(fixture, rawActual, elapsedMs, workerWorkingSetBytes) {
  const actual = normalize(rawActual);
  const expected = normalize(fixture.expected);
  const accuracy = expected ? 1 - levenshtein(actual, expected) / Math.max(1, Array.from(expected).length) : Number(actual === "");
  return { id: fixture.id, kind: fixture.kind, accuracy, elapsedMs, workerWorkingSetBytes, actual };
}

async function pdfiumExecutable() {
  const name = nativeSidecarName("pdfium-render");
  const candidate = process.env.MULTI_CONVERTER_TEST_PDFIUM_RENDER
    ?? path.join(root, "src-tauri", "bundled-engines", "pdfium", "compatible", "bin", name);
  await assertFile(candidate, "exécutable PDFium préparé");
  return candidate;
}

function run(executable, args, label) {
  const result = spawnSync(executable, args, { cwd: root, stdio: "inherit", windowsHide: true });
  if (result.status !== 0) throw new Error(`${label} en échec (${result.status ?? "sans code"}).`);
}

function runRustNormalizationTest(outputDirectory) {
  const result = spawnSync("node", ["scripts/cargo-test-temp.mjs", "test", "--manifest-path", "src-tauri/Cargo.toml", "--lib", "ocr::validation::tests::phase_6_manifest_image_formats_are_normalized_without_touching_sources", "--", "--exact"], {
    cwd: root, stdio: "inherit", windowsHide: true,
    env: { ...process.env, MULTI_CONVERTER_OCR_NORMALIZED_OUTPUT: outputDirectory },
  });
  if (result.status !== 0) throw new Error("La normalisation Rust des cinq formats a échoué.");
}

function cropLightPageBorder(input, output) {
  const ffmpeg = bundledSidecar("ffmpeg");
  const ffprobe = bundledSidecar("ffprobe");
  const dimensionsProbe = spawnSync(ffprobe, ["-v", "error", "-select_streams", "v:0", "-show_entries", "stream=width,height", "-of", "json", input], {
    cwd: root, encoding: "utf8", windowsHide: true,
  });
  if (dimensionsProbe.status !== 0) throw new Error("Dimensions de la page PDF illisibles.");
  const stream = JSON.parse(dimensionsProbe.stdout).streams?.[0];
  const detection = spawnSync(ffmpeg, ["-hide_banner", "-i", input, "-vf", "negate,bbox=min_val=20", "-frames:v", "1", "-f", "null", "-"], {
    cwd: root, encoding: "utf8", windowsHide: true,
  });
  const bounds = detection.stderr.match(/x1:(\d+) x2:(\d+) y1:(\d+) y2:(\d+) w:(\d+) h:(\d+)/);
  if (!bounds || !stream?.width || !stream?.height) throw new Error("Bord clair de la page PDF introuvable.");
  const [, xText, , yText, , widthText, heightText] = bounds;
  const [width, height, x, y] = [widthText, heightText, xText, yText].map(Number);
  const margin = Math.max(24, height * 2);
  const left = Math.max(0, x - margin);
  const top = Math.max(0, y - margin);
  const right = Math.min(stream.width, x + width + margin);
  const bottom = Math.min(stream.height, y + height + margin);
  run(ffmpeg, ["-y", "-loglevel", "error", "-i", input, "-vf", `crop=${right - left}:${bottom - top}:${left}:${top}`, "-frames:v", "1", output], "recadrage PDF OCR");
}

function bundledSidecar(name) {
  return path.join(root, "src-tauri", "binaries", nativeSidecarName(name));
}

async function workingSet(pid) {
  if (process.platform === "linux") {
    const status = await fs.readFile(`/proc/${pid}/status`, "utf8").catch(() => "");
    const kib = status.match(/^VmRSS:\s+(\d+)\s+kB$/mu)?.[1];
    return kib ? Number(kib) * 1024 : null;
  }
  if (process.platform === "darwin") {
    const probe = spawnSync("ps", ["-o", "rss=", "-p", String(pid)], { encoding: "utf8" });
    const kib = Number(probe.stdout?.trim());
    return probe.status === 0 && kib > 0 ? kib * 1024 : null;
  }
  if (process.platform !== "win32") return null;
  const probe = spawnSync("powershell", ["-NoProfile", "-Command", `(Get-Process -Id ${pid} -ErrorAction Stop).WorkingSet64`], { encoding: "utf8", windowsHide: true });
  const value = Number(probe.stdout.trim());
  return Number.isFinite(value) ? value : null;
}

function normalize(value) {
  return value.normalize("NFC").toLocaleLowerCase("und").replace(/\s+/gu, " ").trim();
}

function levenshtein(left, right) {
  const leftChars = Array.from(left);
  const rightChars = Array.from(right);
  let previous = Array.from({ length: rightChars.length + 1 }, (_, index) => index);
  for (let leftIndex = 1; leftIndex <= leftChars.length; leftIndex += 1) {
    const current = [leftIndex];
    for (let rightIndex = 1; rightIndex <= rightChars.length; rightIndex += 1) {
      current[rightIndex] = Math.min(current[rightIndex - 1] + 1, previous[rightIndex] + 1, previous[rightIndex - 1] + Number(leftChars[leftIndex - 1] !== rightChars[rightIndex - 1]));
    }
    previous = current;
  }
  return previous[rightChars.length];
}

function countBy(values, selector) {
  return values.reduce((counts, value) => ({ ...counts, [selector(value)]: (counts[selector(value)] ?? 0) + 1 }), {});
}

function mean(values) {
  return values.reduce((total, value) => total + value, 0) / Math.max(1, values.length);
}

function median(values) {
  const sorted = [...values].sort((left, right) => left - right);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[middle] : Math.round((sorted[middle - 1] + sorted[middle]) / 2);
}

function formatBytes(value) {
  if (value === null) return "unavailable";
  return `${(value / 1024 / 1024).toFixed(1)} MiB`;
}

function formatAccuracy(value) {
  return value === null ? "not evaluated" : `${(value * 100).toFixed(2)} %`;
}

function logResult(result) {
  console.log(`- ${result.id}: ${(result.accuracy * 100).toFixed(2)} %, ${result.elapsedMs} ms`);
}

async function sha256(filePath) {
  return createHash("sha256").update(await fs.readFile(filePath)).digest("hex");
}

async function assertFile(filePath, label) {
  const stat = await fs.stat(filePath).catch(() => null);
  if (!stat?.isFile()) throw new Error(`${label} absent: ${filePath}`);
}
