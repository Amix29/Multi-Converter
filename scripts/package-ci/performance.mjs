import { readFileSync } from "node:fs";
import path from "node:path";
import assert from "node:assert/strict";

// Healthy verification includes all three integrity scopes plus native diagnostics.
// Windows reads the entire installed inventory. Unix verifies portable resources.
export function checkHealthBudget(samples, platform) {
  assert.equal(samples?.length, 3, "Expected three independent checks");
  const totals = samples.map(sample => {
    for (const field of ["reader", "media", "documents", "diagnostics", "total"]) {
      assert(Number.isFinite(sample[field]) && sample[field] >= 0, "Invalid " + field);
    }
    assert(sample.total > 0);
    return sample.total;
  }).sort((a, b) => a - b);
  const limit = 5000;
  if (platform === "win32") {
    assert(totals[2] <= limit, "Engine check " + totals[2] + " ms exceeds " + limit + " ms");
    return;
  }
  assert(totals[1] <= limit, "Engine check median " + totals[1] + " ms exceeds " + limit + " ms");
  assert(totals[2] <= limit * 3, "Engine verification stalled for " + totals[2] + " ms");
}

export function checkRecoveryBudget(phase, elapsed) {
  // Remote Windows recovery includes GitHub latency. Local OCR uses the packaged archive.
  const limit = new Map([
    ["engines", 90000], ["damaged", 60000], ["retry", 30000],
    ["permission", 15000], ["missing", 15000], ["corrupt", 15000],
  ]).get(phase);
  assert(limit && Number.isFinite(elapsed) && elapsed > 0 && elapsed <= limit,
    "Invalid or slow recovery " + phase + " (" + elapsed + " ms)");
}

// Evaluate after the entire lifecycle so a latency regression does not hide other defects.
export function checkPerformance(folder, platform) {
  const windows = platform === "win32";
  const report = phase => {
    const data = JSON.parse(readFileSync(path.join(folder, phase + ".json"), "utf8"));
    assert(data.phase === phase && data.passed === true, "Incomplete evidence for " + phase);
    return data;
  };
  const phases = windows ? ["retry", "engines", "damaged"] : ["missing", "corrupt", "permission"];
  const failures = [];
  for (const phase of [windows ? "offline" : "clean", ...phases]) {
    try {
      const data = report(phase);
      console.log(platform, phase, "milliseconds", data.engineChecks ?? data.recoveryMs);
      if (phases.includes(phase)) checkRecoveryBudget(phase, data.recoveryMs);
      else checkHealthBudget(data.engineChecks, platform);
    } catch (error) {
      failures.push(phase + ": " + error.message);
    }
  }
  assert.equal(failures.length, 0, failures.join("\n"));
}

if (import.meta.main) checkPerformance(process.argv[2], process.platform);
