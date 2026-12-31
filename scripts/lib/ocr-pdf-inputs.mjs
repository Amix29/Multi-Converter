// Hash staged inputs outside the measured process. Relative keys keep the
// local installation path out of the evidence. System libraries are excluded.
import { createHash } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const library = /\.(?:dll|dylib|so(?:\.\d+)*)$/i;
const crates = {
  host: "ocr-runtime/pdf-bench",
  pdfium: "pdfium-render-wrapper",
  base: "ocr-runtime/native-worker",
  ensemble: "ocr-runtime/native-ensemble",
};

export function inputDigest(inputs) {
  return createHash("sha256").update(JSON.stringify(inputs)).digest("hex");
}

export function snapshotInputs({ host, pdfium, readers }) {
  const files = [];
  const buffer = Buffer.allocUnsafe(1024 * 1024);
  const versions = { node: process.version, osRelease: os.release(), sourceCrates: {} };
  function add(name, file) {
    const stat = fs.lstatSync(file);
    if (!stat.isFile()) throw new Error("Expected a regular benchmark file");
    const sha = createHash("sha256");
    const fd = fs.openSync(file, "r");
    let bytes = 0;
    try {
      for (let n; (n = fs.readSync(fd, buffer)) > 0;) {
        sha.update(buffer.subarray(0, n));
        bytes += n;
      }
    } finally {
      fs.closeSync(fd);
    }
    if (stat.size !== bytes) throw new Error("Input changed during hashing");
    files.push({ name, bytes, sha256: sha.digest("hex") });
  }
  function collect(name, dir, depth = 0) {
    if (depth > 8 || !fs.lstatSync(dir).isDirectory()) throw new Error("Invalid benchmark directory");
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const file = path.join(dir, entry.name);
      const key = name + "/" + entry.name;
      if (entry.isDirectory()) collect(key, file, depth + 1);
      else add(key, file);
    }
  }

  for (const { name, exe, models } of [{ name: "host", exe: host }, { name: "pdfium", exe: pdfium }, ...readers]) {
    const dir = path.dirname(exe);
    add(name + "/exe", exe);
    // The wrapper gives these paths precedence over its adjacent library.
    const explicit = process.env.PDFIUM_LIBRARY_PATH ?? process.env.PDFIUM_DLL_PATH;
    if (name === "pdfium" && explicit != null) {
      if (!path.isAbsolute(explicit)) throw new Error("Expected an absolute PDFium library path");
      add("pdfium/override", explicit);
    }
    for (const filename of fs.readdirSync(dir)) {
      if (library.test(filename)) add(name + "/lib/" + filename, path.join(dir, filename));
    }
    if (models) {
      collect(name + "/models", models);
      const tess = path.join(dir, "tess");
      if (fs.existsSync(tess)) collect(name + "/tess", tess);
      const runtime = path.join(dir, "runtime-manifest.json");
      if (fs.existsSync(runtime)) {
        add(name + "/runtime-manifest.json", runtime);
        versions[name + "Runtime"] = JSON.parse(fs.readFileSync(runtime, "utf8")).runtime ?? null;
      }
      const lock = path.join(models, "models-lock.json");
      if (fs.existsSync(lock)) versions[name + "Model"] = JSON.parse(fs.readFileSync(lock, "utf8")).model ?? null;
    }
    // Source versions are context only. Executable digests identify the actual builds.
    const source = new URL("../../tools/" + crates[name] + "/", import.meta.url);
    const toml = fs.readFileSync(new URL("Cargo.toml", source), "utf8");
    versions.sourceCrates[name] = /^version\s*=\s*"([^"]+)"/m.exec(toml)?.[1];
    add(name + "/source/Cargo.lock", new URL("Cargo.lock", source));
  }
  files.sort((a, b) => a.name < b.name ? -1 : a.name > b.name ? 1 : 0);
  return { versions, files };
}

export function verifyInputs(meta) {
  const marked = "schemaVersion" in meta || "inputs" in meta || "inputDigest" in meta ||
    meta.runs.some(run => "before" in run || "after" in run);
  if (!marked) return { verified: false, coverage: "legacy-executables-only" };
  const require = ok => {
    if (!ok) throw new Error("Invalid PDF benchmark: runtime input inventory");
  };
  require(meta.schemaVersion === 2 && meta.inputs && meta.inputDigest === inputDigest(meta.inputs));
  const { files, versions } = meta.inputs;
  require(Array.isArray(files) && /^v\d+\.\d+\.\d+$/.test(versions?.node) &&
    typeof versions.osRelease === "string" && versions.osRelease && versions.sourceCrates);
  const entries = new Map();
  for (const { name, bytes, sha256 } of files) {
    require(typeof name === "string" && /^(?:host|pdfium|base|ensemble)\//.test(name) &&
      !/[\\:\u0000]/.test(name) && !name.split("/").some(part => ["", ".", ".."].includes(part)) &&
      !entries.has(name) && Number.isSafeInteger(bytes) && bytes >= 0 &&
      typeof sha256 === "string" && /^[a-f0-9]{64}$/.test(sha256));
    entries.set(name, sha256);
  }
  const sourceCrates = {};
  for (const name of Object.keys(crates)) {
    const exe = meta.readers.find(r => r.name === name)?.sha256 ?? meta[name];
    require(entries.get(name + "/exe") === exe && entries.has(name + "/source/Cargo.lock") &&
      typeof versions.sourceCrates[name] === "string" && /^\d+\.\d+\.\d+$/.test(versions.sourceCrates[name]));
    sourceCrates[name] = versions.sourceCrates[name];
  }
  const contains = (prefix, pattern) =>
    files.some(f => f.bytes > 0 && f.name.startsWith(prefix) && pattern.test(f.name.slice(prefix.length)));
  for (const { name } of meta.readers) {
    require(contains(name + "/models/", /\.onnx$/i) && contains(name + "/lib/", /^(?:lib)?onnxruntime[.]/i));
  }
  require(contains("ensemble/tess/", /^(?:lib)?tesseract/i));
  require(entries.has("pdfium/override") || contains("pdfium/lib/", /^(?:lib)?pdfium[.]/i));
  require(meta.runs.every(run => run.before === meta.inputDigest && run.after === meta.inputDigest));
  return {
    verified: true, coverage: "staged-inputs-before-and-after", sha256: meta.inputDigest,
    files: files.length, node: versions.node, sourceCrates,
  };
}
