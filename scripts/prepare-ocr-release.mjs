// Activate the published OCR ensemble on a clean checkout. The committed
// profile holds only public URLs, sizes and checksums. The repair archive it
// names is the sole source of the worker, models and notices, so an installer
// and its automatic repair always use identical bytes.
//
//   node scripts/prepare-ocr-release.mjs            staged release resources
//   node scripts/prepare-ocr-release.mjs --tests    also prepare a test reader
//   node scripts/prepare-ocr-release.mjs --profile  descriptor and pin only
//   --zip <file>  use a local copy, still checked against the committed digest
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { parseArgs } from "node:util";
import { hash, platform, project } from "./lib/ocr-ensemble-profile.mjs";
import { archivePin, committedProfile, downloadArchive, extractArchive, repairArchive, selectRelease } from "./lib/ocr-release-archive.mjs";

const { values } = parseArgs({ options: {
  tests: { type: "boolean" }, profile: { type: "boolean" }, zip: { type: "string" },
} });
assert(!(values.profile && (values.tests || values.zip)), "--profile reads only the committed descriptor");
assert(platform, "Unsupported OCR host");
process.chdir(project);

const base = path.join(".local-only", "ocr-ensemble", platform);
const staging = path.join("src-tauri", "bundled-engine-profiles", platform, "ensemble");
const { profile, bytes } = committedProfile(platform);
// Always the committed release, even when the caller had pinned a candidate.
delete process.env.MULTI_CONVERTER_OCR_ENSEMBLE_RELEASE;
const pin = selectRelease(platform);

function stage(...args) {
  const child = spawnSync(process.execPath, ["scripts/stage-ocr-ensemble.mjs", ...args], {
    stdio: "inherit",
  });
  assert.equal(child.status, 0, "OCR staging failed");
}

if (!values.profile) {
  let archive;
  const extract = async (destination, legal) => {
    archive ??= values.zip ? fs.readFileSync(values.zip) : await downloadArchive(archivePin(profile));
    extractArchive(archive, profile, destination, legal);
  };
  // An existing tree is only reused when --verify-release accepts every byte.
  if (!fs.existsSync(staging)) await extract(staging, true);
  stage("--verify-release");
  if (values.tests) {
    // The repair test serves this exact archive over loopback.
    const copy = repairArchive(platform);
    if (!fs.existsSync(copy) || !fs.existsSync(copy + ".json")) {
      archive ??= values.zip ? fs.readFileSync(values.zip) : await downloadArchive(archivePin(profile));
      assert.equal(hash(archive), archivePin(profile).sha256, "OCR archive checksum mismatch");
      fs.writeFileSync(copy, archive);
      fs.writeFileSync(copy + ".json", bytes);
    }
    const reader = path.join(base, "reader-" + pin.slice(0, 12));
    if (!fs.existsSync(reader)) await extract(reader, false);
    // Upstream native libraries stay outside every packaged directory.
    stage("--acquire-libraries", "--dir", reader);
    stage("--dir", reader);
  }
}
if (process.env.GITHUB_ENV) {
  fs.appendFileSync(process.env.GITHUB_ENV, "MULTI_CONVERTER_OCR_ENSEMBLE_RELEASE=" + pin + "\n");
}
console.log("OCR release", platform, "MULTI_CONVERTER_OCR_ENSEMBLE_RELEASE=" + pin);
