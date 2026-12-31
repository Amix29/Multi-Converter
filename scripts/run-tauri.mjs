import { spawnSync } from "node:child_process";
import { developmentMarker } from "./lib/ocr-ensemble-bundle.mjs";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import process from "node:process";
import { bundleWindows } from "./lib/windows-bundle.mjs";
import { developmentBundle, ensembleBundle } from "./lib/ocr-ensemble-bundle.mjs";
import { selectRelease } from "./lib/ocr-release-archive.mjs";

const command = process.argv[2];
const extraArgs = process.argv.slice(3);

if (!command || command.startsWith("-")) {
  console.error("Usage: node scripts/run-tauri.mjs <dev|build|...> [args]");
  process.exit(1);
}

const env = {
  ...process.env,
  MULTI_CONVERTER_OCR_ENSEMBLE_DEV: developmentMarker(),
  CARGO_TARGET_DIR:
    process.env.CARGO_TARGET_DIR ??
    path.join(os.tmpdir(), "mc-cargo-target-tauri-dev"),
};

const tauriArgs = [command, ...extraArgs];
const hasConfigOverride = extraArgs.includes("--config") || extraArgs.includes("-c");
const hasSigningKey = Boolean(env.TAURI_SIGNING_PRIVATE_KEY?.trim());
const explicitTarget = optionValue(extraArgs, "--target", "-t");
const isMacosBuild = command === "build" && explicitTarget?.endsWith("-apple-darwin");
// Finder scripting is unavailable in headless CI. Let Tauri sign the app and
// create the updater archive, then write the Finder metadata without AppleScript.
const customDmg = isMacosBuild && process.platform === "darwin" &&
  optionValue(extraArgs, "--bundles") === "app,dmg";
if (customDmg) {
  const index = tauriArgs.indexOf("--bundles");
  if (index >= 0) tauriArgs[index + 1] = "app";
  else tauriArgs[tauriArgs.indexOf("--bundles=app,dmg")] = "--bundles=app";
}

if (isMacosBuild && explicitTarget !== "aarch64-apple-darwin") {
  console.error("Only Apple Silicon aarch64-apple-darwin macOS builds are supported.");
  process.exit(1);
}

if (isMacosBuild && (process.platform !== "darwin" || process.arch !== "arm64") && env.MULTI_CONVERTER_ALLOW_NON_DARWIN_MACOS_BUILD !== "1") {
  console.error("macOS Apple Silicon DMG builds must run on an Apple Silicon Mac. Use a Mac or GitHub Actions macos-15 runner.");
  process.exit(1);
}

const releaseTarget = isMacosBuild ? "macos-aarch64"
  : { win32: "windows-x64", darwin: "macos-aarch64", linux: "linux-x64" }[process.platform];
const isRelease = ["build", "bundle"].includes(command) && !extraArgs.some(arg => ["--debug", "-d", "--help", "-h"].includes(arg));
if (isRelease) selectRelease(releaseTarget, env);
// A debug build must never look like a release because a pin was exported.
else delete env.MULTI_CONVERTER_OCR_ENSEMBLE_RELEASE;
const releaseResources = isRelease ? ensembleBundle(releaseTarget, env) : null;
if (releaseResources && ((command === "bundle" && (process.platform !== "win32" || extraArgs.length > 0)) || !optionValues(extraArgs, "--config", "-c").every(isReleaseConfig))) {
  throw Error("The ensemble release needs a clean build with the validated resource map.");
}
if (command === "build" || command === "bundle") {
  preserveBundleArtifacts(env.CARGO_TARGET_DIR);
}

// Compile without copying gigabytes into target/release; the standalone
// bundler reads the verified resources directly from their staging roots.
if (process.platform === "win32" && command === "build" && extraArgs.length === 0) {
  const compileConfig = path.join(os.tmpdir(), `mc-tauri-compile-${process.pid}.json`);
  fs.writeFileSync(compileConfig, JSON.stringify({ bundle: { resources: [], externalBin: [], createUpdaterArtifacts: false } }));
  try {
    const compile = invoke(["build", "--no-bundle", "--config", compileConfig]);
    if (compile.status !== 0) process.exitCode = compile.status ?? 1;
    else process.exitCode = bundleWindows(invoke, env).status ?? 1;
  } finally {
    fs.unlinkSync(compileConfig);
  }
} else if (process.platform === "win32" && command === "bundle" && extraArgs.length === 0) {
  process.exitCode = bundleWindows(invoke, env).status ?? 1;
} else {
  if (releaseResources) {
    // Merge last: the platform configuration still maps the older resources.
    const file = path.join(os.tmpdir(), `mc-tauri-ensemble-${process.pid}.json`);
    fs.writeFileSync(file, JSON.stringify({ bundle: {
      resources: releaseResources,
      createUpdaterArtifacts: hasSigningKey,
    } }));
    process.once("exit", () => fs.rmSync(file, { force: true }));
    tauriArgs.push("--config", file);
  } else if (command === "build" && !hasSigningKey && !hasConfigOverride) {
    console.warn(
      "TAURI_SIGNING_PRIVATE_KEY is not set; building without updater signature artifacts.",
    );
    const unsignedBuildConfigPath = path.join(
      os.tmpdir(),
      "mc-tauri-unsigned-build.config.json",
    );
    fs.writeFileSync(
      unsignedBuildConfigPath,
      JSON.stringify({ bundle: { createUpdaterArtifacts: false } }),
    );
    tauriArgs.push("--config", unsignedBuildConfigPath);
  }

  const developmentResources = !isRelease && ["dev", "build"].includes(command) ? developmentBundle(process.platform) : null;
  if (developmentResources) {
    const file = path.join(os.tmpdir(), `mc-tauri-development-${process.pid}.json`);
    fs.writeFileSync(file, JSON.stringify({ bundle: { resources: developmentResources } }));
    process.once("exit", () => fs.rmSync(file, { force: true }));
    // Directly after the command, so that arguments for the app stay last.
    tauriArgs.splice(1, 0, "--config", file);
  }

  const result = invoke(tauriArgs);
  process.exitCode = result.status ?? 1;
  if (customDmg && result.status === 0) {
    const bundle = path.resolve(env.CARGO_TARGET_DIR, explicitTarget, "release", "bundle");
    const packaging = spawnSync("python3", ["scripts/macos-dmg.py", "build", bundle], { stdio: "inherit" });
    if (packaging.error) throw packaging.error;
    process.exitCode = packaging.status ?? 1;
  }
}

function preserveBundleArtifacts(targetDir) {
  const bundleRoot = path.join(targetDir, "release", "bundle");
  if (!fs.existsSync(bundleRoot)) return;
  const resolvedBundleRoot = path.resolve(bundleRoot);
  const resolvedTemp = path.resolve(os.tmpdir());
  const resolvedWorkspaceTarget = path.resolve(process.cwd(), "src-tauri", "target");
  const isExpectedBundleDir =
    resolvedBundleRoot.endsWith(`${path.sep}release${path.sep}bundle`) &&
    (isPathInside(resolvedBundleRoot, resolvedTemp) || isPathInside(resolvedBundleRoot, resolvedWorkspaceTarget));
  if (!isExpectedBundleDir) {
    throw new Error(`Refusing to move unexpected Tauri bundle directory: ${resolvedBundleRoot}`);
  }
  const preserved = `${resolvedBundleRoot}-preserved-${Date.now()}`;
  fs.renameSync(resolvedBundleRoot, preserved);
  console.log(`Preserved previous bundle by moving it to ${preserved}`);
}

function isPathInside(child, parent) {
  const relative = path.relative(parent, child);
  return relative !== "" && !relative.startsWith("..") && !path.isAbsolute(relative);
}

function optionValue(args, longName, shortName) {
  for (let index = 0; index < args.length; index += 1) {
    const arg = args[index];
    if (arg === longName || arg === shortName) return args[index + 1] ?? "";
    if (arg.startsWith(`${longName}=`)) return arg.slice(longName.length + 1);
    if (shortName && arg.startsWith(`${shortName}=`)) return arg.slice(shortName.length + 1);
  }
  return "";
}

function optionValues(args, longName, shortName) {
  return args.flatMap((arg, index) => {
    if (arg === longName || arg === shortName) return [args[index + 1] ?? ""];
    const name = [longName, shortName].find(option => arg.startsWith(`${option}=`));
    return name ? [arg.slice(name.length + 1)] : [];
  });
}

// CI replaces the prebuild command for its test package. No other override may
// change what an OCR release contains.
function isReleaseConfig(file) {
  const platformConfig = { "macos-aarch64": "macos", "linux-x64": "linux" }[releaseTarget];
  if (platformConfig && path.resolve(file) === path.resolve(`src-tauri/tauri.${platformConfig}.conf.json`)) return true;
  try {
    const config = JSON.parse(fs.readFileSync(file, "utf8"));
    return Object.keys(config).join() === "build" && Object.keys(config.build).join() === "beforeBuildCommand";
  } catch {
    return false;
  }
}

function invoke(args) {
  return spawnSync("tauri", args, {
  env,
  shell: true,
  stdio: "inherit",
});
}
