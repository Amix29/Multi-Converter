import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const root = process.cwd();
const version = "1.0.7";
const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "mc-macos-release-artifacts-"));
const bundleDir = path.join(tempDir, "bundle");
const outDir = path.join(tempDir, "out");

try {
  fs.mkdirSync(path.join(bundleDir, "dmg"), { recursive: true });
  fs.mkdirSync(path.join(bundleDir, "macos"), { recursive: true });
  const input = path.join(bundleDir, "dmg", `Multi-Converter_${version}_aarch64.dmg`);
  fs.writeFileSync(input, "fake dmg\n");
  fs.writeFileSync(path.join(bundleDir, "macos", "Multi-Converter.app.tar.gz"), "fake updater\n");
  fs.writeFileSync(path.join(bundleDir, "macos", "Multi-Converter.app.tar.gz.sig"), "fake signature\n");

  const result = spawnSync(process.execPath, [
    "scripts/prepare-macos-release-artifacts.mjs",
    "--version",
    version,
    "--bundle-dir",
    bundleDir,
    "--out-dir",
    outDir,
  ], {
    cwd: root,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
    windowsHide: true,
  });

  assert.equal(result.status, 0, result.stderr || result.stdout);
  const expected = [
    `Multi-Converter_${version}_macos-aarch64.app.tar.gz`,
    `Multi-Converter_${version}_macos-aarch64.app.tar.gz.sig`,
    "Multi-Converter_macos-aarch64.dmg",
  ].sort();
  const actual = fs.readdirSync(outDir).sort();
  assert.deepEqual(actual, expected);
  assert.equal(
    fs.readFileSync(path.join(outDir, "Multi-Converter_macos-aarch64.dmg"), "utf8"),
    fs.readFileSync(input, "utf8"),
    "the public DMG must preserve the original disk image",
  );
  for (const suffix of [".app.tar.gz", ".app.tar.gz.sig"]) {
    assert.deepEqual(fs.readFileSync(path.join(outDir, `Multi-Converter_${version}_macos-aarch64${suffix}`)),
      fs.readFileSync(path.join(bundleDir, "macos", "Multi-Converter" + suffix)));
  }

  const priorDmg = path.join(tempDir, "Multi-Converter_1.0.6_universal.dmg");
  const priorOut = path.join(tempDir, "prior");
  fs.writeFileSync(priorDmg, "legacy DMG fixture\n");
  const prior = spawnSync(process.execPath, [
    "scripts/prepare-macos-release-artifacts.mjs",
    "--version", "1.0.6", "--dmg", priorDmg, "--bundle-dir", bundleDir, "--out-dir", priorOut,
  ], { cwd: root, encoding: "utf8", windowsHide: true });
  assert.equal(prior.status, 0, prior.stderr || prior.stdout);
  assert.deepEqual(fs.readdirSync(priorOut).sort(), [
    "Multi-Converter_1.0.6_macos-universal.app.tar.gz",
    "Multi-Converter_1.0.6_macos-universal.app.tar.gz.sig",
    "Multi-Converter_1.0.6_macos-universal.dmg",
    "Multi-Converter_macos-universal.dmg",
  ].sort());

  const staleBundleDir = path.join(tempDir, "stale-bundle");
  const staleOutDir = path.join(tempDir, "stale-out");
  fs.mkdirSync(path.join(staleBundleDir, "dmg"), { recursive: true });
  fs.mkdirSync(path.join(staleBundleDir, "macos"), { recursive: true });
  fs.writeFileSync(path.join(staleBundleDir, "dmg", "Multi-Converter_1.0.4_universal.dmg"), "stale dmg\n");
  fs.writeFileSync(path.join(staleBundleDir, "macos", "Multi-Converter.app.tar.gz"), "fake updater\n");
  fs.writeFileSync(path.join(staleBundleDir, "macos", "Multi-Converter.app.tar.gz.sig"), "fake signature\n");
  const staleResult = spawnSync(process.execPath, [
    "scripts/prepare-macos-release-artifacts.mjs",
    "--version",
    version,
    "--bundle-dir",
    staleBundleDir,
    "--out-dir",
    staleOutDir,
  ], {
    cwd: root,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
    windowsHide: true,
  });
  assert.notEqual(staleResult.status, 0, "stale macOS DMG source version unexpectedly passed");
  assert.match(`${staleResult.stderr}\n${staleResult.stdout}`, /appears to be version 1\.0\.4, expected 1\.0\.7/);
} finally {
  fs.rmSync(tempDir, { recursive: true, force: true });
}

console.log("macOS release artifact preparation tests passed.");
