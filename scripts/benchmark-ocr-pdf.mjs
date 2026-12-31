// Benchmark identical, checksum-pinned PDF inputs on both local readers.
// Full text and timing evidence stay in the local benchmark directory.
import { spawnSync } from "node:child_process";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { createHash } from "node:crypto";
import os from "node:os";
import { fileURLToPath } from "node:url";
import { inputDigest, snapshotInputs, verifyInputs } from "./lib/ocr-pdf-inputs.mjs";

const read = file => JSON.parse(fs.readFileSync(file, "utf8"));
const hash = file => createHash("sha256").update(fs.readFileSync(file)).digest("hex");
const root = path.resolve(process.env.MC_PDF_CORPUS ?? ".local-only/ocr-pdf-performance");
const manifest = path.join(root, "manifest.json");
const data = read(manifest);
const out = path.resolve(process.env.MC_PDF_RESULTS ?? path.join(root, "run-" + Date.now()));
const required = name => {
  const file = process.env[name];
  assert.ok(file && path.isAbsolute(file) && fs.existsSync(file), "Missing absolute path in " + name);
  return file;
};
const host = required("MC_BENCH_HOST");
const pdfium = required("PDFIUM_EXE");
const readers = ["base", "ensemble"].map(name => {
  const exe = required("MC_" + name.toUpperCase() + "_EXE");
  const models = required("MC_" + name.toUpperCase() + "_MODELS");
  return { name, exe, models, sha256: hash(exe) };
});
assert.notEqual(readers[0].sha256, readers[1].sha256, "The baseline must be a different worker");
assert.equal(data.schemaVersion, 1);
assert.equal(data.cases.length, 8);
assert.equal(new Set(data.cases.map(c => c.sha256)).size, 8);
const cases = [];
for (const length of ["short", "long"]) for (const illustrated of [false, true]) {
  for (const selectable of [true, false]) {
    const id = [length, illustrated ? "illustrated" : "plain", selectable ? "text" : "scan"].join("-");
    const c = data.cases.find(item => item.id === id);
    assert.ok(c && c.file === id + ".pdf" && c.selectable === selectable && c.illustrated === illustrated);
    assert.equal(c.pageCount, length === "short" ? 1 : 10);
    assert.equal(c.pages.length,c.pageCount);
    assert.equal(hash(path.join(root,c.file)), c.sha256);
    cases.push(c);
  }
}
const capture = () => snapshotInputs({ host, pdfium, readers });
const inputs = capture();
const meta = {
  schemaVersion: 2, inputs, inputDigest: inputDigest(inputs),
  manifest: hash(manifest), host: hash(host), pdfium: hash(pdfium),
  cpu: os.cpus()[0].model, platform: process.platform, arch: process.arch,
  readers: readers.map(({ name, sha256 }) => ({ name, sha256 })), runs: [],
};
verifyInputs(meta);
assert.equal(meta.pdfium, data.pdfiumSha256, "PDFium differs from the verified corpus");
fs.mkdirSync(out,{recursive:false});
const persist = () => fs.writeFileSync(path.join(out,"measurements.json"), JSON.stringify(meta,null,2)+"\n");
persist();
const failures=[];
for(const [i,c] of cases.entries()){
  // Alternate which reader incurs the first filesystem read for each pair.
  const order = (i%2===0) !== (i>=4) ? readers : readers.slice().reverse();
  for (const reader of order) {
    const env = {...process.env,MC_WORKER:reader.exe,MC_WEIGHTS:reader.models};
    delete env.MC_NATIVE_ORT_DLL;
    delete env.MC_NATIVE_TRACE;
    delete env.MC_ENSEMBLE_THREADS;
    if(reader.name==="ensemble") env.MC_ENSEMBLE_THREADS="4";
    const file = c.id+"-"+reader.name+".json";
    const dest = path.join(out,file);
    assert.equal(hash(path.join(root,c.file)),c.sha256);
    const before = inputDigest(capture());
    assert.equal(before, meta.inputDigest, "Benchmark inputs changed before execution");
    console.log("Starting",c.id,reader.name);
    const r=spawnSync(host,[path.join(root,c.file),dest],{env,windowsHide:true,stdio:"inherit",timeout: (c.pageCount*410+180)*1000});
    const after = inputDigest(capture());
    assert.equal(hash(path.join(root, c.file)), c.sha256, "PDF changed during execution");
    const item = { id: c.id, reader: reader.name, file, sha256: c.sha256, before, after,
      ok: r.status === 0 && after === before };
    if(item.ok){
      const {document,elapsedMs,startupMs,recognitionMs} = read(dest);
      assert.equal(document.pages.length,c.pageCount);
      Object.assign(item,{elapsedMs,startupMs,recognitionMs,output:hash(dest)});
      console.log(c.id,reader.name,Math.round(elapsedMs),"ms",recognitionMs.length,"OCR requests");
    }else{
      failures.push([c.id,reader.name,r.status]);
    }
    meta.runs.push(item);
    persist();
    assert.equal(after, before, "Benchmark inputs changed during execution");
  }
}
assert.deepEqual(failures,[]);
const report = spawnSync(process.execPath, [
  fileURLToPath(new URL("./test-ocr-pdf-performance.mjs",import.meta.url)), "--report", out, root,
],{encoding:"utf8", windowsHide:true, maxBuffer:4*1024*1024});
if (report.stderr) process.stderr.write(report.stderr);
if (report.stdout) {
  const result = JSON.parse(report.stdout);
  fs.writeFileSync(path.join(out,"summary.json"), report.stdout,{flag:"wx"});
  console.table(result.comparisons);
  if (!result.ok) console.error(result.issues);
}
console.log("Results",out);
if (report.status !== 0 || !report.stdout) process.exitCode = 1;
