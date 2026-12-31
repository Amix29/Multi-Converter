import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { pathToFileURL } from "node:url";
import { readQualityCases } from "./lib/ocr-quality.mjs";
import { comparePage, readDesignCases, readTypographyCases } from "./lib/ocr-typography.mjs";
import { readWorldCases } from "./lib/ocr-world.mjs";

const platforms = ["windows-x64", "macos-aarch64", "linux-x64"];

export async function readCorpus() {
  const cases = [...await readTypographyCases(), ...await readDesignCases(), ...await readQualityCases(), ...await readWorldCases()];
  assert.equal(cases.length, 718);
  assert.equal(new Set(cases.map(item => item.sha256)).size, cases.length);
  assert.equal(new Set(cases.map(item => item.id)).size, cases.length);
  return cases;
}

// Recompute from the original fixtures. A reported total can conceal a loss
// compensated by a gain on a different page, or a broken block selection.
function exactPages(cases, report) {
  assert.ok(platforms.includes(report.platform), "Unknown OCR platform");
  assert.equal(report.required, cases.length, "Incomplete OCR corpus");
  assert.ok(Array.isArray(report.results) && report.results.length === cases.length, "Incomplete OCR results");
  const rows = new Map(report.results.map(row => [row.id, row]));
  assert.equal(rows.size, cases.length, "Duplicate OCR page");
  const exact = new Set();
  for (const item of cases) {
    const row = rows.get(item.id);
    assert.ok(row && row.sha256 === item.sha256, "Wrong image for " + item.id);
    assert.equal(row.expected, item.lines.join("\n").normalize("NFC"), "Changed reference for " + item.id);
    assert.ok(typeof row.actual === "string" && Array.isArray(row.blocks) &&
      row.blocks.every(text => typeof text === "string"), "Invalid OCR output for " + item.id);
    const result = comparePage(item, {
      text: row.actual,
      pages: [{ blocks: row.blocks.map(text => ({ text })) }],
    });
    if (result.exact) exact.add(item.id);
  }
  return exact;
}

export function compareReports(cases, reference, candidate) {
  assert.equal(candidate.platform, reference.platform, "Different OCR platforms");
  const before = exactPages(cases, reference);
  const after = exactPages(cases, candidate);
  const lost = [...before].filter(id => !after.has(id));
  const gained = [...after].filter(id => !before.has(id));
  return {
    platform: candidate.platform, required: cases.length, reference: before.size, candidate: after.size,
    lost, gained, retained: before.size - lost.length,
    passed: after.size === cases.length && candidate.passed !== false && !lost.length,
  };
}

export function compareMatrix(cases, pairs) {
  const comparisons = pairs.map(([reference, candidate]) => compareReports(cases, reference, candidate));
  assert.deepEqual(comparisons.map(item => item.platform).sort(), [...platforms].sort(),
    "Expected one reference and one candidate per desktop platform");
  return { passed: comparisons.every(item => item.passed), comparisons };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const files = process.argv.slice(2);
  assert.equal(files.length, 6, "Provide one pair of reference and candidate JSON files per desktop platform");
  const reports = await Promise.all(files.map(async file => JSON.parse(await readFile(file, "utf8"))));
  const matrix = compareMatrix(await readCorpus(), [reports.slice(0, 2), reports.slice(2, 4), reports.slice(4)]);
  console.log(JSON.stringify(matrix, null, 2));
  if (!matrix.passed) process.exitCode = 1;
}
