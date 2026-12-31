// Run with no options for offline integrity and negative tests on every build host.
import assert from "node:assert/strict";
import fs from "node:fs";
import { verifyRust, lockDigest } from "./lib/ocr-rust-notices.mjs";
assert.equal(JSON.parse(fs.readFileSync(new URL("../tools/ocr-runtime/native-ensemble/legal/rust.json",import.meta.url))).lock,lockDigest(),"Review worker licenses after updating Cargo.lock");
import path from "node:path";
import { parseArgs } from "node:util";
import { digest, verify } from "../tools/ocr-runtime/native-ensemble/legal/runtime/wheels.mjs";
import { inspectUpstream, noticePins } from "../tools/ocr-runtime/native-ensemble/legal/runtime/supply.mjs";

const crate = new URL("../tools/ocr-runtime/native-ensemble/", import.meta.url);
const read = name => fs.readFileSync(new URL(name, crate), "utf8");
const manifest = name => JSON.parse(read("legal/runtime/" + name + ".json"));
const policy = manifest("policy"), wheels = manifest("wheels"), ranges = manifest("ranges");
const targets = { "windows-x64": 29, "linux-x64": 9, "macos-aarch64": 11 };
const keys = object => Object.keys(object).sort();
const hash = /^[a-f0-9]{64}$/;
const MAX_SIZE = 32 * 1024 * 1024;

function validSize(bytes) {
  assert(Number.isSafeInteger(bytes) && bytes > 0 && bytes <= MAX_SIZE, "invalid length");
}

function safe(name) {
  for (const part of name.split("/")) {
    assert.match(part, /^[a-zA-Z0-9_-][a-zA-Z0-9_.-]*$/, "unsafe file name");
  }
}

function runtimePins(platform) {
  const os = platform.split("-")[0];
  const file = (os === "windows" ? "" : "src/indic/") + "tess-" + os + ".json";
  const pins = Object.fromEntries(Object.entries(JSON.parse(read(file))).map(([k, v]) => ["tess/" + k, v]));
  const pattern = /#\[cfg\(target_os = "(\w+)"\)\]\s*let \(name, bytes, sha256\) = \(\s*"([^"]+)",\s*(\d+),\s*"([a-f0-9]{64})",\s*\);/g;
  const matches = [...read("src/models.rs").matchAll(pattern)].filter(m => m[1] === os);
  assert.equal(matches.length, 1, "missing or ambiguous ONNX Runtime pin");
  const [, , name, size, sha256] = matches[0];
  pins[name] = { bytes: Number(size), sha256 };
  return pins;
}

function checkTarget(platform, target, archives, entries, pins) {
  assert.deepEqual(keys(entries), keys(pins), "incomplete range inventory");
  assert.deepEqual(keys(target.files), keys(pins), "incomplete license inventory");
  assert.equal(keys(entries).length, targets[platform]);
  assert.deepEqual(keys(archives), ["onnxruntime", "tesserocr"]);
  const required = new Set();
  for (const [pkg, archive] of Object.entries(archives)) {
    assert.match(archive.url, /^https:\/\/files\.pythonhosted\.org\/packages\/[a-f0-9]{2}\/[a-f0-9]{2}\/[a-f0-9]{60}\/[a-zA-Z0-9_.-]+\.whl$/);
    assert(archive.url.split("/").at(-1).startsWith(pkg + "-" + archive.version + "-"));
    assert.match(archive.sha256, hash);
    validSize(archive.bytes);
    let end = 0;
    for (const [name, entry] of Object.entries(entries).sort((a, b) => a[1].offset - b[1].offset)) {
      if ((pkg === "tesserocr") !== name.startsWith("tess/")) continue;
      safe(name);
      const component = policy.components[target.files[name]];
      assert(component?.name && component.license && component.notices.length, "missing license");
      assert.match(component.source, /^https:\/\//);
      for (const key of component.notices) required.add(key);
      assert.equal(entry.url, archive.url);
      assert(Number.isSafeInteger(entry.offset) && entry.offset >= end, "invalid or overlapping byte range");
      validSize(entry.compressed);
      validSize(entry.bytes);
      end = entry.offset + entry.compressed;
      assert(end <= archive.bytes, "range exceeds archive");
      assert([0, 8].includes(entry.method));
      assert.match(entry.compressedSha256, hash);
      assert.deepEqual({ sha256: entry.sha256, bytes: entry.bytes }, pins[name], "native worker pin mismatch");
    }
  }
  assert.deepEqual(keys(target.notices), [...required].sort(), "missing or unexpected license");
  for (const [name, pin] of Object.entries(target.notices)) {
    safe(name);
    assert.match(pin.sha256, hash);
    validSize(pin.bytes);
    assert.equal(Boolean(pin.referenceOnly), name === "vc14_runtime/TERMS.txt");
    if (pin.url) {
      assert.match(pin.url, /^https:\/\/raw\.githubusercontent\.com\/[\w.-]+\/[\w.-]+\/[\w.-]+\/[\w./-]+$/);
      assert(!pin.url.includes("/master/") && !pin.url.includes("/main/"));
    } else {
      assert(Object.hasOwn(archives, pin.wheel) && pin.member);
    }
  }
}

// Never follow directory links, even during notice preparation.
function directory(folder, create = false, io = fs) {
  if (create && !io.existsSync(folder)) io.mkdirSync(folder);
  assert(io.lstatSync(folder).isDirectory(), "expected plain directory " + path.basename(folder));
  return folder;
}

function verifyFile(file, pin, io = fs) {
  const stat = io.lstatSync(file);
  assert(stat.isFile() && stat.size === pin.bytes && stat.nlink === 1, "unexpected file " + path.basename(file));
  verify(io.readFileSync(file), pin, path.basename(file));
}

function checkFolder(folder, expected, write = false, io = fs) {
  const allowed = new Set();
  for (const [name, pin] of expected) {
    safe(name);
    let current = folder;
    for (const part of name.split("/").slice(0, -1)) {
      current = directory(path.join(current, part), write, io);
      allowed.add(current);
    }
    const file = path.join(folder, name);
    if (write && !io.existsSync(file)) io.writeFileSync(file, pin.content, { flag: "wx" });
    verifyFile(file, pin, io);
    allowed.add(file);
  }
  for (const current of [folder, ...allowed]) {
    if (!io.lstatSync(current).isDirectory()) continue;
    for (const entry of io.readdirSync(current)) {
      assert(allowed.has(path.join(current, entry)), "unexpected notice or file " + entry);
    }
  }
}

function validateLibrarySet(platform, names, installed) {
  const libraries = names.filter(name => /(?:\.dll|\.dylib|\.so(?:\..*)?)$/i.test(name) || name.startsWith("tess/"));
  assert.deepEqual(libraries.sort(), installed ? keys(ranges[platform]) : [],
    installed ? "incomplete or unexpected native libraries" : "native libraries must be acquired directly");
}

// A renamed DLL still constitutes a copy. Scan only exact size candidates.
const libraryPins = Object.values(ranges).flatMap(entries => Object.values(entries));
const sizes = new Set(libraryPins.map(pin => pin.bytes));
const binaries = new Set(libraryPins.map(pin => pin.sha256));

function validateLegalChildren(children) {
  for (const child of children) assert(["runtime", "weights", "rust"].includes(child), "unexpected legal directory");
}

function verifyDirectory(root, platform, installed, expected, write) {
  directory(root);
  const legal = directory(path.join(root, "legal"), write);
  validateLegalChildren(fs.readdirSync(legal));
  const folder = directory(path.join(legal, "runtime"), write);
  checkFolder(folder, expected, write);
  if (write) return;
  const names = [];
  function visit(base) {
    for (const entry of fs.readdirSync(path.join(root, base), { withFileTypes: true })) {
      const file = base + entry.name;
      assert(!entry.isSymbolicLink(), "link found in OCR staging");
      if (entry.isDirectory()) visit(file + "/");
      else {
        assert(entry.isFile());
        const absolute = path.join(root, file);
        if (!installed && sizes.has(fs.lstatSync(absolute).size)) {
          assert(!binaries.has(digest(fs.readFileSync(absolute))), "renamed upstream binary " + file);
        }
        names.push(file);
      }
    }
  }
  visit("");
  validateLibrarySet(platform, names, installed);
  if (installed) {
    for (const [file, pin] of Object.entries(ranges[platform])) verifyFile(path.join(root, file), pin);
  }
}

// Exercise the real notice validator with an in-memory miniature file system.
// No network, temporary paths, privileges for symlinks or third-party assets.
function noticeTests() {
  const folder = "runtime";
  const sub = path.join(folder, "package");
  const file = path.join(sub, "LICENSE");
  const content = Buffer.from("license");
  const expected = new Map([["package/LICENSE", { bytes: content.length, sha256: digest(content) }]]);
  const dir = { isDirectory: () => true };
  const regular = { isDirectory: () => false, isFile: () => true, nlink: 1, size: content.length };
  const link = { isDirectory: () => false, isFile: () => false };
  const run = (data = content, entry = regular, parent = dir, files = ["LICENSE"]) =>
    checkFolder(folder, expected, false, {
      lstatSync: name => name === folder ? dir : name === sub ? parent : entry,
      readFileSync: name => { assert.equal(name, file); return data; },
      readdirSync: name => name === folder ? ["package"] : files,
    });
  run();
  assert.throws(() => run(Buffer.from("changed")), /digest mismatch/);
  assert.throws(() => run(content, link), /unexpected file/);
  assert.throws(() => run(content, { ...regular, nlink: 2 }), /unexpected file/);
  assert.throws(() => run(content, regular, link), /plain directory/);
  assert.throws(() => run(content, regular, dir, ["LICENSE", "injected.bin"]), /unexpected notice/);
  assert.throws(() => validateLegalChildren(["weights", "runtime", "backup"]), /unexpected legal/);
}

function tests() {
  noticeTests();
  assert.equal(policy.distribution, "upstream-only");
  for (const collection of [policy.targets, ranges, wheels]) assert.deepEqual(keys(collection), keys(targets));
  for (const platform of keys(targets)) {
    const pins = runtimePins(platform);
    const target = policy.targets[platform], entries = ranges[platform], archives = wheels[platform];
    checkTarget(platform, target, archives, entries, pins);
    const notices = noticePins(platform, policy, archives);
    const text = notices.get("NOTICE.txt").content.toString("utf8");
    assert(text.includes("This software is based in part on the work of the Independent JPEG Group."));
    assert(text.includes("https://github.com/eigen-mirror/eigen/tree/1d8b82b0740839c0de7f1242a3585e3390ff5f33"));
    for (const name of [...keys(target.files), ...keys(target.notices)]) assert(text.includes(name));
    for (const name of ["onnxruntime/ThirdPartyNotices.txt", "tesseract/tesseract/LICENSE",
      "leptonica/leptonica-license.txt", "libjpeg-turbo/README.ijg"]) assert(notices.has(name));
    if (platform === "windows-x64") {
      assert(notices.has("publicsuffix/public_suffix_list.dat") && notices.has("publicsuffix/LICENSE"));
      assert(notices.has("libiconv/COPYING.LIB"));
      assert(notices.get("vc14_runtime/TERMS.txt").content.includes("vc14_runtime/LICENSE.TXT"));
    } else if (platform === "linux-x64") assert(notices.has("jbigkit/COPYING"));
    const first = keys(entries)[0];
    const invalid = patch => assert.throws(() => checkTarget(platform, target, archives,
      { ...entries, [first]: { ...entries[first], ...patch } }, pins));
    invalid({ url: "https://example.org/other.whl" });
    invalid({ offset: -1 });
    invalid({ compressed: MAX_SIZE + 1 });
    invalid({ method: 12 });
    invalid({ sha256: "0".repeat(64) });
    assert.throws(() => checkTarget(platform, { ...target, notices: {} }, archives, entries, pins));
    assert.throws(() => checkTarget(platform, { ...target, files: {} }, archives, entries, pins));
    assert.throws(() => validateLibrarySet(platform, [first], false));
    assert.throws(() => validateLibrarySet(platform, ["legal/weights/subfolder/unexpected.DLL"], false));
    assert.throws(() => validateLibrarySet(platform, ["models/libjbig.so.2.1"], false));
    assert.throws(() => validateLibrarySet(platform, ["another.dylib"], false));
    assert.throws(() => validateLibrarySet(platform, keys(entries).slice(1), true));
    validateLibrarySet(platform, keys(entries), true);
    validateLibrarySet(platform, [], false);
  }
  for (const name of ["../out", "/absolute", "a\\b", "C:/bad", "one/../two"]) assert.throws(() => safe(name));
  // Refresh only after independently reviewing the newly pinned licenses and archives.
  assert.equal(digest(JSON.stringify(wheels)), "8aa5ee1eda06eed5779afcf7d657cc078a250f253bfe31c1783813999e4b95a6");
  assert.equal(digest(JSON.stringify(ranges)), "7927c69d05690ed88e1c1d0d88f89e36edc3dd887f6b937935d978c41e420e6f");
  assert.equal(digest(JSON.stringify(policy)), "ae437028d173af2704f962bfec59b256f955e2a684e46e3ecc3b57565271ff2e");
}

const { values } = parseArgs({ options: {
  platform: { type: "string" }, dir: { type: "string" },
  release: { type: "boolean" }, "verify-installed": { type: "boolean" },
  "verify-upstream": { type: "boolean" }, "prepare-notices": { type: "boolean" },
} });
const modes = keys(values).filter(key => values[key] === true);
const [mode] = modes;
assert(modes.length <= 1, "choose one verification mode");
assert(values.platform === undefined || Object.hasOwn(targets, values.platform), "unsupported platform");
tests();
if (!mode) {
  assert.deepEqual(keys(values), [], "choose a verification mode");
  console.log("Native OCR provenance and negative checks passed for all 49 libraries.");
} else if (mode === "verify-upstream") {
  assert.equal(values.dir, undefined);
  for (const platform of values.platform ? [values.platform] : keys(targets)) {
    await inspectUpstream(platform, policy, wheels[platform], ranges[platform], true);
    console.log(platform, "verified full wheels, byte ranges and license files.");
  }
} else {
  const { platform, dir } = values;
  assert(platform && dir, "supply --platform and --dir pointing to the worker folder");
  const write = mode === "prepare-notices";
  const expected = write
    ? await inspectUpstream(platform, policy, wheels[platform], ranges[platform], false)
    : noticePins(platform, policy, wheels[platform]);
  verifyDirectory(path.resolve(dir), platform, mode === "verify-installed", expected, write);
  verifyRust(path.resolve(dir), platform, write);
  console.log(platform, mode, "verified", expected.size, "runtime notices and the Cargo license inventory.");
}
