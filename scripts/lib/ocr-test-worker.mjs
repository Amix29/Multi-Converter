import { spawn } from "node:child_process";
import { stagedTestReader } from "./ocr-ensemble-profile.mjs";
import fs from "node:fs/promises";
import path from "node:path";
import { once } from "node:events";
import readline from "node:readline";
import { extractOcrRuntimeArchive, hostOcrPlatform, ocrRuntimeArchivePath, ocrRuntimeLibraryEnvironment } from "./ocr-runtime-archive.mjs";

export async function openOcrTestWorker(temporary) {
  const root = process.cwd();
  const platform = hostOcrPlatform();
  const runtimeArchive = ocrRuntimeArchivePath(root, platform);
  let preparedRoot = null;
  if (platform === "windows-x64") {
    for (const profile of ["native-system", "v3"]) {
      const candidate = path.join(root, `src-tauri/bundled-engine-profiles/windows-x64/${profile}/ocr`);
      if ((await fs.stat(path.join(candidate, "runtime/windows-x64/ocr-worker.exe")).catch(() => null))?.isFile()) { preparedRoot = candidate; break; }
    }
  }
  const preparedExecutable = preparedRoot && path.join(preparedRoot, "runtime/windows-x64/ocr-worker.exe");
  const staged = process.env.MULTI_CONVERTER_OCR_CORPUS_EXECUTABLE || process.env.MULTI_CONVERTER_OCR_CORPUS_MODELS ? null : stagedTestReader();
  const directExecutable = staged?.exe ?? (process.env.MULTI_CONVERTER_OCR_CORPUS_EXECUTABLE
    ? path.resolve(process.env.MULTI_CONVERTER_OCR_CORPUS_EXECUTABLE)
    : preparedExecutable && (await fs.stat(preparedExecutable).catch(() => null))?.isFile() ? preparedExecutable : null);
  const models = staged?.models ?? (process.env.MULTI_CONVERTER_OCR_CORPUS_MODELS
    ? path.resolve(process.env.MULTI_CONVERTER_OCR_CORPUS_MODELS)
    : preparedRoot ? path.join(preparedRoot, "models") : path.join(root, "src-tauri", "ocr-resources", "models"));
  const workerPrefix = staged?.prefix ?? JSON.parse(process.env.MULTI_CONVERTER_OCR_CORPUS_PREFIX ?? "[]");
  if (!Array.isArray(workerPrefix) || workerPrefix.length > 8 || workerPrefix.some(value => typeof value !== "string" || value.length > 4096)) {
    throw new Error("Invalid explicit OCR corpus executable prefix");
  }
  if (directExecutable) await assertFile(directExecutable, "exécutable OCR direct");
  else await assertFile(runtimeArchive, "archive du runtime OCR préparé");
  await assertDirectory(models, "modèles OCR préparés");
  const extractionStarted = performance.now();
  const executable = directExecutable
    ?? await extractOcrRuntimeArchive(runtimeArchive, path.join(temporary, "runtime"), platform);
  const extractionMs = Math.round(performance.now() - extractionStarted);
  const worker = await startWorker(executable, models, workerPrefix);
  return { worker, platform, runtimeArchive, directExecutable, models, workerPrefix, extractionMs };
}

async function startWorker(workerPath, modelsPath, workerPrefix) {
  const started = performance.now();
  const child = spawn(workerPath, [...workerPrefix, "--serve", "--models", modelsPath, "--provider", "cpu"], {
    windowsHide: true,
    stdio: ["pipe", "pipe", "pipe"],
    env: { ...process.env, ...ocrRuntimeLibraryEnvironment(workerPath),
      ...(/^mc-ocr-ensemble(?:\.exe)?$/.test(path.basename(workerPath))?{OMP_THREAD_LIMIT:"1",OMP_NUM_THREADS:"1"}:{}), HF_HUB_OFFLINE: "1", PADDLE_PDX_DISABLE_MODEL_SOURCE_CHECK: "true", NO_PROXY: "*" },
  });
  const network = monitorNetwork(child.pid);
  let stderr = "";
  child.stderr.on("data", (chunk) => { stderr = `${stderr}${chunk}`.slice(-8_000); });
  const lines = readline.createInterface({ input: child.stdout })[Symbol.asyncIterator]();
  let ready;
  try {
    ready = await nextMessage(lines, process.platform === "darwin" ? 90_000 : 30_000);
    if (ready.type !== "ready") throw new Error("Message initial OCR inattendu");
  }
  catch (error) {
    child.kill();
    await network.stop();
    throw new Error(`${error.message}; worker exit=${child.exitCode}; stderr=${stderr}`);
  }
  return {
    pid: child.pid,
    initializationMs: Math.round(performance.now() - started),
    network,
    recognitionRequests: 0,
    async recognize(jobId, input, output) {
      this.recognitionRequests += 1;
      child.stdin.write(`${JSON.stringify({ schemaVersion: 1, jobId, input, output })}\n`);
      let message;
      try {
        message = await nextMessage(lines, 180_000);
      } catch (error) {
        throw new Error(`${jobId}: ${error.message}; worker exit=${child.exitCode}; stderr=${stderr}`);
      }
      if (message.type === "failed") throw new Error(`${jobId}: ${message.message}`);
      if (message.type !== "completed" || message.jobId !== jobId) throw new Error(`${jobId}: réponse OCR inattendue ${JSON.stringify(message)}`);
      const payload = JSON.parse(await fs.readFile(output, "utf8"));
      if (payload?.schemaVersion !== 1 || payload.jobId !== jobId || typeof payload.text !== "string" ||
          payload.pages?.length !== 1 || !Array.isArray(payload.pages[0]?.blocks)) {
        throw new Error(`${jobId}: résultat OCR incomplet ou associé à une autre requête`);
      }
      return payload;
    },
    async close(force = false) {
      await network.stop();
      if (child.exitCode !== null || child.signalCode !== null) return;
      if (force) child.kill();
      child.stdin.end();
      const exited = once(child, "exit");
      const grace = setTimeout(() => child.kill(), 5_000);
      let code;
      try { [code] = await exited; } finally { clearTimeout(grace); }
      if (code !== 0 && !force) throw new Error(`Le runtime OCR s’est arrêté (${code}): ${stderr}`);
    },
  };
}

// Point-in-time observations of this PID only. A successful sample cannot
// establish that no short-lived connections occurred between probes.
export function monitorNetwork(pid, {
  platform = process.platform, enabled = platform === "win32" || process.env.MC_OCR_OBSERVE_NETWORK === "1",
  launch = spawn, timeoutMs = 4_000,
} = {}) {
  const windows = platform === "win32";
  const tool = windows ? "netstat" : "lsof";
  const args = windows ? ["-ano"] : ["-nP", "-a", "-p", String(pid), "-iTCP", "-iUDP"];
  const state = { samples: 0, connections: [] };
  let pending, timer, error = null;
  const sample = () => new Promise(resolve => {
    let probe, done = false, stdout = "", stderr = "";
    const finish = problem => {
      if (done) return;
      done = true;
      clearTimeout(deadline);
      if (problem) error = tool + ": " + problem;
      resolve();
    };
    const deadline = setTimeout(() => {
      finish("timeout");
      probe.kill("SIGKILL");
    }, timeoutMs);
    try { probe = launch(tool, args, { windowsHide: true }); }
    catch (e) { finish(e.message); return; }
    probe.on("error", e => finish(e.message));
    probe.stdout.on("data", chunk => { stdout += chunk; });
    probe.stderr.on("data", chunk => { stderr = (stderr + chunk).slice(-512); });
    probe.on("close", (code, signal) => {
      if (done) return;
      // lsof returns 1 without diagnostics when the PID has no matching sockets.
      const empty = !windows && code === 1 && !stdout.trim() && !stderr.trim();
      if (stderr.trim() || (!empty && code !== 0)) {
        finish("exit " + (signal ?? code) + " " + stderr.trim());
        return;
      }
      if (!empty && !stdout.trim()) { finish("empty output"); return; }
      state.samples++;
      for (const line of stdout.split(/\r?\n/).slice(windows ? 0 : 1).filter(s => s.trim())) {
        const fields = line.trim().split(/\s+/);
        if (windows && (fields[0] !== "TCP" || fields.at(-1) !== String(pid))) continue;
        const foreign = windows ? fields[2] : line.trim();
        if (windows && /^(?:127\.|\[::1\]:|0\.0\.0\.0:0$|\[::\]:0$)/.test(foreign)) continue;
        state.connections.push({ sample: state.samples, foreign });
      }
      finish();
    });
  });
  const tick = () => {
    if (!pending && !error) pending = sample().finally(() => { pending = null; });
  };
  if (enabled) {
    tick();
    timer = setInterval(tick, 1_000);
    timer.unref();
  }
  state.stop = async () => {
    clearInterval(timer);
    await pending;
    return {
      status: !enabled ? "disabled" : error ? "error" : "observed",
      tool, samples: state.samples, connectionCount: state.connections.length, error,
    };
  };
  return state;
}

async function nextMessage(lines, timeoutMs) {
  let timer;
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error(`Aucun message OCR reçu en ${timeoutMs} ms.`)), timeoutMs);
    timer.unref?.();
  });
  let result;
  try { result = await Promise.race([lines.next(), timeout]); }
  finally { clearTimeout(timer); }
  if (result.done) throw new Error("Le flux du runtime OCR s’est fermé prématurément.");
  return JSON.parse(result.value);
}

async function assertFile(filePath, label) {
  const stat = await fs.stat(filePath).catch(() => null);
  if (!stat?.isFile()) throw new Error(`${label} absent: ${filePath}`);
}

async function assertDirectory(filePath, label) {
  const stat = await fs.stat(filePath).catch(() => null);
  if (!stat?.isDirectory()) throw new Error(`${label} absent: ${filePath}`);
}
