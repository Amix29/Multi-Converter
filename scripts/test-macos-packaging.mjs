import "./test-macos-deployment-target.mjs";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { readRustModuleTree } from "./lib/rust-source-tree.mjs";

const root = process.cwd();
const packageJson = JSON.parse(fs.readFileSync(path.join(root, "package.json"), "utf8"));
const tauriConfig = JSON.parse(fs.readFileSync(path.join(root, "src-tauri", "tauri.conf.json"), "utf8"));
const macosConfig = JSON.parse(fs.readFileSync(path.join(root, "src-tauri", "tauri.macos.conf.json"), "utf8"));
const layout = macosConfig.bundle.macOS.dmg;
assert.deepEqual(layout.windowSize, { width: 780, height: 400 });
assert.deepEqual(layout.appPosition, { x: 185, y: 193 });
assert.deepEqual(layout.applicationFolderPosition, { x: 595, y: 193 });
const icns = fs.readFileSync(path.join(root, "src-tauri/icons/icon.icns"));
assert.equal(icns.toString("ascii", 0, 4), "icns");
assert.equal(icns.readUInt32BE(4), icns.length);
const slots = new Map();
for (let offset = 8; offset < icns.length;) {
  const length = icns.readUInt32BE(offset + 4);
  assert(length >= 8 && offset + length <= icns.length);
  slots.set(icns.toString("ascii", offset, offset + 4), icns.subarray(offset + 8, offset + length));
  offset += length;
}
for (const slot of ["ic04", "ic05", "ic07", "ic08", "ic09", "ic10", "ic11", "ic12", "ic13", "ic14"]) {
  assert(slots.has(slot), "Missing macOS icon representation " + slot);
}
assert.deepEqual(macosConfig.bundle.icon, ["icons/icon.icns", "icons/macos.png"]);
assert.ok(slots.get("ic09").equals(fs.readFileSync(path.join(root, "src-tauri/icons/macos.png"))),
  "The macOS interface and Tauri must use the 512px image from the Dock icon");
const macosEngineConfig = JSON.parse(fs.readFileSync(path.join(root, "tools", "engine-packages.macos.config.json"), "utf8"));
const enginesManifest = JSON.parse(fs.readFileSync(path.join(root, "src-tauri", "engines-manifest.json"), "utf8"));
const tauriSchema = fs.readFileSync(path.join(root, "node_modules", "@tauri-apps", "cli", "config.schema.json"), "utf8");
const macosHostTest = fs.readFileSync(path.join(root, "scripts", "test-macos-host.mjs"), "utf8");
const macosConversionTest = fs.readFileSync(path.join(root, "scripts", "test-macos-conversions.mjs"), "utf8");
const macosDmgVerify = fs.readFileSync(path.join(root, "scripts", "verify-macos-dmg.mjs"), "utf8");
const macosFfmpegPrepare = fs.readFileSync(path.join(root, "scripts", "prepare-ffmpeg-engine-macos.mjs"), "utf8");
const macosPdfiumPrepare = fs.readFileSync(path.join(root, "scripts", "prepare-pdfium-engine-macos.mjs"), "utf8");
const macosLibreOfficePrepare = fs.readFileSync(path.join(root, "scripts", "prepare-libreoffice-engine-macos.mjs"), "utf8");
const macosPandocPrepare = fs.readFileSync(path.join(root, "scripts", "prepare-pandoc-engine-macos.mjs"), "utf8");
const macosLibvipsPrepare = fs.readFileSync(path.join(root, "scripts", "prepare-libvips-engine-macos.mjs"), "utf8");
const macosLibvipsRuntimeBuild = fs.readFileSync(path.join(root, "scripts", "build-libvips-macos-runtime.mjs"), "utf8");
const macosLocalEnginesPrepare = fs.readFileSync(path.join(root, "scripts", "prepare-macos-local-engines.mjs"), "utf8");
const macosLibvipsInputPrepare = fs.readFileSync(path.join(root, "scripts", "prepare-libvips-macos-release-inputs.mjs"), "utf8");
const prepareScript = [
  fs.readFileSync(path.join(root, "scripts", "prepare-bundled-engines.mjs"), "utf8"),
  fs.readFileSync(path.join(root, "scripts", "lib", "bundled-engine-files.mjs"), "utf8"),
].join("\n");
const validateScript = fs.readFileSync(path.join(root, "scripts", "validate-bundled-engines.mjs"), "utf8");
const packageScript = [
  fs.readFileSync(path.join(root, "scripts", "package-engines.mjs"), "utf8"),
  fs.readFileSync(path.join(root, "scripts", "lib", "engine-package-files.mjs"), "utf8"),
].join("\n");
const enginesRust = readRustModuleTree(root, "engines");
const convertersRust = readRustModuleTree(root, "converters");
const readme = fs.readFileSync(path.join(root, "README.md"), "utf8");
const macosChecklist = fs.readFileSync(path.join(root, "docs", "RELEASE_CHECKLIST_MACOS.md"), "utf8");
const thirdPartyEngines = fs.readFileSync(path.join(root, "docs", "THIRD_PARTY_ENGINES.md"), "utf8");
const ffmpegVersionLibrary = fs.readFileSync(path.join(root, "scripts", "lib", "ffmpeg-version.mjs"), "utf8");

assert.deepEqual(tauriConfig.bundle.externalBin, ["binaries/ffmpeg", "binaries/ffprobe"], "Tauri sidecar stems changed unexpectedly");
assert.match(tauriSchema, /binary-name\{-target-triple\}/, "Tauri externalBin schema must keep target-triple sidecar naming");
assert.equal(packageJson.scripts["test:macos:host"], "node scripts/test-macos-host.mjs", "macOS host test script must be exposed through npm");
assert.equal(packageJson.scripts["test:macos:conversions"], "node scripts/test-macos-conversions.mjs", "macOS conversion test script must be exposed through npm");
assert.equal(packageJson.scripts["verify:macos-dmg"], "node scripts/verify-macos-dmg.mjs", "macOS DMG verification script must be exposed through npm");
assert.match(packageJson.scripts["tauri:build:macos"], /--target aarch64-apple-darwin/, "macOS build must target aarch64-apple-darwin");
assert.match(packageJson.scripts["tauri:build:macos"], /--bundles app,dmg/, "macOS build must produce both the app updater archive and the DMG installer");
assert.match(packageJson.scripts["package:macos-engines"], /engine-packages\.macos\.config\.json/, "macOS engine packaging script must use the macOS engine config");
assert.equal(packageJson.scripts["prepare:macos-local-engines"], "node scripts/prepare-macos-local-engines.mjs", "local macOS engine staging script must be exposed through npm");
assert.equal(packageJson.scripts["prepare:ffmpeg-engine:macos"], "node scripts/prepare-ffmpeg-engine-macos.mjs", "macOS FFmpeg preparation script must be exposed through npm");
assert.equal(packageJson.scripts["prepare:pdfium-engine:macos"], "node scripts/prepare-pdfium-engine-macos.mjs", "macOS PDFium preparation script must be exposed through npm");
assert.equal(packageJson.scripts["prepare:libreoffice-engine:macos"], "node scripts/prepare-libreoffice-engine-macos.mjs", "macOS LibreOffice preparation script must be exposed through npm");
assert.equal(packageJson.scripts["prepare:pandoc-engine:macos"], "node scripts/prepare-pandoc-engine-macos.mjs", "macOS Pandoc preparation script must be exposed through npm");
assert.equal(packageJson.scripts["prepare:libvips-engine:macos"], "node scripts/prepare-libvips-engine-macos.mjs", "macOS libvips preparation script must be exposed through npm");
assert.match(packageJson.scripts["prepare:macos-upstream-engines"], /prepare:pdfium-engine:macos/, "macOS upstream preparation must include PDFium");
assert.match(packageJson.scripts["prepare:macos-upstream-engines"], /prepare:libreoffice-engine:macos/, "macOS upstream preparation must include LibreOffice");
assert.match(packageJson.scripts["prepare:macos-upstream-engines"], /prepare:pandoc-engine:macos/, "macOS upstream preparation must include Pandoc");
assert.doesNotMatch(packageJson.scripts["prepare:macos-upstream-engines"], /prepare:ffmpeg-engine:macos/, "macOS upstream preparation must not silently choose an FFmpeg binary provider");
assert.doesNotMatch(packageJson.scripts["prepare:macos-upstream-engines"], /prepare:libvips-engine:macos/, "macOS upstream preparation must not silently copy Homebrew-style libvips trees");
assert.match(
  fs.readFileSync(path.join(root, "scripts", "run-tauri.mjs"), "utf8"),
  /macOS Apple Silicon DMG builds must run on an Apple Silicon Mac/,
  "Tauri wrapper must refuse universal macOS DMG builds on non-macOS hosts",
);
assert.match(macosHostTest, /process\.platform !== "darwin"/, "macOS host validation must refuse non-macOS hosts");
assert.match(macosHostTest, /lipo.*-verify_arch/s, "macOS host validation must verify binary architectures with lipo");
for (const [scriptName, scriptText] of Object.entries({
  "build-libvips-macos-runtime.mjs": macosLibvipsRuntimeBuild,
  "prepare-ffmpeg-engine-macos.mjs": macosFfmpegPrepare,
  "prepare-pdfium-engine-macos.mjs": macosPdfiumPrepare,
  "prepare-pandoc-engine-macos.mjs": macosPandocPrepare,
  "prepare-libvips-engine-macos.mjs": macosLibvipsPrepare,
  "test-macos-host.mjs": macosHostTest,
  "test-macos-conversions.mjs": macosConversionTest,
  "verify-macos-dmg.mjs": macosDmgVerify,
})) {
  assert.doesNotMatch(scriptText, /\[\s*"-verify_arch"/, `${scriptName} must pass the input file before lipo -verify_arch`);
}
assert.match(macosHostTest, /verifySidecarVersion\(arm64, stem\)/, "macOS host validation must smoke-test universal sidecars");
assert.match(macosHostTest, /from "\.\/lib\/ffmpeg-version\.mjs"/, "macOS host validation must read the canonical FFmpeg version from Rust");
assert.match(macosHostTest, /MULTI_CONVERTER_ENGINE_PLATFORM:\s*"macos-aarch64"/, "macOS host validation must run bundled-engine validation as macos-aarch64");
assert.match(macosConversionTest, /process\.platform !== "darwin"/, "macOS conversion validation must refuse non-macOS hosts");
assert.match(macosConversionTest, /sidecarMarker = "Multi-Converter CI placeholder sidecar for Tauri compile checks only\."/,
  "macOS conversion validation must know the CI placeholder sidecar marker");
assert.match(macosConversionTest, /is a CI placeholder, not a real conversion sidecar/, "macOS conversion validation must reject placeholder sidecars");
assert.match(macosConversionTest, /const requiredAdvancedEngines = \["pdfium", "libreoffice", "pandoc", "libvips"\]/,
  "macOS conversion validation must require every advanced engine before claiming full coverage");
assert.match(macosConversionTest, /downloadUrl.*REPLACE_WITH_RELEASE_BASE_URL/, "macOS conversion validation must reject placeholder engine URLs");
assert.match(macosConversionTest, /sha256 is missing or placeholder/, "macOS conversion validation must reject placeholder engine checksums");
assert.match(macosConversionTest, /binaryPaths must not reference Windows files/, "macOS conversion validation must reject Windows binary paths");
assert.match(macosConversionTest, /runStep\("Preparing real macOS bundled engines", "npm", \["run", "prepare:bundled-engines"\]/,
  "macOS conversion validation must prepare bundled engines before testing");
assert.match(macosConversionTest, /runStep\("Validating macOS sidecars and bundled engines", "npm", \["run", "test:macos:host"\]/,
  "macOS conversion validation must include staged sidecar host validation");
assert.match(macosConversionTest, /runStep\("Running PDFium wrapper runtime tests with macOS PDFium", "npm", \["run", "test:pdfium-wrapper"\]/,
  "macOS conversion validation must include PDFium runtime tests");
assert.match(macosConversionTest, /runStep\("Running full conversion matrix on macOS", "npm", \["run", "test:conversions"\]/,
  "macOS conversion validation must run the full conversion matrix");
assert.doesNotMatch(macosConversionTest, /prepare-tauri-ci-sidecars/, "macOS conversion validation must never stage compile-only placeholder sidecars");
assert.match(macosConversionTest, /This gate is intentionally strict/, "macOS conversion validation failure must explain why strictness matters");
assert.match(macosFfmpegPrepare, /process\.platform !== "darwin"/, "macOS FFmpeg preparation must refuse non-macOS hosts");
assert.match(macosFfmpegPrepare, /FFMPEG_MACOS_AARCH64_ARCHIVE_URL/, "macOS FFmpeg preparation must accept an Apple Silicon source URL");
assert.doesNotMatch(macosFfmpegPrepare, /FFMPEG_MACOS_X86_64_ARCHIVE_URL/, "Apple Silicon packaging must exclude Intel inputs and universal synthesis");
assert.match(macosFfmpegPrepare, /FFMPEG_MACOS_AARCH64_ARCHIVE_SHA256/, "macOS FFmpeg preparation must require a pinned Apple Silicon archive checksum");
assert.doesNotMatch(macosFfmpegPrepare, /FFMPEG_MACOS_X86_64_ARCHIVE_SHA256/, "Apple Silicon packaging must exclude Intel inputs and universal synthesis");
assert.match(macosFfmpegPrepare, /FFPROBE_MACOS_AARCH64_ARCHIVE_URL/, "macOS FFmpeg preparation must accept a separate Apple Silicon ffprobe archive URL");
assert.doesNotMatch(macosFfmpegPrepare, /FFPROBE_MACOS_X86_64_ARCHIVE_URL/, "Apple Silicon packaging must exclude Intel inputs and universal synthesis");
assert.match(macosFfmpegPrepare, /FFPROBE_MACOS_AARCH64_ARCHIVE_SHA256/, "macOS FFmpeg preparation must require a pinned Apple Silicon ffprobe checksum when ffprobe is separate");
assert.doesNotMatch(macosFfmpegPrepare, /FFPROBE_MACOS_X86_64_ARCHIVE_SHA256/, "Apple Silicon packaging must exclude Intel inputs and universal synthesis");
assert.match(macosFfmpegPrepare, /readOptionalFfprobeSource/, "macOS FFmpeg preparation must support separate ffprobe archives");
assert.match(macosFfmpegPrepare, /ffprobeExtractDir/, "macOS FFmpeg preparation must extract separate ffprobe archives independently");
assert.match(macosFfmpegPrepare, /does not choose a third-party FFmpeg binary provider automatically/, "macOS FFmpeg preparation must not pick a third-party binary provider silently");
assert.match(macosFfmpegPrepare, /from "\.\/lib\/ffmpeg-version\.mjs"/, "macOS FFmpeg preparation must default to the canonical FFmpeg version from Rust");
assert.doesNotMatch(macosFfmpegPrepare, /lipo.*-create/s, "Apple Silicon sidecars must not synthesize universal binaries");
assert.match(macosFfmpegPrepare, /ffmpeg-aarch64-apple-darwin/, "macOS FFmpeg preparation must stage the universal FFmpeg sidecar name used by Tauri");
assert.match(macosFfmpegPrepare, /ffprobe-aarch64-apple-darwin/, "macOS FFmpeg preparation must stage the universal ffprobe sidecar name used by Tauri");
assert.match(macosFfmpegPrepare, /smokeTestVersion\(.*"ffmpeg"/s, "macOS FFmpeg preparation must smoke-test FFmpeg");
assert.match(macosFfmpegPrepare, /smokeTestVersion\(.*"ffprobe"/s, "macOS FFmpeg preparation must smoke-test ffprobe");
assert.match(macosPdfiumPrepare, /process\.platform !== "darwin"/, "macOS PDFium preparation must refuse non-macOS hosts");
assert.match(macosPdfiumPrepare, /lockedPdfiumPlatform\("macos-aarch64"/, "macOS PDFium preparation must use the centralized provenance lock");
assert.match(macosPdfiumPrepare, /downloadIfMissingVerified\(/, "macOS PDFium preparation must verify the locked archive before extraction");
assert.match(macosPdfiumPrepare, /asset\.archiveName/, "macOS PDFium preparation must use the archive name from the provenance lock");
assert.match(macosPdfiumPrepare, /asset\.sha256/, "macOS PDFium preparation must require the SHA-256 from the provenance lock");
assert.match(macosPdfiumPrepare, /assertLockedLibrary\(dylib, asset\)/, "macOS PDFium preparation must verify the extracted library against the provenance lock");
assert.match(macosPdfiumPrepare, /aarch64-apple-darwin/, "macOS PDFium wrapper must build for Apple Silicon");
assert.doesNotMatch(macosPdfiumPrepare, /x86_64-apple-darwin/, "Apple Silicon packaging must exclude Intel inputs and universal synthesis");
assert.doesNotMatch(macosPdfiumPrepare, /lipo.*-create/s, "Apple Silicon packaging must exclude Intel inputs and universal synthesis");
assert.match(macosPdfiumPrepare, /pdfium-render-aarch64-apple-darwin/, "macOS PDFium preparation must stage the universal wrapper name used by the engine config");
assert.match(macosLibreOfficePrepare, /process\.platform !== "darwin"/, "macOS LibreOffice preparation must refuse non-macOS hosts");
assert.match(macosLibreOfficePrepare, /LibreOffice_\$\{version\}_MacOS_aarch64\.dmg/, "macOS LibreOffice preparation must use the official Apple Silicon DMG name");
assert.doesNotMatch(macosLibreOfficePrepare, /LibreOffice_\$\{version\}_MacOS_x86-64\.dmg/, "Apple Silicon packaging must exclude Intel inputs and universal synthesis");
assert.match(macosLibreOfficePrepare, /LIBREOFFICE_MACOS_AARCH64_DMG_SHA256/, "macOS LibreOffice preparation must require the pinned Apple Silicon DMG checksum");
assert.doesNotMatch(macosLibreOfficePrepare, /LIBREOFFICE_MACOS_X86_64_DMG_SHA256/, "Apple Silicon packaging must exclude Intel inputs and universal synthesis");
assert.match(macosLibreOfficePrepare, /hdiutil.*attach/s, "macOS LibreOffice preparation must mount official DMGs with hdiutil");
assert.match(macosLibreOfficePrepare, /arch:\s+"aarch64"/, "macOS LibreOffice preparation must stage Apple Silicon app bundle input");
assert.doesNotMatch(macosLibreOfficePrepare, /arch:\s+"x86_64"/, "Apple Silicon packaging must exclude Intel inputs and universal synthesis");
assert.match(macosLibreOfficePrepare, /path\.join\(sourceDir,\s+input\.arch,\s+"LibreOffice\.app"\)/, "macOS LibreOffice preparation must stage app bundles under the architecture directory");
assert.match(macosLibreOfficePrepare, /--terminate_after_init/, "macOS LibreOffice preparation must smoke-test headless startup");
assert.match(macosPandocPrepare, /process\.platform !== "darwin"/, "macOS Pandoc preparation must refuse non-macOS hosts");
assert.match(macosPandocPrepare, /function githubApiHeaders\(\)/, "macOS Pandoc preparation must use authenticated GitHub API headers when a token is available");
assert.match(macosPandocPrepare, /process\.env\.GH_TOKEN/, "macOS Pandoc preparation must read the GitHub Actions token from GH_TOKEN");
assert.match(macosPandocPrepare, /arm64-macOS\\.zip/, "macOS Pandoc preparation must use the official Apple Silicon ZIP");
assert.doesNotMatch(macosPandocPrepare, /x86_64-macOS\\.zip/, "Apple Silicon packaging must exclude Intel inputs and universal synthesis");
assert.match(macosPandocPrepare, /PANDOC_MACOS_AARCH64_ARCHIVE_SHA256/, "macOS Pandoc preparation must require the pinned Apple Silicon archive checksum");
assert.doesNotMatch(macosPandocPrepare, /PANDOC_MACOS_X86_64_ARCHIVE_SHA256/, "Apple Silicon packaging must exclude Intel inputs and universal synthesis");
assert.doesNotMatch(macosPandocPrepare, /lipo.*-create/s, "Apple Silicon packaging must exclude Intel inputs and universal synthesis");
assert.match(macosPandocPrepare, /pandoc-aarch64-apple-darwin/, "macOS Pandoc preparation must stage the universal binary name used by the engine config");
assert.match(macosLibvipsPrepare, /process\.platform !== "darwin"/, "macOS libvips preparation must refuse non-macOS hosts");
assert.match(macosLibvipsPrepare, /LIBVIPS_MACOS_AARCH64_SOURCE_DIR/, "macOS libvips preparation must require an Apple Silicon portable source tree");
assert.doesNotMatch(macosLibvipsPrepare, /LIBVIPS_MACOS_X86_64_SOURCE_DIR/, "Apple Silicon packaging must exclude Intel inputs and universal synthesis");
assert.match(macosLibvipsPrepare, /otool.*-L/s, "macOS libvips preparation must inspect dynamic library links");
assert.match(macosLibvipsPrepare, /\/opt\/homebrew\//, "macOS libvips preparation must reject Homebrew absolute links");
assert.match(macosLibvipsPrepare, /if \(value\.startsWith\("\/"\)\) return false/, "macOS libvips preparation must reject non-system absolute dynamic links");
assert.match(macosLibvipsPrepare, /lipo.*-verify_arch/s, "macOS libvips preparation must verify the staged architecture");
assert.match(macosLibvipsPrepare, /smokeTestNative/, "macOS libvips preparation must smoke-test the native staged tree");
assert.match(macosLibvipsRuntimeBuild, /spawnSync\("file", \["-b", filePath\]/, "macOS libvips runtime builder must identify Mach-O files with file(1)");
assert.doesNotMatch(macosLibvipsRuntimeBuild, /spawnSync\("otool", \["-hv", filePath\]/, "macOS libvips runtime builder must not classify non-code library files through otool -hv");
assert.match(macosLibvipsRuntimeBuild, /await fs\.symlink\(targetLink \|\| path\.basename\(real\), target\)/, "macOS libvips runtime builder must preserve internal Homebrew symlinks");
assert.match(macosLibvipsInputPrepare, /--aarch64-archive/, "macOS libvips input preparation must accept local Apple Silicon archives");
assert.doesNotMatch(macosLibvipsInputPrepare, /--x86_64-archive/, "Apple Silicon packaging must exclude Intel inputs and universal synthesis");
assert.match(macosLocalEnginesPrepare, /process\.platform !== "darwin"/, "local macOS engine staging must refuse non-macOS hosts");
assert.match(macosLocalEnginesPrepare, /prepare:ffmpeg-engine:macos/, "local macOS engine staging must prepare real FFmpeg sidecars");
assert.match(macosLocalEnginesPrepare, /prepare:macos-upstream-engines/, "local macOS engine staging must prepare upstream advanced engines");
assert.match(macosLocalEnginesPrepare, /prepare-libvips-macos-release-inputs\.mjs/, "local macOS engine staging must accept local libvips runtime archives");
assert.match(macosLocalEnginesPrepare, /package:macos-engines/, "local macOS engine staging must package macOS engine archives");
assert.match(macosLocalEnginesPrepare, /src-tauri", "engines-manifest\.json"/, "local macOS engine staging must copy the generated manifest for local validation");
assert.match(macosLocalEnginesPrepare, /engine\.mode === "advanced"/, "local macOS engine staging must write only advanced engines into the embedded manifest");
assert.match(macosLocalEnginesPrepare, /Packaged manifest does not contain advanced macos-aarch64 engine entries/, "local macOS engine staging must fail when no advanced macOS engines are present");
assert.match(macosLocalEnginesPrepare, /\.bundled-engine-cache/, "local macOS engine staging must seed the bundled engine cache");
assert.match(macosLocalEnginesPrepare, /Restored src-tauri\/engines-manifest\.json after local macOS validation/, "local macOS engine staging must restore the committed manifest by default");
assert.match(macosLocalEnginesPrepare, /--keep-generated-manifest/, "local macOS engine staging must require an explicit flag to keep the generated manifest");
assert.match(macosLocalEnginesPrepare, /finally/, "local macOS engine staging must restore the manifest even after failed validation steps");
assert.match(macosLocalEnginesPrepare, /Do not commit generated engine manifests or archives/, "local macOS engine staging must warn against committing generated engine output");
assert.match(macosDmgVerify, /process\.platform !== "darwin"/, "macOS DMG verification must refuse non-macOS hosts");
assert.match(macosDmgVerify, /from "\.\/lib\/ffmpeg-version\.mjs"/, "macOS DMG verification must read the canonical FFmpeg version from Rust");
assert.match(macosDmgVerify, /hdiutil.*attach/s, "macOS DMG verification must mount the DMG");
assert.match(macosDmgVerify, /CFBundleExecutable/, "macOS DMG verification must read the executable name from Info.plist");
assert.match(macosDmgVerify, /Mounted DMG contains multiple app bundles/, "macOS DMG verification must reject ambiguous DMGs with multiple app bundles");
assert.match(macosDmgVerify, /function sidecarRuntimeCandidates\(appPath, stem\)/, "macOS DMG verification must constrain sidecar lookup to runtime sidecar locations");
assert.match(macosDmgVerify, /Contents", "MacOS"/, "macOS DMG verification must check Contents/MacOS for sidecars");
assert.match(macosDmgVerify, /Contents", "Resources"/, "macOS DMG verification must check Contents/Resources for sidecars");
assert.match(macosDmgVerify, /codesign.*--verify/s, "macOS DMG verification must verify the app signature");
assert.match(macosDmgVerify, /lipo.*-verify_arch/s, "macOS DMG verification must verify universal binaries");
assert.match(macosDmgVerify, /runtime-resolvable but not Apple Silicon arm64/, "macOS DMG verification must reject a decoy before a valid sidecar");
assert.match(macosDmgVerify, /codesign[\s\S]*verifySidecarVersion\(ffmpeg, "ffmpeg"\)/, "macOS DMG verification must verify code signature before executing sidecar smoke tests");
assert.match(macosDmgVerify, /function verifyBundledEngines\(appPath\)/, "macOS DMG verification must inspect bundled engine resources");
assert.match(macosDmgVerify, /Windows-only bundled engine resource found in macOS app bundle/, "macOS DMG verification must reject Windows-only engine files");
assert.match(macosDmgVerify, /metadata\.platform !== "macos-aarch64"/, "macOS DMG verification must reject non-macOS engine metadata");
assert.deepEqual(macosConfig.bundle.targets, ["app", "dmg"], "macOS release must build app and dmg bundles");
assert.deepEqual(macosConfig.bundle.externalBin, tauriConfig.bundle.externalBin, "macOS release config must keep the same sidecar stems as the base config");
assert.deepEqual(
  macosConfig.bundle.resources,
  {
    "bundled-engines/": "engines/",
    "ocr-resources/": "ocr/",
  },
  "macOS release config must keep its complete universal engine resources",
);
assert.equal(macosConfig.bundle.createUpdaterArtifacts, true, "macOS releases must create updater artifacts for Darwin automatic updates");
assert.equal(macosConfig.bundle.macOS.signingIdentity, "-", "unsigned macOS builds should use Tauri ad-hoc signing");
assert.equal(macosConfig.bundle.macOS.minimumSystemVersion, "15.0", "macOS minimum must match the approved Apple Silicon runtime policy");
assert.match(macosChecklist, /## Mac Handoff Readiness/, "macOS checklist must include a clear handoff readiness section");
assert.match(macosChecklist, /the only expected remaining work should be macOS-only work/, "macOS checklist must make the handoff boundary explicit");
assert.match(macosChecklist, /npm run test:macos:conversions/, "macOS handoff must include the strict conversion matrix command");
assert.match(macosChecklist, /npm run verify:macos-dmg/, "macOS handoff must include final DMG verification");
assert.equal(macosEngineConfig.platform, "macos-aarch64", "macOS engine package config must target macos-aarch64");
assert.deepEqual(
  macosEngineConfig.engines.map((engine) => engine.engineId),
  ["ffmpeg", "ffprobe", "pdfium", "libreoffice", "pandoc", "libvips"],
  "macOS engine package config must cover every required engine",
);

for (const engine of macosEngineConfig.engines) {
  assert.equal(engine.platform, "macos-aarch64", `${engine.engineId} must be declared for macos-aarch64`);
  assert.match(engine.sourceDir, /^engine-sources\/macos-aarch64\//, `${engine.engineId} must use macOS staged engine sources`);
  for (const relative of engine.binaryPaths) {
    assert.doesNotMatch(relative, /\.(exe|dll)$/i, `${engine.engineId} macOS binary path must not point to Windows files`);
  }
}
assert.deepEqual(
  macosEngineConfig.engines.find((engine) => engine.engineId === "libreoffice").binaryPaths,
  [
    "aarch64/LibreOffice.app/Contents/MacOS/soffice",
  ],
  "LibreOffice macOS packaging must carry both architecture-specific app bundles in the universal engine pack",
);
assert.deepEqual(
  macosEngineConfig.engines.find((engine) => engine.engineId === "libvips").binaryPaths,
  ["aarch64/bin/vips"],
  "libvips macOS packaging must carry both architecture-specific binaries until a portable universal build is validated",
);

for (const name of ["ffmpeg", "ffprobe"]) {
  for (const triple of ["aarch64-apple-darwin"]) {
    assert.ok(
      prepareScript.includes(`${name}-${triple}`) || prepareScript.includes(`${name}-\${targetTriple}`) || prepareScript.includes("${stem}-aarch64-apple-darwin"),
      `${name}-${triple} is missing from macOS preparation`,
    );
    assert.ok(
      validateScript.includes(`${name}-${triple}`) || validateScript.includes('stem + "-aarch64-apple-darwin"'),
      `${name}-${triple} is missing from macOS validation`,
    );
    assert.match(macosChecklist, new RegExp(`${name}-${triple}`), `${name}-${triple} is missing from the macOS checklist`);
  }
}

assert.doesNotMatch(prepareScript, /spawnSync\("lipo", \["-create"/, "Apple Silicon sidecars must not synthesize universal binaries");
assert.match(prepareScript, /macOS Apple Silicon sidecars must be verified on Apple Silicon/, "sidecar preparation requires an ARM Mac");
assert.match(prepareScript, /function verifyDarwinArch\(filePath, arches\)/, "macOS sidecar preparation must verify non-native slices with lipo");
assert.match(prepareScript, /async function pruneBundledEngines\(expectedEngines\)/, "macOS preparation must prune stale bundled engines before packaging");
assert.match(prepareScript, /Refusing to remove path outside bundled engines/, "stale engine pruning must guard recursive removals");
assert.match(prepareScript, /assertNoBrokenSymlinksForNonWindowsEngine/, "macOS preparation must reject stale bundled engines with broken symbolic links");
assert.match(validateScript, /function validateNoStaleBundledEngines\(value\)/, "bundled engine validation must reject stale platform resources");
assert.match(validateScript, /function validateNoBrokenSymlinks\(engineRoot, engine\)/, "bundled engine validation must reject broken symbolic links before Tauri packaging");
assert.match(validateScript, /validateFile\(engine\.id,[\s\S]*executable:\s*platform !== "windows-x64"/, "bundled engine validation must require executable bits only for declared binary paths");
assert.match(validateScript, /function validateFile\(id, filePath, options = \{\}\)/, "bundled engine validation must allow non-executable metadata, license and notice files");
assert.match(validateScript, /function architectureScore\(filePath\)/, "bundled engine validation must score macOS executable candidates by architecture");
assert.match(validateScript, /process\.arch === "arm64"/, "bundled engine validation must detect native Apple Silicon hosts");
assert.match(validateScript, /platform === "macos-aarch64"/, "validation must recognize the retained Mac platform");
assert.match(enginesRust, /fn universal_binary_name\(stem: &str\) -> String/, "runtime must resolve universal macOS sidecar names");
assert.match(enginesRust, /resource_dir\.join\(&universal_binary_name\)/, "runtime must check bundled universal sidecars");
assert.match(enginesRust, /resource_dir\.join\("binaries"\)\.join\(&universal_binary_name\)/, "runtime must check resource-directory universal sidecars");
assert.match(enginesRust, /manifest_binaries_dir\.join\(&universal_binary_name\)/, "runtime must check source-tree universal sidecars for macOS dev and tests");
assert.match(convertersRust, /fn sidecar_test_names\(stem: &str\) -> Vec<String>/, "conversion tests must resolve sidecars by platform");
assert.match(convertersRust, /format!\("\{stem\}-aarch64-apple-darwin"\)/, "conversion tests resolve native ARM sidecars");
assert.match(convertersRust, /libopencore_amrnb/, "AMR conversion must use FFmpeg's libopencore AMR-NB encoder name");
assert.match(packageScript, /platform !== "windows-x64" && engine\.binaryPaths\.includes\(relative\)/, "engine packaging must require executable bits for non-Windows binaries");
assert.match(packageScript, /canCheckExecutableBits\(\)/, "engine packaging must gate executable-bit checks by host capability");
assert.match(packageScript, /Lien symbolique non relatif refuse/, "engine packaging must reject absolute symbolic links");
assert.match(packageScript, /Lien symbolique hors source refuse/, "engine packaging must reject symbolic links that escape the source tree");
assert.match(packageScript, /Lien symbolique casse refuse/, "engine packaging must reject broken symbolic links");
assert.match(packageScript, /frameworkMarker[\s\S]*frameworkIndex[\s\S]*normalizedAbsoluteTarget\.slice/, "engine packaging must normalize macOS framework-rooted symbolic links");
assert.match(packageScript, /appMarker[\s\S]*appIndex[\s\S]*normalizedAbsoluteTarget\.slice/, "engine packaging must normalize macOS app-rooted symbolic links");
assert.match(packageScript, /normalizedAbsoluteTarget\.startsWith\("\/Contents\/"\)/, "engine packaging must normalize app Contents-rooted symbolic links");
assert.match(packageScript, /sameDirectoryTarget[\s\S]*return sameDirectoryTarget/, "engine packaging must normalize absolute dylib aliases to same-directory relative links");
assert.match(packageScript, /sourceName\.endsWith\("\.dylib"\)[\s\S]*sameDirectoryTarget\.endsWith\("\.dylib"\)/, "engine packaging must limit same-directory absolute symlink normalization to dylib aliases");
assert.match(packageScript, /function shouldMaterializeRuntimeSymlink\(source, target\)/, "engine packaging must decide which runtime symlinks should become regular files");
assert.match(packageScript, /fs\.copyFile\(resolvedLinkTarget, target\)/, "engine packaging must materialize dylib aliases so Tauri resources do not contain broken symlinks");
assert.match(packageScript, /fs\.symlink\(safeLinkTarget, target\)/, "engine packaging must preserve safe internal symbolic links for macOS app bundles");
assert.match(packageScript, /shouldSkipBrokenFrameworkHeaderSymlink/, "engine packaging may skip broken framework header symlinks without accepting broken runtime links");
assert.match(packageScript, /if \(!isFrameworkLink\)[\s\S]*Lien symbolique casse refuse/, "engine packaging must still reject broken non-framework symbolic links");
assert.match(packageScript, /\["-qry", archivePath, "\."\]/, "engine packaging must store Unix symbolic links in generated ZIP archives");
assert.match(packageScript, /ffmpeg-8\.1\.1-macos-aarch64\.zip/, "engine packaging validation must include a macOS universal fixture");
assert.match(ffmpegVersionLibrary, /FFMPEG_REQUIRED_VERSION/, "Shared FFmpeg version helper must read the runtime version contract from Rust");

const hasMacosAdvancedEngines = (enginesManifest.engines ?? []).some((engine) => engine.platform === "macos-aarch64" && engine.mode === "advanced");
if (!hasMacosAdvancedEngines) {
  assert.match(readme, /Advanced macOS engines must not be advertised unless the release workflow stages reviewed `macos-aarch64` entries/, "README must warn that advanced macOS engine claims depend on staged and validated release inputs");
  assert.match(macosChecklist, /V1\.0\.6 established the published macOS baseline[\s\S]*V1\.0\.7 must restage and revalidate/, "macOS checklist must distinguish the published baseline from the V1.0.7 restaging gate");
  assert.match(thirdPartyEngines, /macOS release notes and user-facing docs must limit macOS conversion claims/, "third-party engine docs must prevent overclaiming macOS engine support");
}

console.log("macOS packaging contract tests passed.");
