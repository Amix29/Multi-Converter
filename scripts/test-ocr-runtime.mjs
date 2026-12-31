import { chromium } from "@playwright/test";
import { stagedTestReader } from "./lib/ocr-ensemble-profile.mjs";
import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import process from "node:process";
import { extractOcrRuntimeArchive, hostOcrPlatform, ocrRuntimeArchivePath, ocrRuntimeLibraryEnvironment } from "./lib/ocr-runtime-archive.mjs";

const root = process.cwd();
const platform = hostOcrPlatform();
const runtimeArchive = ocrRuntimeArchivePath(root, platform);
let directRoot = null;
if (platform === "windows-x64") {
  for (const profile of ["native-system", "v3"]) {
    const candidate = path.join(root, `src-tauri/bundled-engine-profiles/windows-x64/${profile}/ocr`);
    if ((await fs.stat(path.join(candidate, "runtime/windows-x64/ocr-worker.exe")).catch(() => null))?.isFile()) { directRoot = candidate; break; }
  }
}
const staged = stagedTestReader();
const directWorker = staged?.exe ?? (directRoot && path.join(directRoot, "runtime/windows-x64/ocr-worker.exe"));
const useDirect = directWorker && (await fs.stat(directWorker).catch(() => null))?.isFile();
const models = staged?.models ?? (useDirect ? path.join(directRoot, "models") : path.join(root, "src-tauri", "ocr-resources", "models"));
if (!useDirect) await assertFile(runtimeArchive, "archive du runtime OCR préparé");
await assertDirectory(models, "modèles OCR préparés");

const temporary = await fs.mkdtemp(path.join(os.tmpdir(), "multi-converter-ocr-smoke-"));
const input = path.join(temporary, "clean-french.png");
const output = path.join(temporary, "result.json");
const expected = "Multi-Converter OCR local 2026 - façade déjà été";
try {
  const executable = useDirect ? directWorker : await extractOcrRuntimeArchive(runtimeArchive, path.join(temporary, "runtime"), platform);
  if (!staged && ["linux", "darwin"].includes(process.platform)) {
    await assertDirectory(
      path.join(path.dirname(executable), "_internal", "paddle", "libs"),
      "répertoire des bibliothèques Paddle",
    );
  }
  await renderFixture(input, expected);
  const started = performance.now();
  await recognize(executable, models, input, output);
  const elapsed = Math.round(performance.now() - started);
  const result = JSON.parse(await fs.readFile(output, "utf8"));
  const actual = normalize(result.text ?? "");
  const target = normalize(expected);
  const accuracy = 1 - levenshtein(actual, target) / Math.max(1, target.length);
  if (accuracy < 0.98) {
    throw new Error(`Précision OCR propre insuffisante: ${(accuracy * 100).toFixed(2)} %, résultat « ${actual} »`);
  }
  console.log(`OCR ${staged ? "staged ensemble" : "packaged runtime"} passed: ${(accuracy * 100).toFixed(2)} % character accuracy in ${elapsed} ms (${platform}, CPU).`);
} finally {
  await fs.rm(temporary, { recursive: true, force: true });
}

async function renderFixture(target, text) {
  const browser = await chromium.launch({ headless: true });
  try {
    const page = await browser.newPage({ viewport: { width: 2400, height: 420 }, deviceScaleFactor: 1 });
    await page.route("**/*", (route) => route.abort());
    await page.setContent(`<!doctype html><style>html,body{margin:0;width:100%;height:100%;background:#fff}body{display:grid;place-items:center;color:#111;font:72px Arial,sans-serif}</style><div>${escapeHtml(text)}</div>`);
    await page.screenshot({ path: target, animations: "disabled" });
  } finally {
    await browser.close();
  }
}

function recognize(workerPath, modelsPath, inputPath, outputPath) {
  return new Promise((resolve, reject) => {
    const libraryEnvironment = ocrRuntimeLibraryEnvironment(workerPath);
    const child = spawn(workerPath, [...(staged?.prefix ?? []), "--serve", "--models", modelsPath, "--provider", "cpu"], {
      windowsHide: true,
      stdio: ["pipe", "pipe", "pipe"],
      env: {
        ...process.env,
        HF_HUB_OFFLINE: "1",
        PADDLE_PDX_DISABLE_MODEL_SOURCE_CHECK: "true",
        NO_PROXY: "*",
        ...libraryEnvironment,
        ...(staged?{OMP_THREAD_LIMIT:"1",OMP_NUM_THREADS:"1"}:{}),
      },
    });
    let stdout = "";
    let stderr = "";
    let completed = false;
    const networkTimer = process.env.MC_OCR_OBSERVE_NETWORK === "1"
      ? setInterval(() => assertNoNetworkSockets(child.pid), 250)
      : null;
    const timer = setTimeout(() => {
      child.kill();
      reject(new Error("Le runtime OCR empaqueté a dépassé 180 secondes."));
    }, 180_000);
    child.stderr.on("data", (chunk) => {
      stderr = `${stderr}${chunk}`.slice(-8_000);
    });
    child.stdout.on("data", (chunk) => {
      stdout += chunk;
      let newline = stdout.indexOf("\n");
      while (newline >= 0) {
        const line = stdout.slice(0, newline).trim();
        stdout = stdout.slice(newline + 1);
        if (line) {
          const message = JSON.parse(line);
          if (message.type === "ready") {
            child.stdin.write(`${JSON.stringify({ schemaVersion: 1, jobId: "runtime-smoke", input: inputPath, output: outputPath })}\n`);
          } else if (message.type === "completed") {
            completed = true;
            child.stdin.end();
          } else if (message.type === "failed") {
            child.kill();
            clearTimeout(timer);
            reject(new Error(`Le runtime OCR a échoué: ${message.message}`));
          }
        }
        newline = stdout.indexOf("\n");
      }
    });
    child.on("error", (error) => {
      clearTimeout(timer);
      reject(error);
    });
    child.on("exit", (code) => {
      clearTimeout(timer);
      if (networkTimer) clearInterval(networkTimer);
      if (completed && code === 0) resolve();
      else reject(new Error(`Le runtime OCR s’est arrêté (${code}): ${stderr}`));
    });
  });
}

function assertNoNetworkSockets(pid) {
  if (!pid || process.platform === "win32") return;
  const result = spawnSync("lsof", ["-nP", "-a", "-p", String(pid), "-iTCP", "-iUDP"], {
    encoding: "utf8", stdio: ["ignore", "pipe", "pipe"],
  });
  if (result.status === 0 && result.stdout.trim()) {
    throw new Error(`Le worker OCR a ouvert une connexion réseau:\n${result.stdout.trim()}`);
  }
  if (![0, 1].includes(result.status)) throw new Error(`Observation réseau OCR impossible: ${result.stderr}`);
}

function normalize(value) {
  return value.normalize("NFC").toLocaleLowerCase("fr").replace(/\s+/g, " ").trim();
}

function levenshtein(left, right) {
  let previous = Array.from({ length: right.length + 1 }, (_, index) => index);
  for (let leftIndex = 1; leftIndex <= left.length; leftIndex += 1) {
    const current = [leftIndex];
    for (let rightIndex = 1; rightIndex <= right.length; rightIndex += 1) {
      current[rightIndex] = Math.min(
        current[rightIndex - 1] + 1,
        previous[rightIndex] + 1,
        previous[rightIndex - 1] + Number(left[leftIndex - 1] !== right[rightIndex - 1]),
      );
    }
    previous = current;
  }
  return previous[right.length];
}

function escapeHtml(value) {
  return value.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
}

async function assertFile(filePath, label) {
  const stat = await fs.stat(filePath).catch(() => null);
  if (!stat?.isFile()) throw new Error(`${label} absent: ${filePath}`);
}

async function assertDirectory(filePath, label) {
  const stat = await fs.stat(filePath).catch(() => null);
  if (!stat?.isDirectory()) throw new Error(`${label} absent: ${filePath}`);
}
