import assert from "node:assert/strict";
import { copyFileSync, mkdirSync, readdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { buildDriver, publicKey, run, signingEnv, temp, version } from "./updater.mjs";

const mac = process.platform === "darwin";
assert(mac ? process.arch === "arm64" : process.platform === "linux" && process.arch === "x64");
const host = mac ? "macos" : "linux";
const target = mac ? "aarch64-apple-darwin" : "x86_64-unknown-linux-gnu";
const output = path.join(temp, "package");
mkdirSync(output);
buildDriver(output);
const cargo = path.join(temp, "candidate");
const env = { ...signingEnv(), CARGO_TARGET_DIR: cargo };
run("npm", ["run", "tauri:build:" + host, "--", "--features", "package-webview-tests", "--ci"], { env });
const bundle = path.join(cargo, target, "release", "bundle");
const select = (dir, suffix, targetName, signed) => {
  const files = readdirSync(path.join(bundle, dir)).filter(f => f.endsWith(suffix));
  assert.equal(files.length, 1, JSON.stringify(files));
  const source = path.join(bundle, dir, files[0]);
  const out = path.join(output, targetName);
  copyFileSync(source, out);
  if (signed) copyFileSync(source + ".sig", out + ".sig");
  return out;
};
const prefix = "Multi-Converter_" + version;
if (mac) {
  const dmg = select("dmg", ".dmg", prefix + "_macos-aarch64.dmg", false);
  select("macos", ".app.tar.gz", prefix + "_macos-aarch64.app.tar.gz", true);
  run("npm", ["run", "verify:macos-dmg", "--", "--version", version, "--dmg", dmg]);
} else {
  const image = select("appimage", ".AppImage", prefix + "_linux-x64.AppImage", true);
  const pub = path.join(temp, "minisign.pub");
  writeFileSync(pub, Buffer.from(publicKey(), "base64"));
  run("npm", ["run", "verify:linux-appimage", "--", "--version", version, "--appimage",
    image, "--signature", image + ".sig", "--updater-public-key", pub]);
}
copyFileSync(path.join(temp, "ci-updater.key.pub"), path.join(output, "ci-updater.key.pub"));
