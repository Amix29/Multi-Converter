// Offline distribution checks. The model lock identifies runnable bytes.
// A separate digest pins the reviewed upstream mapping and license terms, so
// updating the runtime lock cannot silently extend a previous review.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { lstatSync, readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import { parseArgs } from "node:util";

const root = path.resolve(import.meta.dirname, "..");
const engine = path.join(root, "tools/ocr-runtime/native-ensemble");
const legal = path.join(engine, "legal/weights");
const locks = {
  "manifest.json": "b5b5e9c4130626ee6a07afeb77e5758eb13c0a440b0e2b29437f8dcb348868d9",
  "fonts.lock.json": "2f1a90af4f79a3ef1fd7baad6410d943efa9b515373d2495ce6a421d366a9464",
  "NOTICE.txt": "b5f2450c088f4a237508763a417ab6b992bc8623dfcbf37cd9e77b816b90192d",
};
const sourceRecipes = {
  "train_marks.py": "9202b309fd95a02900612fef0eb1be55716fac5b94dbab6930146de7abe93dc5",
  "rebuild.py": "8d4df3292565811b72b6741332540b81660cb9bf7e1cebbb5e8ee25d8b2afebe",
};
const terms = {
  "Apache-2.0": "APACHE-2.0.txt",
  "MIT": "PLEIAS-MIT.txt",
  "LicenseRef-PG-OCR": "PG-OCR-LICENSE.txt",
  "AGPL-3.0-or-later": "AGPL-3.0.txt",
};
const hash = data => createHash("sha256").update(data).digest("hex");
const digest = /^[a-f0-9]{64}$/;
const sourceUrl = /^https:\/\/(?:huggingface\.co\/[\w.-]+\/[\w.-]+\/resolve|raw\.githubusercontent\.com\/[\w.-]+\/[\w.-]+)\/[a-f0-9]{40}\/$/;

function checked(dir, name, sha256, bytes) {
  assert.match(name, /^[\w.-]+$/);
  const file = path.join(dir, name);
  const stat = lstatSync(file);
  assert(stat.isFile() && !stat.isSymbolicLink(), "Expected regular file " + name);
  if (bytes != null) assert.equal(stat.size, bytes, "Length mismatch for " + name);
  const data = readFileSync(file);
  assert.equal(hash(data), sha256, "Digest mismatch for " + name);
  return data;
}

function checkPin(pin) {
  assert.match(pin.sha256, digest);
  assert(Number.isSafeInteger(pin.bytes) && pin.bytes > 0 && pin.bytes <= 128 * 1024 * 1024);
}

function checkInventory(manifest, runtime, fonts) {
  const { sources, resources, notices, excluded } = manifest;
  assert.equal(manifest.schemaVersion, 1);
  assert.deepEqual(Object.keys(resources).sort(), Object.keys(runtime).sort(), "Weight coverage");
  assert.equal(Object.keys(resources).length, 28);
  assert.equal(new Set(Object.values(resources).map(item => item.sha256)).size, 28);
  assert.equal(Object.keys(resources).filter(n => n.endsWith(".onnx")).length, 15);
  assert.equal(Object.keys(resources).filter(n => n.endsWith(".traineddata")).length, 5);
  assert.equal(Object.keys(resources).filter(n => /\.(json|yml)$/.test(n)).length, 8);
  assert.equal(Object.keys(excluded).length, 8);
  const banned = new Set(Object.values(excluded).map(pin => pin.sha256));
  assert.equal(banned.size, 8);
  for (const [file, pin] of Object.entries(resources)) {
    checkPin(pin);
    assert.deepEqual(runtime[file], { bytes: pin.bytes, sha256: pin.sha256 }, "Runtime mismatch " + file);
    assert(!banned.has(pin.sha256), "Development-only model " + file);
    const origin = sources[pin.source];
    assert(origin && Object.hasOwn(terms, origin.license), "Unknown source or license " + file);
    assert(origin.terms.includes(terms[origin.license]), "Missing license " + file);
    for (const text of origin.terms) assert(Object.hasOwn(notices, text), "Missing notice " + text);
    if (pin.source === "local") {
      assert.equal(file, "marks.onnx");
      assert.equal(pin.preparation, "train-ofl");
      assert.equal(origin.training.license, "OFL-1.1");
      assert.equal(origin.training.lock, "fonts.lock.json");
      assert.equal(origin.training.recipe, "train_marks.py");
      continue;
    }
    assert.match(origin.base, sourceUrl, "Unpinned origin " + file);
    assert.match(origin.evidence.sha256, digest);
    assert.match(pin.path, /^(?:[\w-]+\/)*[\w.-]+$/);
    if (pin.preparation === "fp16-storage" || pin.preparation === "float-products") {
      checkPin(pin.original);
      assert.notEqual(pin.original.sha256, pin.sha256);
      assert.equal(pin.modifiedNotice, origin.license !== "MIT", "Modified file notice " + file);
    } else {
      assert.equal(pin.preparation, "verbatim", "Unknown transformation " + file);
    }
  }
  assert(sources.waraqa.terms.includes("WARAQA-NOTICE.txt"), "Missing Waraqa credits");
  assert.equal(fonts.repository, "google/fonts");
  assert.equal(fonts.license, "OFL-1.1");
  assert.match(fonts.revision, /^[0-9a-f]{40}$/);
  assert.equal(sources.local.training.base, "https://raw.githubusercontent.com/google/fonts/" + fonts.revision + "/ofl/");
  assert.equal(new Set(fonts.families.map(x => x.family)).size, 25);
  let faces = 0;
  for (const { family, files } of fonts.families) {
    assert.match(family, /^[a-z0-9]+$/);
    assert.equal(files[0].name, "OFL.txt", "Missing family license " + family);
    assert.equal(files[1].name, "METADATA.pb");
    assert(files.length > 2);
    for (const file of files) {
      checkPin(file);
      if (file.name.endsWith(".ttf")) faces += file.name.includes("[") ? 2 : 1;
    }
  }
  assert.equal(faces, 94);
}

function checkNotices(dir, manifest) {
  assert(lstatSync(dir).isDirectory(), "Missing legal directory");
  for (const [file, sha] of Object.entries(locks)) checked(dir, file, sha);
  for (const [file, pin] of Object.entries(manifest.notices)) checked(dir, file, pin.sha256, pin.bytes);
}

function checkModelDir(dir, manifest) {
  assert(lstatSync(dir).isDirectory(), "Expected a model directory");
  assert.deepEqual(readdirSync(dir).sort(), Object.keys(manifest.resources).sort(), "Unexpected model inventory");
  for (const [file, pin] of Object.entries(manifest.resources)) {
    const data = checked(dir, file, pin.sha256, pin.bytes);
    if (pin.modifiedNotice) {
      const author = { pg: "PG-OCR", waraqa: "Waraqa" }[pin.source] ?? "PaddleOCR";
      assert(data.includes("Multi-Converter modified this " + author + " model"), "Missing in-model notice " + file);
    }
  }
}

// Mutate independent copies so that missing items fail even without
// network access or a prepared directory on the test host.
function negativeChecks(manifest, runtime, fonts) {
  const cases = [
    [m => delete m.resources["pg.json"], /Weight coverage/],
    [m => m.resources["pg.onnx"].sha256 = "0".repeat(64), /Runtime mismatch/],
    [m => m.sources.pg.license = "NOASSERTION", /Unknown source/],
    [m => m.sources.small.base = m.sources.small.base.replace(/[0-9a-f]{40}/, "main"), /Unpinned origin/],
    [m => m.sources.waraqa.terms.pop(), /Missing Waraqa/],
    [m => delete m.notices["PLEIAS-MIT.txt"], /Missing notice/],
    [m => m.resources["small.onnx"].modifiedNotice = false, /Modified file notice/],
    [m => m.resources["pg.onnx"].modifiedNotice = false, /Modified file notice/],
    [(m, f) => f.families[0].files.shift(), /Missing family license/],
  ];
  for (const [change, expected] of cases) {
    const modified = structuredClone(manifest);
    const training = structuredClone(fonts);
    change(modified, training);
    assert.throws(() => checkInventory(modified, runtime, training), expected);
  }
  for (const [name, { sha256, bytes }] of Object.entries(manifest.excluded)) {
    const replacement = structuredClone(manifest);
    Object.assign(replacement.resources[name], { sha256, bytes });
    const tampered = { ...runtime, [name]: { sha256, bytes } };
    assert.throws(() => checkInventory(replacement, tampered, fonts), /Development-only model/);
  }
  assert.throws(() => checkInventory(manifest, { ...runtime, "extra.onnx": runtime["small.onnx"] }, fonts), /Weight coverage/);
}

const { values } = parseArgs({
  options: {
    release: { type: "boolean" },
    "weights-dir": { type: "string" },
    "notices-dir": { type: "string" },
  },
});
const modelDir = values["weights-dir"];
if (values.release) assert(modelDir, "--release requires --weights-dir");
if (values["notices-dir"]) assert(values.release, "--notices-dir requires --release");
const manifest = JSON.parse(checked(legal, "manifest.json", locks["manifest.json"]));
const fonts = JSON.parse(checked(legal, "fonts.lock.json", locks["fonts.lock.json"]));
const runtime = JSON.parse(readFileSync(path.join(engine, "weights.json")));
checkInventory(manifest, runtime, fonts);
checkNotices(legal, manifest);
for (const [name, sha] of Object.entries(sourceRecipes)) checked(legal, name, sha);
negativeChecks(manifest, runtime, fonts);
if (modelDir) checkModelDir(modelDir, manifest);
if (values.release) {
  const noticesDir = path.resolve(values["notices-dir"] ?? path.join(modelDir, "..", "legal", "weights"));
  assert.notEqual(noticesDir, legal, "Verify staged notices separately from source");
  checkNotices(noticesDir, manifest);
  assert.deepEqual(readdirSync(noticesDir).sort(),[...Object.keys(locks),...Object.keys(manifest.notices)].sort(),"Unexpected files in model notices");
}
console.log("OCR weights: 28 reviewed resources, 8 excluded hashes, 25 OFL families, 17 negative checks.");
console.log(values.release ? "Verified staged files and notices." : modelDir
  ? "Verified model files. Staged notices were not checked." : "Metadata only. No package checked.");
