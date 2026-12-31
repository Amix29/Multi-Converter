// Compare paired, single-run measurements. Never include OCR text in a report
// or diagnostic. Files are read only after deriving their names from the axes.
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { isDeepStrictEqual as equal } from "node:util";
import { verifyInputs } from "./ocr-pdf-inputs.mjs";

const recipeFile = new URL("../../tests/fixtures/ocr/pdf-performance/sources.json", import.meta.url);
const sha = bytes => createHash("sha256").update(bytes).digest("hex");
const hash = value => typeof value === "string" && /^[a-f0-9]{64}$/.test(value);
const positive = value => Number.isFinite(value) && value > 0;
const sum = nums => nums.reduce((a, b) => a + b, 0);
const names = ["base", "ensemble"];
const limits = Object.freeze({
  // The host waits up to 180 seconds for each ready/completed message.
  messageMs: 180_000,
  nativeMs: 5_000,
  startupMs: 30_000,
  pageMs: 120_000,
  relative: 1.5,
  nativeSlackMs: 300,
  ocrSlackMs: 1_000,
});

function check(condition, reason) {
  if (!condition) throw new Error("Invalid PDF benchmark: " + reason);
}

function decode(bytes) {
  try {
    return JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
  } catch {
    throw new Error("Invalid PDF benchmark JSON");
  }
}

function validateCorpus(manifest, readCorpus, recipeBytes) {
  const recipe = decode(recipeBytes);
  check(manifest.schemaVersion === 1 && recipe.schemaVersion === 1 &&
    manifest.dpi === 144 && manifest.dpi === recipe.dpi &&
    manifest.recipeSha256 === sha(recipeBytes) && equal(manifest.sources, recipe.sources), "recipe");
  const cases = manifest.cases;
  check(Array.isArray(cases) && cases.length === 8 && new Set(cases.map(c => c.sha256)).size === 8,
    "missing or repeated input");
  for (const [sourceId, source] of Object.entries(recipe.sources)) {
    for (const length of ["short", "long"]) {
      const stem = length + (source.illustrated ? "-illustrated" : "-plain");
      const count = length === "short" ? 1 : 10;
      let reference;
      for (const selectable of [true, false]) {
        const id = stem + (selectable ? "-text" : "-scan");
        const c = cases.find(item => item.id === id);
        check(c && c.file === id + ".pdf" && c.sourceId === sourceId &&
          c.illustrated === source.illustrated && c.selectable === selectable && c.length === length &&
          c.pageCount === count && Array.isArray(c.pages) && c.pages.length === count, id + " axes");
        const pdf = readCorpus(c.file);
        check(pdf.length === c.bytes && sha(pdf) === c.sha256, id + " input digest");
        const evidence = c.pages.map(({ alnum, ...page }, i) => {
          const anchors = page.anchors;
          const layout = c.illustrated
            ? Number.isInteger(page.sourceImageObjects) && page.sourceImageObjects > 0 &&
              Number.isFinite(page.sourceImageAreaRatio) && page.sourceImageAreaRatio >= 0.02
            : page.sourceImageObjects === 0 && page.sourceImageAreaRatio === 0 && page.sourcePaths === 0;
          check(layout && page.page === i + 1 && page.sourcePage === source[length][i] &&
            Array.isArray(page.renderSize) && page.renderSize.length === 2 &&
            page.renderSize.every(v => Number.isInteger(v) && positive(v)) &&
            alnum === (selectable ? page.sourceAlnum : 0) && Number.isInteger(page.sourceAlnum) &&
            page.sourceAlnum >= (c.illustrated ? 300 : 2200) && hash(page.renderSha256) &&
            Array.isArray(anchors) && anchors.length === 3 && new Set(anchors).size === 3 &&
            anchors.every(a => typeof a === "string" && a.length >= 13 && /^[a-z]{2,}( [a-z]{2,}){2}$/.test(a)),
          id + " page evidence");
          return page;
        });
        if (reference) check(equal(evidence, reference), id + " unpaired pages");
        reference = evidence;
      }
    }
  }
  return cases;
}

function timing(c, run, output) {
  const { elapsedMs, startupMs, recognitionMs } = output;
  // Illustrated selections are mixed PDFs. Each page contains a painted
  // image, so the reader must inspect image regions even with native text.
  const calls = c.selectable && !c.illustrated ? 0 : c.pageCount;
  check(positive(elapsedMs) && elapsedMs === run.elapsedMs && startupMs === run.startupMs &&
    equal(recognitionMs, run.recognitionMs), c.id + " timing receipt");
  check(Array.isArray(recognitionMs) && recognitionMs.length === calls &&
    recognitionMs.every(t => positive(t) && t <= limits.messageMs) &&
    (calls ? positive(startupMs) && startupMs <= limits.messageMs : startupMs === null),
  c.id + " OCR requests");
  const overheadMs = elapsedMs - (startupMs ?? 0) - sum(recognitionMs);
  check(overheadMs >= 0, c.id + " overlapping worker times");
  return { elapsedMs, startupMs, recognitionMs, overheadMs, requests: calls };
}

function scorePage(page, ref, c, recognitionMs) {
  const allowed = c.selectable ? (c.illustrated ? ["native", "ocr"] : ["native"]) : ["ocr"];
  check(page.pageNumber === ref.page && allowed.includes(page.source) && equal(page.warnings, []) &&
    Array.isArray(page.blocks) && page.blocks.every(b => typeof b.text === "string") &&
    page.text === page.blocks.map(b => b.text).filter(Boolean).join("\n") && page.text.trim(),
  c.id + " incomplete or misrouted page " + ref.page);
  // Fold Unicode compatibility forms and compare case-insensitive word sequences.
  // OCR spelling errors and missing word separators remain visible.
  const normalized = " " + page.text.normalize("NFKC").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ") + " ";
  const hits = ref.anchors.map(a => normalized.includes(" " + a + " "));
  return {
    page: ref.page, sourcePage: ref.sourcePage, source: page.source,
    recognitionMs: recognitionMs ?? null,
    alnum: page.text.match(/[\p{L}\p{N}]/gu)?.length ?? 0,
    sourceAlnum: ref.sourceAlnum, hits, matched: hits.filter(Boolean).length,
  };
}

function scoreRun(c, run, readResult, jobs) {
  const file = c.id + "-" + run.reader + ".json";
  check(run.ok === true && run.file === file && run.sha256 === c.sha256, c.id + " run receipt");
  const bytes = readResult(file);
  check(sha(bytes) === run.output, c.id + " result digest");
  const output = decode(bytes);
  const doc = output.document;
  check(doc.schemaVersion === 1 && typeof doc.jobId === "string" && doc.jobId && !jobs.has(doc.jobId) &&
    equal(doc.warnings, []) && Array.isArray(doc.pages) && doc.pages.length === c.pageCount &&
    doc.text === doc.pages.map(p => p.text).join("\f"), c.id + " document");
  jobs.add(doc.jobId);
  const times = timing(c, run, output);
  const pages = doc.pages.map((p, i) => scorePage(p, c.pages[i], c, times.recognitionMs[i]));
  return {
    id: c.id, reader: run.reader, output: run.output, sha256: c.sha256,
    ...times, pages,
    matched: sum(pages.map(page => page.matched)), anchors: pages.length * 3,
  };
}

function assess(c, base, candidate, issues) {
  const fail = (code, run, page) => issues.push({ code, id: c.id, reader: run.reader, page });
  for (const run of [base, candidate]) {
    const ceiling = run.requests ? limits.startupMs + run.requests * limits.pageMs : limits.nativeMs;
    if (run.elapsedMs > ceiling || run.startupMs > limits.startupMs ||
      run.recognitionMs.some(t => t > limits.pageMs)) fail("duration", run);
    for (const page of run.pages) {
      if (page.matched < (c.selectable ? 3 : 2)) fail("missing-anchors", run, page.page);
      if (page.alnum < page.sourceAlnum * (c.selectable ? 0.95 : 0.7)) fail("truncated", run, page.page);
    }
  }
  for (const page of candidate.pages) {
    const prior = base.pages[page.page - 1];
    if (prior.hits.some((hit, i) => hit && !page.hits[i])) fail("lost-anchor", candidate, page.page);
  }
  const ceilingMs = limits.relative * base.elapsedMs +
    (base.requests ? limits.ocrSlackMs : limits.nativeSlackMs);
  if (candidate.elapsedMs > ceilingMs) fail("slower", candidate);
  return { id: c.id, ceilingMs, speedup: base.elapsedMs / candidate.elapsedMs };
}

// Inject file readers so the offline contract suite can exercise digest
// verification and malformed results without creating or shipping any PDFs.
export function scoreBenchmark(readCorpus, readResult, recipeBytes = readFileSync(recipeFile)) {
  const bytes = readCorpus("manifest.json");
  const manifest = decode(bytes);
  const measurements = readResult("measurements.json");
  const meta = decode(measurements);
  check(meta.manifest === sha(bytes) && meta.pdfium === manifest.pdfiumSha256 &&
    hash(meta.pdfium) && hash(meta.host), "host or manifest digest");
  check(["win32", "darwin", "linux"].includes(meta.platform) && ["x64", "arm64"].includes(meta.arch),
    "platform");
  check(Array.isArray(meta.readers) && meta.readers.length === 2 &&
    names.every(name => meta.readers.some(r => r.name === name && hash(r.sha256))) &&
    meta.readers[0].sha256 !== meta.readers[1].sha256, "reader identities");
  check(Array.isArray(meta.runs) && meta.runs.length === 16, "expected 16 successful runs");
  const integrity = verifyInputs(meta);
  const cases = validateCorpus(manifest, readCorpus, recipeBytes);
  const issues = [], experiments = [], jobs = new Set();
  const comparisons = cases.map(c => {
    const pair = names.map(name => {
      const run = meta.runs.find(r => r.id === c.id && r.reader === name);
      check(run, c.id + " missing " + name);
      return scoreRun(c, run, readResult, jobs);
    });
    experiments.push(...pair);
    return assess(c, pair[0], pair[1], issues);
  });
  const readers = names.map(name => {
    const selected = experiments.filter(x => x.reader === name);
    return {
      name, sha256: meta.readers.find(r => r.name === name).sha256,
      pages: sum(selected.map(x => x.pages.length)), requests: sum(selected.map(x => x.requests)),
      elapsedMs: sum(selected.map(x => x.elapsedMs)),
      startupMs: sum(selected.map(x => x.startupMs ?? 0)),
      recognitionMs: sum(selected.map(x => sum(x.recognitionMs))),
      overheadMs: sum(selected.map(x => x.overheadMs)),
      matched: sum(selected.map(x => x.matched)), anchors: sum(selected.map(x => x.anchors)),
    };
  });
  return {
    schemaVersion: 1, ok: !issues.length, integrity, limits, issues, platform: meta.platform, arch: meta.arch,
    host: meta.host, pdfium: meta.pdfium, manifest: meta.manifest, measurements: sha(measurements),
    readers, experiments, comparisons,
  };
}
