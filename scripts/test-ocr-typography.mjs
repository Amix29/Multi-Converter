import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { ocrLatency } from "./lib/ocr-latency.mjs";
import { openOcrTestWorker } from "./lib/ocr-test-worker.mjs";
import { comparePage, readDesignCases, readTypographyCases } from "./lib/ocr-typography.mjs";
import { readQualityCases, summarizeQuality, summarizePrimaryLanguages } from "./lib/ocr-quality.mjs";
import { readWorldCases } from "./lib/ocr-world.mjs";
import { summarizeWorld } from "./lib/ocr-world-metrics.mjs";

const worldOnly = process.argv.includes("--world-only");
const previous = worldOnly ? [] : [...await readTypographyCases(), ...await readDesignCases(), ...await readQualityCases()];
const cases = [...previous, ...await readWorldCases()];
assert.equal(new Set(cases.map(item => item.id)).size, cases.length, "Duplicate case across OCR suites");
assert.equal(new Set(cases.map(item => item.sha256)).size, cases.length, "Duplicate image across OCR suites");
const temporary = await fs.mkdtemp(path.join(os.tmpdir(), "mc-ocr-typography-"));
let worker;
let complete = false;
try {
  const session = await openOcrTestWorker(temporary);
  worker = session.worker;
  const { platform } = session;
  const results = [];
  for (const item of cases) {
    // Hide the language and layout from the reader. Only pixels go in.
    const job = randomUUID();
    const input = path.join(temporary, job + ".png");
    await fs.copyFile(item.input, input);
    const output = path.join(temporary, job + ".json");
    const started = performance.now();
    const payload = await worker.recognize(job, input, output);
    const elapsedMs = Math.round(performance.now() - started);
    const result = comparePage(item, payload);
    const { suite, language, category, layout, sha256 } = item;
    const { direction, script, source } = item;
    results.push({ ...result, suite, language, category, layout, sha256, elapsedMs, direction, script, source });
    console.log(item.id, result.exact ? "exact" : "mismatch", elapsedMs + " ms");
  }

  const failures = results.filter(result => !result.exact);
  const suites = {};
  for (const { suite, exact } of results) {
    suites[suite] ??= { required: 0, exact: 0 };
    suites[suite].required++;
    if (exact) suites[suite].exact++;
  }
  const network = await worker.network.stop();
  const report = {
    network,
    platform,
    passed: failures.length === 0 && network.status !== "error" && !network.connectionCount && worker.recognitionRequests === cases.length,
    required: cases.length,
    exact: results.length - failures.length,
    suites,
    latency: ocrLatency(worker.initializationMs, results),
    primaryLanguages: worldOnly ? undefined : summarizePrimaryLanguages(results),
    quality: worldOnly ? undefined : summarizeQuality(results),
    world: summarizeWorld(results),
    networkSamples: worker.network.samples,
    results,
  };
  const dir = worldOnly ? "test-results/ocr-world" : "test-results/ocr-typography";
  await fs.mkdir(dir, { recursive: true });
  await fs.writeFile(path.join(dir, platform + ".json"), JSON.stringify(report, null, 2) + "\n");
  console.log(platform, "OCR typography:", report.exact + "/" + report.required, "required pages exact");
  console.log("OCR initialization (ms)", report.latency.initializationMs, "first page (ms)", report.latency.firstPageMs);
  console.table(report.latency.bySuiteMs);
  if (report.quality) {
    console.table(report.primaryLanguages);
    console.table(report.quality.byLanguage);
    console.table(report.quality.byCategory);
  }
  console.table(report.world.byLanguage);
  console.table(report.world.byLayout);
  for (const { id, difference, spacing, blockSpacing } of failures.slice(0, 10)) {
    const stats = difference.source === "blocks" ? blockSpacing : spacing;
    const { missing, extra, substituted, breaksAdded, breaksLost, skippedLines } = stats;
    console.error(`::error::${id} ${difference.source} at ${difference.position} expected ${difference.expected}, got ${difference.actual}. ` +
      `Spaces: ${missing} missing, ${extra} extra, ${substituted} substituted. Breaks: +${breaksAdded}/-${breaksLost}. ` +
      `Unaligned lines excluded from spacing counts: ${skippedLines}.`);
  }
  assert.equal(worker.recognitionRequests, cases.length);
  console.log("OCR network observation", network);
  assert.equal(network.error, null, network.error ?? "OCR network observation failed");
  assert.equal(network.connectionCount, 0, "OCR worker sockets observed");
  assert.equal(failures.length, 0, "OCR typography mismatch — see " + dir + "/" + platform + ".json");
  complete = true;
} finally {
  try { await worker?.close(!complete); }
  finally { await fs.rm(temporary, { recursive: true, force: true }); }
}
