// A short, repeatable worker benchmark. The full qualification suites stay mandatory.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { copyFile, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { latencyCeilings, latencySample, ocrLatency, overBudget } from "./lib/ocr-latency.mjs";
import { languages, readQualityCases, sha256 } from "./lib/ocr-quality.mjs";
import { openOcrTestWorker } from "./lib/ocr-test-worker.mjs";
import { comparePage } from "./lib/ocr-typography.mjs";

const limits = latencyCeilings(process.argv.slice(2));
const sample = latencySample(await readQualityCases(), languages);
const temporary = await mkdtemp(path.join(os.tmpdir(), "mc-ocr-latency-"));
let worker;
let complete = false;
try {
  const session = await openOcrTestWorker(temporary);
  worker = session.worker;
  const results = [];
  for (const pass of ["first", "repeat"]) {
    for (const item of sample) {
      const job = randomUUID();
      const input = path.join(temporary, job + ".png");
      const output = path.join(temporary, job + ".json");
      await copyFile(item.input, input);
      const start = performance.now();
      const payload = await worker.recognize(job, input, output);
      const elapsedMs = performance.now() - start;
      const { exact } = comparePage(item, payload);
      results.push({ suite: pass, id: item.id, sha256: item.sha256, exact, elapsedMs });
    }
  }
  const latency = ocrLatency(worker.initializationMs, results);
  const exceeded = overBudget(latency, limits);
  const exact = results.filter(r => r.exact).length;
  const network = await worker.network.stop();
  const report = {
    network,
    platform: session.platform, cpu: os.cpus()[0]?.model, prefix: session.workerPrefix,
    executableSha256: session.directExecutable ? sha256(await readFile(session.directExecutable)) : undefined,
    exact, requested: worker.recognitionRequests, latency, limits, exceeded, results,
    passed: exact === sample.length * 2 && !exceeded.length && network.status !== "error" && !network.connectionCount &&
      worker.recognitionRequests === sample.length * 2,
  };
  const dir = "test-results/ocr-latency";
  await mkdir(dir, { recursive: true });
  const file = path.join(dir, session.platform + "-" + randomUUID() + ".json");
  await writeFile(file, JSON.stringify(report, null, 2) + "\n", { flag: "wx" });
  console.log(file, exact + "/" + results.length, "startup (ms)", latency.initializationMs);
  console.table(latency.bySuiteMs);
  console.log("Both passes (ms)", latency.allMs);
  if (exceeded.length) console.table(exceeded);
  console.log("OCR network observation", network);
  assert.equal(report.passed, true, network.error ?? "OCR accuracy, network, request count or timing gate failed");
  complete = true;
} finally {
  try { await worker?.close(!complete); }
  finally { await rm(temporary, { recursive: true, force: true }); }
}
