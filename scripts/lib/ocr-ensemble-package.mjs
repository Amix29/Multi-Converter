// Release verification must use the requested profile, never infer a
// successful fallback from whichever assets happened to be packaged.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { checkArchitecture, executable, hash, project, validate, verified } from "./ocr-ensemble-profile.mjs";

export function releaseProfile(target, env = process.env, read = fs.readFileSync) {
  const sha256 = env.MULTI_CONVERTER_OCR_ENSEMBLE_RELEASE;
  if (sha256 === undefined) return null;
  assert.match(sha256, /^[a-f0-9]{64}$/, "Invalid OCR release checksum");
  const bytes = read(path.join(project, ".local-only/ocr-ensemble", target, "release.json"));
  assert.equal(hash(bytes), sha256, "The OCR release descriptor changed");
  const profile = validate(JSON.parse(bytes), true);
  assert.equal(profile.target, target, "Wrong OCR release target");
  return { bytes, sha256, profile };
}

// The Rust reader uses include_str! on exactly these bytes. A package can
// contain new resources but an older executable that still selects Paddle.
export function checkEmbeddedProfile(appBytes, release) {
  assert(appBytes.includes(release.bytes), "Application binary lacks the selected OCR release descriptor");
}

export function checkOcrLayout(children, release) {
  if (release) assert.deepEqual(children, ["ensemble"], "Expected only the selected OCR ensemble");
  else assert(!children.includes("ensemble"), "Unexpected OCR ensemble without a release descriptor");
}

export function checkEnsembleFolder(folder, release) {
  const { target, files } = release.profile;
  const worker = executable(target);
  assert(fs.lstatSync(folder).isDirectory(), "OCR resources must be a regular directory");
  assert.deepEqual(fs.readdirSync(folder).sort(), [worker, "legal", "models"].sort());
  const file = path.join(folder, worker);
  checkArchitecture(target, verified(file, files[worker]));
  if (target !== "windows-x64") assert(fs.statSync(file).mode & 0o111, "Non-executable OCR worker");
  // The weight checker hashes every model and every staged notice. The
  // runtime checker rejects native libraries that must be acquired upstream.
  for (const [kind, ...args] of [
    ["weights", "--weights-dir", path.join(folder, "models")],
    ["runtime", "--platform", target, "--dir", folder],
  ]) {
    const child = spawnSync(process.execPath, ["scripts/test-ensemble-" + kind + "-legal.mjs",
      "--release", ...args], { cwd: project, encoding: "utf8", windowsHide: true });
    if (child.error) throw child.error;
    assert.equal(child.status, 0, "Invalid OCR " + kind + " files or notices\n" + child.stderr);
  }
  return file;
}

export function verifyOcrTree(ocrRoot, release) {
  assert(fs.lstatSync(ocrRoot).isDirectory(), "Expected an OCR resource directory");
  checkOcrLayout(fs.readdirSync(ocrRoot), release);
  if (release) return checkEnsembleFolder(path.join(ocrRoot, "ensemble"), release);
}

// A fresh runner has no staging directory. Recover the exact descriptor from
// the verified application, never from a separately downloaded JSON file.
export function installedWindowsProfile(appBytes, receipt, env = process.env) {
  const expected = env.MULTI_CONVERTER_OCR_ENSEMBLE_RELEASE;
  if (expected === undefined) {
    assert(!receipt.profile && receipt.encoding === "byte-shuffle4-v1" &&
      receipt.runtime && receipt.models, "Expected the original Windows OCR package");
    return null;
  }
  assert.equal(receipt.profile, "ensemble");
  assert.equal(receipt.sha256, expected);
  const { descriptorOffset: start, descriptorBytes: size } = receipt;
  assert(Number.isSafeInteger(start) && start >= 0 && Number.isSafeInteger(size) &&
    size > 0 && size <= 128 * 1024 && start + size <= appBytes.length, "Invalid OCR descriptor bounds");
  return releaseProfile("windows-x64", env, () => appBytes.subarray(start, start + size));
}

if (import.meta.main) {
  const [, , command, install, report] = process.argv;
  assert.equal(command, "--installed-windows");
  const payload = JSON.parse(fs.readFileSync(report));
  const app = fs.readFileSync(path.join(install, "multi-converter.exe"));
  assert.equal(hash(app), payload.applicationBinary.sha256);
  const release = installedWindowsProfile(app, payload.ocr);
  verifyOcrTree(path.join(install, "ocr"), release);
  if (release) {
    const dir = path.join(project, ".local-only/ocr-ensemble/windows-x64");
    fs.mkdirSync(dir, {recursive: true});
    const file = path.join(dir, "release.json");
    if (!fs.existsSync(file)) fs.writeFileSync(file, release.bytes, {flag: "wx"});
    assert.equal(hash(fs.readFileSync(file)), release.sha256);
  }
}
