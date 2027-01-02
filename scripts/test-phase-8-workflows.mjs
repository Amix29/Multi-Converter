import { assertOcrModules, excludedImageMath } from "./lib/ocr-module-policy.mjs";
import { checkHealthBudget, checkRecoveryBudget } from "./package-ci/performance.mjs";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import process from "node:process";
import { reviewedRustAction } from "./lib/workflow-action-pins.mjs";

import { includeMacOfficeResource } from "./lib/mac-office-resources.mjs";

const framework = "Contents/Frameworks/LibreOfficePython.framework/Versions/3.12/lib/python3.12/";
for (const name of ["site-packages/setuptools/cli-arm64.exe", "ctypes/macholib/fetch_macholib.bat",
  "venv/scripts/common/Activate.ps1", "site-packages/pip/_vendor/distlib/t64-arm.exe"]) {
  assert.equal(includeMacOfficeResource(framework + name), false);
  assert.equal(includeMacOfficeResource("Contents/Resources/" + name), true);
}
for (const name of ["site-packages/setuptools/cli.py", "os.py", "unknown.exe"]) {
  assert.equal(includeMacOfficeResource(framework + name), true);
}

const root = process.cwd();
for (const file of fs.readdirSync(path.join(root, ".github/workflows")).filter(name => /\.ya?ml$/.test(name))) {
  const runners = read(file).match(/\bmacos-(?:latest|\d+)(?:-[a-z]+)?\b/g) ?? [];
  for (const runner of runners) assert.equal(runner, "macos-15", file + " must keep the Apple Silicon baseline");
}
const native = read("native-format-tests.yml");
const build = read("build.yml");
assert.match(fs.readFileSync("scripts/test-windows-ci-gate.mjs", "utf8"), /\["npm", \["run", "test:ocr:typography"\]\]/);
assert.match(native, /^ +run: npm run test:ocr:typography\s*$/m);
assert.ok(native.includes("test-results/ocr-typography/${{ inputs.platform }}.json"));
assert.ok(build.includes("test-results/ocr-typography/windows-x64.json"));
for (const [workflow, platform, previous] of [
  [build, "windows-x64", "windows_ci"],
  [native, "${{ inputs.platform }}", "ocr_images"],
]) {
  const step = workflow.split("      - name: Check large mixed PDFs through Tauri")[1]?.split("\n      - ")[0];
  assert.ok(step?.includes("!cancelled()") && step.includes("steps." + previous + ".outcome == 'failure'"),
    platform + " must still check PDF output after an OCR image failure");
  assert.match(step, /^ +run: npm run test:ocr:large-pdf\s*$/m);
  assert.ok(workflow.includes("test-results/ocr-large-pdf/" + platform + ".json"));
}
assert.match(native, /"macos-aarch64":"macos-15"/);
assert.doesNotMatch(native, /macos-15-intel/);
assert.match(native, /package:\s+needs: stage[\s\S]+node scripts\/package-ci\/build-unix\.mjs/);
assert.match(native, /installed:\s+needs: package[\s\S]+node scripts\/package-ci\/unix\.mjs/);
assert.match(build, /installed-windows:[\s\S]+scripts\/package-ci\/windows\.ps1/);
const installed = build.split("\n  installed-windows:")[1].split("\n  macos-code-check:")[0];
const lifecycle = "tools/ocr-runtime/native-worker/test-lifecycle.py";
assert.match(installed, /node scripts\/prepare-ocr-release\.mjs --profile/);
assert.match(installed, /node scripts\/lib\/ocr-ensemble-package\.mjs --installed-windows \$install "\$dir\/payload\.json"/);
assert.match(installed, /if \(!\$ensemble\) \{\s+python [^\n]+--worker "\$install\/ocr\/native-v1\/runtime\/windows-x64\/ocr-worker\.exe" --models "\$install\/ocr\/native-v1\/models"/);
assert.equal(installed.split("python " + lifecycle).length, 3);
assert.match(installed, /app-clean\.json[\s\S]*?if \(\$ensemble\) \{[^}]*ocr-ensemble\/windows-x64[\s\S]*?--ensemble --worker \$worker --models "\$install\/ocr\/ensemble\/models"/);
assert.match(installed, /Switch-TestByte "\$current\/NOTICES\.txt"\s+\} else \{[^}]*serde_json-1\.0\.154[^}]*serde_json-1\.0\.157/);
assert.match(installed, /if \(!\$ensemble -and \(Test-Path -LiteralPath \$obsolete\)\)/);
assert.match(installed, /if \(\$ensemble\) \{ Join-Path \$cache 'onnxruntime\.dll' \}\s*else \{ Join-Path \$install 'ocr\/native-v1\/runtime\/windows-x64\/onnxruntime\.dll' \}/);
assert.match(installed, /Switch-TestByte \$active[\s\S]*?app-tamper\.json[\s\S]*?Get-FileHash -LiteralPath \$active[^\n]*-ne \$expected/);
const installedPhases = fs.readFileSync("scripts/package-ci/windows.ps1", "utf8");
assert.match(installedPhases, /ocr\/ensemble\/models\/detector\.onnx/);
assert.match(installedPhases, /Invoke-InstalledPhase retry \$archive[\s\S]+\$overlay[\s\S]+Invoke-InstalledPhase damaged \$archive[\s\S]+Get-FileHash -LiteralPath \$overlay/);
const workerCheck = fs.readFileSync(lifecycle, "utf8");
assert.match(workerCheck, /runtime_pins\).*29/);
assert.match(workerCheck, /check_modules\(process, indic=True\)/);
assert.match(workerCheck, /file == expected\[name\]/);
assert.doesNotMatch(native, /secrets\.TAURI_SIGNING_PRIVATE_KEY/);
for (const name of ["release.yml", "linux-appimage.yml", "macos-dmg.yml"]) {
  assert.doesNotMatch(read(name), /package-webview-tests|test-only-|ci-updater/, name);
}

const sample = total => ({ reader: 50, media: 50, documents: 200, diagnostics: 300, total });
checkHealthBudget([sample(900), sample(4999), sample(5000)], "win32");
assert.throws(() => checkHealthBudget([sample(5001), sample(900), sample(1000)], "win32"), /5001 ms exceeds 5000 ms/);
for (const [platform, limit] of [["linux", 5000], ["darwin", 5000]]) {
  const values = [sample(limit), sample(limit + 1), sample(900)];
  checkHealthBudget(values, platform);
  assert.throws(() => checkHealthBudget(values.slice(1), platform), /three independent/);
  assert.throws(() => checkHealthBudget([...values.slice(0, 2), sample(limit + 1)], platform), /median/);
  assert.throws(() => checkHealthBudget([values[0], values[2], sample(3 * limit + 1)], platform), /stalled/);
}
for (const [phase, limit] of Object.entries({
  permission: 15000, missing: 15000, corrupt: 15000, retry: 30000, engines: 90000, damaged: 60000,
})) {
  checkRecoveryBudget(phase, limit);
  assert.throws(() => checkRecoveryBudget(phase, limit + 1));
  assert.throws(() => checkRecoveryBudget(phase, undefined));
}
assert.match(fs.readFileSync("scripts/package-ci/unix.mjs", "utf8"), /checkPerformance\(evidence, process.platform\)/);
assert.match(fs.readFileSync("scripts/package-ci/windows.ps1", "utf8"), /node scripts\/package-ci\/performance\.mjs/);


const pillow = { name: "pillow", version: "13.0.0" };
const advisory = { id: "CVE-2026-137940", aliases: ["GHSA-rr9w-vmjp-9cg9"], fix_versions: [] };
assert(excludedImageMath(pillow, advisory));
assert(!excludedImageMath(pillow, { ...advisory, fix_versions: ["fixed"] }));
assert(!excludedImageMath(pillow, { ...advisory, id: "unrelated" }));
assert(!excludedImageMath({ ...pillow, version: "other" }, advisory));
assert(!excludedImageMath({ ...pillow, name: "other" }, advisory));
assertOcrModules(["_internal/PIL/_imaging.so"]);
for (const file of ["PIL/_imagingmath.cpython-312-darwin.so", "PIL\\_imagingmath.cp312-win_amd64.pyd", "PIL/ImageMath.py"]) {
  assert.throws(() => assertOcrModules([file]), /Unexpected OCR module/);
}
for (const file of ["scripts/prepare-ocr-runtime.mjs", "scripts/lib/native-ocr-profile.mjs"]) {
  assert.match(fs.readFileSync(file, "utf8"), /assertOcrModules\(/);
}
for (const file of ["scripts/build-ocr-reference-runtime.mjs", "tools/ocr-runtime/worker-targeted.spec"]) {
  assert.match(fs.readFileSync(file, "utf8"), /PIL\.ImageMath[\s\S]*PIL\._imagingmath/);
}

const staging = read("ocr-runtime-staging.yml");
const conversions = read("macos-conversions.yml");
const dmg = read("macos-dmg.yml");
const appimage = read("linux-appimage.yml");
const engines = read("phase-8-engine-staging.yml");
const pythonAudit = fs.readFileSync(path.join(root, "scripts", "audit-ocr-platform-locks.mjs"), "utf8");

assert.match(staging, /^name: OCR Runtime Staging$/m);
assert.match(staging, /lfs: false/g);
assert.match(staging, /macos-aarch64[\s\S]*macos-15/);
assert.doesNotMatch(staging, /macos-x86_64|macos-15-intel|build:paddle:macos-intel/);
assert.match(staging, /linux-x64[\s\S]*ubuntu-22\.04/);
assert.match(staging, /PYTHON_VERSION: 3\.12\.10/);
assert.match(staging, /UV_VERSION: 0\.11\.21/);
assert.match(staging, /windows-x64[\s\S]*windows-latest/);
assert.match(staging, /paddle\.utils\.run_check/);
assert.match(staging, /--verify-reproducible/);
assert.match(staging, /name: \$\{\{ inputs\.platform && format\('ocr-models-\{0\}', inputs\.platform\) \|\| 'ocr-models' \}\}[\s\S]*include-hidden-files: true/);
assert.match(staging, /inventory:ocr-runtime-licenses/);
assert.doesNotMatch(staging, /CoreML|OpenVINO|DirectML/);
assert.doesNotMatch(staging, /gh release (create|upload)/);
assert.doesNotMatch(pythonAudit, /macos-x86_64|paddle-build-macos/);
assert.match(pythonAudit, /windows-x64/);
assert.match(pythonAudit, /macos-aarch64/);
assert.match(pythonAudit, /linux-x64/);

assert.match(engines, /^name: Phase 8 Engine Staging$/m);
// The signed AppImage embeds this manifest, and its build rejects workflow-run URLs.
assert.match(engines, /package:linux-engines -- --release-base-url "[^"]*\/releases\/download\/linux-engine-staging-\$GITHUB_RUN_ID\/"/);
assert.doesNotMatch(engines, /--release-base-url "[^"]*\/actions\/runs\//);
for (const workflow of [native, engines]) {
  assert.match(workflow, /asset=Multi-Converter_linux-x64\.AppImage/);
  assert.match(workflow, /aa743940ed29e7426877f82b54e951681697906a5c1750dca8aee5b973093fce .*sha256sum -c - && .*--appimage-extract/);
}
assert.match(engines, /npm run package:linux-engines/);
assert.match(engines, /--baseline-dir dist-engines-linux/);
assert.match(engines, /package-locked-pdfium-platform\.mjs/);
assert.ok(engines.includes(reviewedRustAction));
assert.equal(engines.match(/components: clippy/g)?.length, 2, "Both PDFium hosts run Clippy");
assert.match(engines, /wrapper 0\.4\.0/);
assert.match(engines, /--evidence "\$evidence"/);
assert.match(engines, /pdfium-0\.4-package-evidence-/);
assert.match(engines, /test:pdfium-wrapper/);
assert.match(engines, /clippy:pdfium-wrapper/);
assert.match(engines, /restage-platform-pdfium\.mjs/);
assert.doesNotMatch(engines, /complete-macos-sidecar-set\.mjs/);
assert.match(engines, /lipo "src-tauri\/binaries\/\$engine-aarch64-apple-darwin" -verify_arch arm64/);
assert.match(engines, /macOS Engine Staging\|success\|\$GITHUB_SHA/);
assert.doesNotMatch(engines, /macos-universal|macos-x86_64|macos-15-intel/);
assert.doesNotMatch(engines, /gh release (create|upload)/);

for (const [label, workflow] of [["macOS conversions", conversions], ["macOS DMG", dmg], ["Linux AppImage", appimage]]) {
  assert.match(workflow, /npm run prepare:ocr:release -- --tests/, `${label}: published OCR release absent`);
  assert.doesNotMatch(workflow, /ocr_staging_run_id|stage:ocr-runtime-artifacts/, `${label}: retired OCR staging`);
  assert.match(workflow, /npm run test:ocr:ensemble:repair/, `${label}: OCR repair test absent`);
  assert.match(workflow, /test:ocr:runtime/, `${label}: packaged runtime smoke absent`);
  assert.match(workflow, /test:ocr:corpus/, `${label}: corpus OCR absent`);
  assert.match(workflow, /npm run test:ocr:typography/, `${label}: strict OCR typography gate missing`);
  const platform = workflow === appimage ? "linux-x64" : "macos-aarch64";
  const evidence = workflow.split("npm run test:ocr:typography")[1].trim().split(/\n +\- (?:name|uses):/)[0];
  assert.match(evidence, /if: always\(\)/, label + ": retain failed OCR results too");
  assert.ok(evidence.includes("path: test-results/ocr-typography/" + platform + ".json"), label + ": missing OCR report");
  assert.match(workflow, /lfs: false/, `${label}: Git LFS must remain disabled`);
}

assert.match(dmg, /test:macos:native/);
assert.match(dmg, /macos-native-proof-apple-silicon/);
assert.doesNotMatch(dmg, /macos-native-proof-intel|verify-intel:/);
assert.match(dmg, /dmg_name=Multi-Converter_aarch64\.dmg/);
assert.match(appimage, /xvfb-run -a npm run test:linux:native/);
assert.match(appimage, /linux-native-proof/);
assert.match(appimage, /appimage_name=Multi-Converter_x86_64\.AppImage/);

console.log("Phase 8 workflow contracts passed: native OCR staging, Apple Silicon DMG and Linux AppImage evidence use one installer per platform.");

function read(name) {
  return fs.readFileSync(path.join(root, ".github", "workflows", name), "utf8");
}
