import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import process from "node:process";
import { readRequiredFfmpegVersion } from "./lib/ffmpeg-version.mjs";
import { extractOcrRuntimeArchive } from "./lib/ocr-runtime-archive.mjs";
import { checkEmbeddedProfile, releaseProfile, verifyOcrTree } from "./lib/ocr-ensemble-package.mjs";
import { selectRelease } from "./lib/ocr-release-archive.mjs";
import { validateMacosDeploymentTargets } from "./lib/macos-deployment-target.mjs";
import { releaseNames } from "./lib/release-names.mjs";

const root = process.cwd();
const args = parseArgs(process.argv.slice(2));
const version = args.version ?? readPackageVersion();
const dmgPath = args.dmg ? path.resolve(args.dmg) : fail("Missing --dmg <path>.");
const expectedSidecarVersion = readRequiredFfmpegVersion(root);

if (process.platform !== "darwin" || process.arch !== "arm64") {
  fail("macOS DMG verification must run on macOS. Use GitHub Actions macos-15 or a real Mac.");
}
if (!version.match(/^\d+\.\d+\.\d+$/)) {
  fail(`Invalid version "${version}". Expected X.Y.Z.`);
}
const expectedDmgName = releaseNames(version).macos;
// package-ci also verifies its private, versioned candidate before lifecycle tests.
const versionedName = `Multi-Converter_${version}_macos-aarch64.dmg`;
if (![expectedDmgName, versionedName].includes(path.basename(dmgPath))) {
  fail(`Unexpected DMG name. Expected ${expectedDmgName}, got ${path.basename(dmgPath)}.`);
}
assertFile(dmgPath, "macOS DMG");

run("hdiutil", ["verify", dmgPath], "DMG verification failed.");

const attachPlistPath = path.join(os.tmpdir(), `mc-dmg-attach-${process.pid}.plist`);
let mountPoint = null;

try {
  const attach = run("hdiutil", ["attach", dmgPath, "-nobrowse", "-readonly", "-plist"], "Unable to mount DMG.");
  fs.writeFileSync(attachPlistPath, attach.stdout, "utf8");
  const attachJson = plistToJson(attachPlistPath);
  mountPoint = mountPointFromAttach(attachJson);
  if (!mountPoint) fail("Unable to locate mounted DMG volume.");
  run("python3", ["scripts/macos-dmg.py", "verify", mountPoint], "Invalid Finder installer layout.");

  const appPath = findAppBundle(mountPoint);
  if (!appPath) fail("Mounted DMG does not contain a .app bundle.");
  if (path.basename(appPath) !== "Multi-Converter.app") {
    fail(`Unexpected app bundle name: ${path.basename(appPath)}`);
  }

  const info = plistToJson(path.join(appPath, "Contents", "Info.plist"));
  if (info.CFBundleShortVersionString !== version) {
    fail(`Info.plist version is ${info.CFBundleShortVersionString}, expected ${version}.`);
  }

  const target = readJson(path.join(root, "src-tauri/tauri.macos.conf.json"), "Missing macOS configuration").bundle.macOS.minimumSystemVersion;
  if (info.LSMinimumSystemVersion !== target) {
    fail(`Info.plist declares macOS ${info.LSMinimumSystemVersion}, expected ${target}.`);
  }
  const errors = validateMacosDeploymentTargets([appPath], target);
  if (errors.length) fail(errors.slice(0, 20).join("\n"));

  const executableName = info.CFBundleExecutable || "Multi-Converter";
  const appExecutable = path.join(appPath, "Contents", "MacOS", executableName);
  assertExecutable(appExecutable, "app executable");
  verifyArm64Binary(appExecutable, "app executable");
  const ffmpeg = verifySidecar(appPath, "ffmpeg");
  const ffprobe = verifySidecar(appPath, "ffprobe");
  verifyBundledEngines(appPath);
  await verifyOcrResources(appPath, appExecutable);

  run("codesign", ["--verify", "--deep", "--strict", appPath], "App code signature verification failed.");
  verifySidecarVersion(ffmpeg, "ffmpeg");
  verifySidecarVersion(ffprobe, "ffprobe");
  console.log(`macOS DMG verified: ${dmgPath}`);
} finally {
  if (mountPoint) {
    spawnSync("hdiutil", ["detach", mountPoint, "-quiet"], { stdio: "ignore" });
  }
  fs.rmSync(attachPlistPath, { force: true });
}

async function verifyOcrResources(appPath, appExecutable) {
  selectRelease("macos-aarch64");
  const release = releaseProfile("macos-aarch64");
  const ocrRoot = path.join(appPath, "Contents", "Resources", "ocr");
  const worker = verifyOcrTree(ocrRoot, release);
  if (release) {
    checkEmbeddedProfile(fs.readFileSync(appExecutable), release);
    verifyArm64Binary(worker, "OCR worker");
    return;
  }
  const lock = readJson(path.join(root, "src-tauri", "ocr-runtime-lock.json"), "Unable to read OCR runtime lock");
  const runtimeRoot = path.join(ocrRoot, "runtime");
  const expected = ["macos-aarch64.zip"];
  const archives = fs.readdirSync(runtimeRoot, { withFileTypes: true })
    .filter((entry) => entry.isFile() && entry.name.endsWith(".zip"))
    .map((entry) => entry.name)
    .sort();
  if (JSON.stringify(archives) !== JSON.stringify(expected)) {
    fail(`macOS OCR runtimes invalides: ${archives.join(", ") || "aucun"}.`);
  }
  for (const archive of archives) {
    const archivePath = path.join(runtimeRoot, archive);
    assertFile(archivePath, `OCR runtime ${archive}`);
    const selection = lock.platformSelections.find((entry) => `${entry.platform}.zip` === archive);
    if (!selection?.archive || fs.statSync(archivePath).size !== selection.archive.bytes || sha256(archivePath) !== selection.archive.sha256) {
      fail(`OCR runtime ${archive} differs from the staged lock.`);
    }
    const scratch = fs.mkdtempSync(path.join(os.tmpdir(), "mc-dmg-ocr-"));
    try {
      const worker = await extractOcrRuntimeArchive(archivePath, scratch, selection.platform);
      verifyArm64Binary(worker, "OCR worker");
    } finally {
      fs.rmSync(scratch, { recursive: true, force: true });
    }
  }
  const modelsLock = readJson(path.join(ocrRoot, "models", "models-lock.json"), "OCR models-lock absent du DMG");
  if (modelsLock.model !== "PP-OCRv6_medium" || modelsLock.fileCount !== 21) {
    fail("Le DMG ne contient pas le jeu PP-OCRv6_medium verrouillé.");
  }
  if (modelsLock.aggregateSha256 !== lock.modelArtifact?.aggregateSha256 || modelsLock.totalBytes !== lock.modelArtifact?.totalBytes) {
    fail("The DMG OCR model set differs from the locked shared model artifact.");
  }
}

function sha256(filePath) {
  return run("shasum", ["-a", "256", filePath], "Unable to hash OCR runtime").stdout.trim().split(/\s+/)[0];
}

function verifySidecar(appPath, stem) {
  const candidates = sidecarRuntimeCandidates(appPath, stem);
  if (!candidates.length) {
    fail(`Missing ${stem} sidecar in app bundle.`);
  }
  const invalid = candidates.find((candidate) => !hasArchitectures(candidate, "arm64"));
  if (invalid) {
    fail(`${stem} sidecar is runtime-resolvable but not Apple Silicon arm64: ${path.relative(appPath, invalid)}`);
  }
  const selected = candidates[0];
  assertExecutable(selected, `${stem} sidecar`);
  return selected;
}

function sidecarRuntimeCandidates(appPath, stem) {
  const binaryName = `${stem}-aarch64-apple-darwin`;
  const ordered = [
    path.join(appPath, "Contents", "MacOS", stem),
    path.join(appPath, "Contents", "MacOS", binaryName),
    path.join(appPath, "Contents", "Resources", stem),
    path.join(appPath, "Contents", "Resources", binaryName),
    path.join(appPath, "Contents", "Resources", "binaries", binaryName),
  ];
  return ordered.filter((candidate, index, all) => (
    all.indexOf(candidate) === index
      && fs.existsSync(candidate)
      && fs.statSync(candidate, { throwIfNoEntry: false })?.isFile()
  ));
}

function verifyBundledEngines(appPath) {
  const enginesDir = path.join(appPath, "Contents", "Resources", "engines");
  if (!fs.existsSync(enginesDir)) fail("Missing bundled engines directory.");

  const files = findFiles(enginesDir, () => true, { maxDepth: 32 });


  const windowsOnly = files.find((filePath) => /\.(bat|cmd|dll|exe|msi|ps1)$/i.test(filePath));
  if (windowsOnly) {
    fail(`Windows-only bundled engine resource found in macOS app bundle: ${path.relative(appPath, windowsOnly)}`);
  }

  const metadataFiles = files.filter((filePath) => path.basename(filePath) === "engine.json");
  if (!metadataFiles.length) {
    fail("Bundled engine resources are present in the macOS app bundle, but no engine.json metadata was found.");
  }

  const required = new Set(["libreoffice", "libvips", "pdfium", "pandoc"]);
  for (const metadataPath of metadataFiles) {
    const metadata = readJson(metadataPath, `Unable to read bundled engine metadata: ${path.relative(appPath, metadataPath)}`);
    if (metadata.platform !== "macos-aarch64") {
      fail(`Bundled engine metadata targets ${metadata.platform ?? "<missing>"} instead of macos-aarch64: ${path.relative(appPath, metadataPath)}`);
    }
    if (!metadata.engineId || !metadata.version) {
      fail(`Bundled engine metadata is missing engineId or version: ${path.relative(appPath, metadataPath)}`);
    }
    if (!metadata.binaryPaths?.length) fail(`No binary paths for ${metadata.engineId}`);
    required.delete(metadata.engineId);
    for (const relative of metadata.binaryPaths) {
      const binaryPath = path.join(path.dirname(metadataPath), normalizeArchivePath(relative));
      assertFile(binaryPath, `${metadata.engineId} bundled engine binary`);
      if (path.extname(binaryPath) === "") {
        assertExecutable(binaryPath, `${metadata.engineId} bundled engine executable`);
      }
    }
  }
  if (required.size) fail(`Missing engines: ${[...required].join(", ")}`);
}

function hasArchitectures(filePath, ...architectures) {
  const result = spawnSync("lipo", [filePath, "-verify_arch", ...architectures], {
    cwd: root,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
  });
  return result.status === 0;
}

function verifyArm64Binary(filePath, label) {
  if (!hasArchitectures(filePath, "arm64")) {
    fail(`${label} is not Apple Silicon arm64: ${filePath}`);
  }
}

function verifySidecarVersion(filePath, stem) {
  const result = run(filePath, ["-version"], `${stem} sidecar failed to start.`);
  if (!result.stdout.includes(expectedSidecarVersion) && !result.stderr.includes(expectedSidecarVersion)) {
    fail(`${stem} sidecar version output does not include ${expectedSidecarVersion}.`);
  }
}

function assertFile(filePath, label) {
  const stat = fs.statSync(filePath, { throwIfNoEntry: false });
  if (!stat?.isFile() || stat.size <= 0) {
    fail(`Missing or empty ${label}: ${filePath}`);
  }
}

function assertExecutable(filePath, label) {
  assertFile(filePath, label);
  const stat = fs.statSync(filePath);
  if ((stat.mode & 0o111) === 0) {
    fail(`${label} is not executable: ${filePath}`);
  }
}

function findAppBundle(mountPoint) {
  const apps = findFiles(mountPoint, (filePath) => filePath.endsWith(".app"), { directories: true, maxDepth: 2 });
  if (apps.length > 1) {
    fail(`Mounted DMG contains multiple app bundles: ${apps.map((app) => path.basename(app)).join(", ")}`);
  }
  return apps[0] ?? null;
}

function findFiles(startDir, predicate, options = {}) {
  const results = [];
  const maxDepth = options.maxDepth ?? 16;
  const includeDirectories = options.directories === true;

  function walk(dir, depth) {
    if (depth > maxDepth) return;
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        if (includeDirectories && predicate(full)) results.push(full);
        walk(full, depth + 1);
      } else if (entry.isFile() && predicate(full)) {
        results.push(full);
      }
    }
  }

  walk(startDir, 0);
  return results;
}

function plistToJson(plistPath) {
  const result = run("plutil", ["-convert", "json", "-o", "-", plistPath], `Unable to read plist: ${plistPath}`);
  return JSON.parse(result.stdout);
}

function readJson(filePath, message) {
  try {
    return JSON.parse(fs.readFileSync(filePath, "utf8"));
  } catch (error) {
    fail(`${message}\n${error.message}`);
  }
}

function normalizeArchivePath(relative) {
  const normalized = String(relative).replaceAll("\\", "/");
  if (!normalized || normalized.startsWith("/") || normalized.includes("//")) {
    fail(`Invalid bundled engine path in metadata: ${relative}`);
  }
  const parts = normalized.split("/");
  if (parts.some((part) => !part || part === "." || part === "..")) {
    fail(`Ambiguous bundled engine path in metadata: ${relative}`);
  }
  return normalized;
}

function mountPointFromAttach(attachJson) {
  for (const entity of attachJson["system-entities"] ?? []) {
    if (typeof entity["mount-point"] === "string" && entity["mount-point"]) {
      return entity["mount-point"];
    }
  }
  return null;
}

function run(command, commandArgs, message) {
  const result = spawnSync(command, commandArgs, {
    cwd: root,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
  });
  if (result.status !== 0) {
    fail(`${message}\n${result.stderr || result.stdout || `${command} failed.`}`);
  }
  return result;
}

function parseArgs(rawArgs) {
  const parsed = {};
  for (let index = 0; index < rawArgs.length; index += 1) {
    const arg = rawArgs[index];
    if (arg === "--version") parsed.version = rawArgs[++index];
    else if (arg === "--dmg") parsed.dmg = rawArgs[++index];
    else fail(`Unknown argument: ${arg}`);
  }
  return parsed;
}

function readPackageVersion() {
  const pkg = JSON.parse(fs.readFileSync(path.resolve("package.json"), "utf8"));
  return pkg.version;
}

function fail(message) {
  throw new Error(message);
}
