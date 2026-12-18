import assert from "node:assert/strict";
import { copyFileSync, mkdirSync, renameSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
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
// These inputs are same-run artifacts, never public release URLs. Check the
// exact staging origin instead of asking the publication gate to accept it.
const manifest = JSON.parse(readFileSync("src-tauri/engines-manifest.json"));
const platform = mac ? "macos-aarch64" : "linux-x64";
const archiveRoot = "https://github.com/Amix29/Multi-Converter/actions/runs/" + process.env.GITHUB_RUN_ID + "/";
const expected = JSON.parse(readFileSync("tools/engine-packages." + host + ".config.json"));
assert.equal(manifest.engines.length, expected.engines.length);
for (const spec of expected.engines) {
  const item = manifest.engines.find(e => e.id === spec.engineId);
  assert(item && item.platform === platform && item.required && item.mode === spec.mode);
  assert.equal(item.downloadUrl, archiveRoot + spec.outputArchiveName);
  assert.deepEqual(item.binaryPaths, spec.binaryPaths);
  assert.match(item.sha256, /^[0-9a-f]{64}$/i);
}
manifest.engines = manifest.engines.filter(item => item.mode === "advanced");
assert.equal(manifest.engines.length, 4);
writeFileSync("src-tauri/engines-manifest.json", JSON.stringify(manifest));
const prebuild = JSON.parse(readFileSync("package.json")).scripts.build.split(" && ");
assert.equal(prebuild.filter(cmd => cmd === "npm run validate:embedded-manifest").length, 1);
const config = path.join(temp, "fixture.json");
writeFileSync(config, JSON.stringify({ build: {
  beforeBuildCommand: prebuild.filter(cmd => cmd !== "npm run validate:embedded-manifest").join(" && "),
} }));
const env = { ...signingEnv(), CARGO_TARGET_DIR: cargo, MULTI_CONVERTER_REQUIRE_ADVANCED_ENGINES: "1" };
run("npm", ["run", "tauri:build:" + host, "--", "--features", "package-webview-tests", "--ci", "--config", config], { env });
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

  // Keep the instrumented copies for lifecycle checks. Rebuild without the
  // WebView test feature and launch the resulting app outside the build tree.
  const smoke = path.join(temp, "macos-smoke");
  mkdirSync(smoke);
  const productionDmg = path.join(smoke, path.basename(dmg));
  const dmgDir = path.join(bundle, "dmg");
  const original = readdirSync(dmgDir).find(name => name.endsWith(".dmg"));
  renameSync(path.join(dmgDir, original), path.join(smoke, "instrumented.dmg"));
  run("npm", ["run", "tauri:build:macos", "--", "--ci", "--config", config], { env });
  copyFileSync(path.join(dmgDir, original), productionDmg);
  run("npm", ["run", "test:macos:native", "--", "--package", productionDmg]);
} else {
  const image = select("appimage", ".AppImage", prefix + "_linux-x64.AppImage", true);
  const pub = path.join(temp, "minisign.pub");
  writeFileSync(pub, Buffer.from(publicKey(), "base64"));
  run("npm", ["run", "verify:linux-appimage", "--", "--version", version, "--appimage",
    image, "--signature", image + ".sig", "--updater-public-key", pub]);
}
copyFileSync(path.join(temp, "ci-updater.key.pub"), path.join(output, "ci-updater.key.pub"));
