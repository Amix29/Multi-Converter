// Offline contract tests by default. Pass --report RUN [CORPUS] to score actual receipts.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { lstatSync, readFileSync } from "node:fs";
import path from "node:path";
import { scoreBenchmark } from "./lib/ocr-pdf-performance.mjs";
import { inputDigest } from "./lib/ocr-pdf-inputs.mjs";

function localFiles(dir) {
  return name => {
    const file = path.join(dir, name);
    const stat = lstatSync(file);
    if (!stat.isFile() || stat.size > 128 * 1024 * 1024) throw new Error("Invalid benchmark file");
    return readFileSync(file);
  };
}

function report(args) {
  if (args[0] !== "--report" || ![2, 3].includes(args.length)) {
    throw new Error("Usage: node scripts/test-ocr-pdf-performance.mjs [--report RUN [CORPUS]]");
  }
  const run = path.resolve(args[1]);
  const corpus = path.resolve(args[2] ?? process.env.MC_PDF_CORPUS ?? path.dirname(run));
  const result = scoreBenchmark(localFiles(corpus), localFiles(run));
  console.log(JSON.stringify(result, null, 2));
  if (!result.ok) process.exitCode = 1;
}

// Construct a closed set of receipts in memory, then mutate one property at
// a time. No inference, third-party PDFs, downloaded assets or local paths.
const sha = bytes => createHash("sha256").update(bytes).digest("hex");
const encode = data => Buffer.from(JSON.stringify(data));
function fixture() {
  const recipe = readFileSync(new URL("../tests/fixtures/ocr/pdf-performance/sources.json", import.meta.url));
  const corpus = new Map(), outputs = new Map();
  const manifest = {
    ...JSON.parse(recipe), recipeSha256: sha(recipe), pdfiumSha256: sha("pdfium"), cases: [],
  };
  const meta = {
    platform: "linux", arch: "x64", host: sha("host"), pdfium: manifest.pdfiumSha256,
    readers: ["base", "ensemble"].map(name => ({ name, sha256: sha(name) })), runs: [],
  };
  for (const [sourceId, source] of Object.entries(manifest.sources)) {
    for (const length of ["short", "long"]) for (const selectable of [true, false]) {
      const illustrated = source.illustrated;
      const id = [length, illustrated ? "illustrated" : "plain", selectable ? "text" : "scan"].join("-");
      const pdf = Buffer.from(id);
      const file = id + ".pdf";
      corpus.set(file, pdf);
      const pages = source[length].map((sourcePage, i) => ({
        page: i + 1, sourcePage, alnum: selectable ? 2300 : 0, sourceAlnum: 2300,
        anchors: ["first phrase here", "middle phrase here", "last phrase here"],
        sourceImageObjects: illustrated ? 1 : 0, sourcePaths: 0,
        sourceImageAreaRatio: illustrated ? 0.1 : 0,
        renderSha256: sha(sourceId + sourcePage), renderSize: [1200, 1700],
      }));
      const c = { id, file, sourceId, illustrated, selectable, length,
        bytes: pdf.length, sha256: sha(pdf), pages, pageCount: pages.length };
      manifest.cases.push(c);
      const ocr = !selectable || illustrated;
      for (const { name: reader } of meta.readers) {
        const jobId = id + "-" + reader;
        const document = { jobId, schemaVersion: 1, warnings: [], pages: pages.map(p => {
          const text = p.anchors.join("\n") + " " + "secret".repeat(377);
          return { text, pageNumber: p.page, source: ocr ? "ocr" : "native", warnings: [], blocks: [{ text }] };
        }) };
        document.text = document.pages.map(p => p.text).join("\f");
        const timing = { startupMs: ocr ? 300 : null, elapsedMs: ocr ? 350 + pages.length * 1000 : 50,
          recognitionMs: ocr ? pages.map(() => 1000) : [] };
        const bytes = encode({ document, ...timing });
        outputs.set(jobId + ".json", bytes);
        meta.runs.push({ id, reader, file: jobId + ".json", sha256: c.sha256, ok: true,
          output: sha(bytes), ...timing });
      }
    }
  }
  const saveManifest = () => {
    const bytes = encode(manifest);
    meta.manifest = sha(bytes);
    corpus.set("manifest.json", bytes);
  };
  saveManifest();
  const score = () => {
    outputs.set("measurements.json", encode(meta));
    return scoreBenchmark(name => corpus.get(name), name => outputs.get(name));
  };
  const scan = meta.runs.find(r => r.id === "long-plain-scan" && r.reader === "ensemble");
  // Recompute digests to ensure semantic checks catch consistent corruptions too.
  function mutate(change, run = scan) {
    const result = JSON.parse(outputs.get(run.file));
    change(result, result.document.pages[0]);
    const bytes = encode(result);
    outputs.set(run.file, bytes);
    const { document, ...timing } = result;
    Object.assign(run, timing, { output: sha(bytes) });
  }
  return { meta, manifest, saveManifest, corpus, outputs, score, scan, mutate };
}

function addInventory({ meta }) {
  const files = [];
  const versions = { node: "v24.0.0", osRelease: "test", sourceCrates: {} };
  for (const [name, digest] of [["host", meta.host], ["pdfium", meta.pdfium],
    ...meta.readers.map(r => [r.name, r.sha256])]) {
    versions.sourceCrates[name] = "0.1.0";
    files.push({ name: name + "/exe", bytes: 42, sha256: digest });
    files.push({ name: name + "/source/Cargo.lock", bytes: 42, sha256: sha(name + "lock") });
  }
  for (const name of ["base/models/input.onnx", "ensemble/models/input.onnx",
    "base/lib/libonnxruntime.so", "ensemble/lib/libonnxruntime.so",
    "ensemble/tess/libtesseract.so", "pdfium/lib/libpdfium.so"]) {
    files.push({ name, bytes: 12, sha256: sha(name) });
  }
  meta.schemaVersion = 2;
  meta.inputs = { versions, files };
  meta.inputDigest = inputDigest(meta.inputs);
  for (const run of meta.runs) run.before = run.after = meta.inputDigest;
}

function test() {
  const valid = fixture().score();
  assert.ok(valid.ok);
  assert.equal(valid.integrity.verified, false);
  const current = fixture();
  addInventory(current);
  assert.ok(current.score().integrity.verified);
  assert.equal(valid.experiments.length, 16);
  assert.equal(valid.comparisons.length, 8);
  assert.ok(valid.readers.every(r => r.pages === 44 && r.requests === 33 && r.matched === 132));
  assert.doesNotMatch(JSON.stringify(valid), /phrase|secret|jobId/);
  const invalid = [
    x => { x.scan.before = sha("partial migration"); },
    x => { addInventory(x); delete x.meta.inputs; },
    x => { addInventory(x); delete x.meta.schemaVersion; },
    x => { addInventory(x); delete x.scan.before; },
    x => { addInventory(x); x.scan.after = sha("mutated"); },
    x => { addInventory(x); x.meta.inputs.versions.node = "v25.0.0"; },
    x => { addInventory(x); x.meta.inputs.files.find(f => f.name.endsWith(".onnx")).sha256 = sha("other"); },
    x => { addInventory(x); x.meta.inputs.files.find(f => f.name.endsWith(".so")).bytes++; },
    x => { addInventory(x); x.meta.readers[0].sha256 = sha("different worker"); },
    x => x.meta.runs.pop(),
    x => { x.meta.runs[1] = x.meta.runs[0]; },
    x => { x.scan.ok = false; },
    x => { x.scan.file = "../other.json"; },
    x => { x.meta.readers[0].sha256 = x.meta.readers[1].sha256; },
    x => { x.meta.manifest = sha("stale"); },
    x => { x.meta.pdfium = sha("other"); },
    x => { x.scan.sha256 = sha("other"); },
    x => x.corpus.set("short-plain-text.pdf", Buffer.from("stale")),
    x => x.outputs.set(x.scan.file, encode({})),
    x => { x.manifest.cases[0].pages[0].sourcePage++; x.saveManifest(); },
    x => { x.manifest.cases[0].pages[0].anchors.pop(); x.saveManifest(); },
    x => { x.manifest.cases[0].pages[0].sourceImageObjects = 1; x.saveManifest(); },
    x => { x.manifest.cases[0].pages[0].renderSha256 = sha("other"); x.saveManifest(); },
    x => { x.manifest.cases[0].pages[0].renderSize = [0, 1]; x.saveManifest(); },
    x => { x.manifest.cases[0].selectable = false; x.saveManifest(); },
    x => { x.scan.elapsedMs++; },
    x => x.mutate(r => { r.elapsedMs = 1; }),
    x => x.mutate(r => { r.recognitionMs[0] = 0; }),
    x => x.mutate(r => { r.startupMs = null; }),
    x => x.mutate(r => r.recognitionMs.pop()),
    x => x.mutate(r => r.recognitionMs.pop(), x.meta.runs.find(a => a.id === "long-illustrated-text")),
    x => x.mutate(r => { r.recognitionMs = [1]; r.startupMs = 1; }, x.meta.runs[0]),
    x => x.mutate(r => r.document.pages.pop()),
    x => x.mutate(r => { r.document.text = ""; }),
    x => x.mutate((r, p) => { p.pageNumber++; }),
    x => x.mutate((r, p) => { p.source = "native"; }),
    x => x.mutate((r, p) => { p.blocks = []; }),
    x => x.mutate((r, p) => { p.warnings = [{}]; }),
  ];
  for (const change of invalid) {
    const data = fixture();
    change(data);
    assert.throws(data.score, /Invalid PDF benchmark/);
  }
  const replace = value => (r, p) => {
    p.text = p.blocks[0].text = value(p.text);
    r.document.text = r.document.pages.map(page => page.text).join("\f");
  };
  const failures = [
    ["duration", r => { r.elapsedMs = 2_000_000; }],
    ["slower", r => { r.elapsedMs *= 2; }],
    ["lost-anchor", replace(text => text.replace("first", "wrong"))],
    ["missing-anchors", replace(text => text.replaceAll("phrase", "wrong"))],
    ["truncated", replace(text => text.slice(0, 100))],
  ];
  for (const [code, change] of failures) {
    const data = fixture();
    data.mutate(change);
    const result = data.score();
    assert.ok(!result.ok && result.issues.some(issue => issue.code === code));
  }
  console.log("PDF performance contract passed for 16 receipts and " +
    (invalid.length + failures.length) + " negative controls");
}

const args = process.argv.slice(2);
if (args.length === 0) test();
else {
  try {
    report(args);
  } catch (error) {
    // A JSON parser may include a snippet of the source document in its error.
    console.error(/^(Invalid PDF benchmark|Usage:)/.test(error.message) ?
      error.message : "Missing or malformed PDF benchmark evidence");
    process.exitCode = 1;
  }
}
