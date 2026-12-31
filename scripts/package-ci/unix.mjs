import { checkPerformance } from "./performance.mjs";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { chmodSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync,
  renameSync, statSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { digest, driver, run, temp, update, version } from "./updater.mjs";

const mac = process.platform === "darwin";
assert(mac || process.platform === "linux");
const base = mkdtempSync(path.join(temp, "desktop-"));
const stage = path.join(temp, "package");
const bin = path.join(stage, driver);
chmodSync(bin, 0o755);
copyFileSync(path.join(stage, "ci-updater.key.pub"), path.join(temp, "ci-updater.key.pub"));
const evidence = path.join(temp, "proof");
mkdirSync(evidence, { recursive: true });
const mount = path.join(base, "volume");
const installed = path.join(base, mac ? "Multi-Converter.app" : "Multi-Converter.AppImage");
const prefix = path.join(stage, "Multi-Converter_" + version);
const packageFile = prefix + (mac ? "_macos-aarch64.dmg" : "_linux-x64.AppImage");
const payload = mac ? prefix + "_macos-aarch64.app.tar.gz" : packageFile;
const previous = path.join(temp, mac ? "Multi-Converter_1.0.6_macos-universal.dmg" : "Multi-Converter_1.0.6_linux-x64.AppImage");
const corpus = JSON.parse(readFileSync("tests/fixtures/ocr/corpus-manifest.json"));
const lines = corpus.cases.filter(c => c.input.endsWith("/clean-fr.png"));
assert(lines.length >= 3);
const id = "com.multiconverter.desktop";
const runtime = path.join(mac ? path.join(os.homedir(), "Library/Application Support") :
  process.env.XDG_DATA_HOME || path.join(os.homedir(), ".local/share"), id, "ocr-ensemble", mac ? "macos-aarch64" : "linux-x64");
const executable = () => mac ? path.join(installed, "Contents/MacOS", execFileSync("plutil",
  ["-extract", "CFBundleExecutable", "raw", "-o", "-", path.join(installed, "Contents/Info.plist")],
  { encoding: "utf8" }).trim()) : installed;

function install(file) {
  assert(!existsSync(installed));
  if (mac) {
    mkdirSync(mount, { recursive: true });
    run("hdiutil", ["attach", file, "-nobrowse", "-readonly", "-mountpoint", mount]);
    try { run("ditto", [path.join(mount, "Multi-Converter.app"), installed]); }
    finally { run("hdiutil", ["detach", mount]); }
  } else {
    copyFileSync(file, installed);
    chmodSync(installed, 0o755);
    assert.equal(digest(installed), digest(file));
  }
  assert(statSync(executable()).mode & 0o100);
}

function uninstall(phase) {
  // Both platforms distribute a self-contained file or application bundle.
  const trash = path.join(base, "Trash");
  mkdirSync(trash, { recursive: true });
  renameSync(installed, path.join(trash, phase));
  assert(!existsSync(installed));
}

function exercise(phase) {
  const destination = path.join(base, phase);
  mkdirSync(destination);
  const routes = [["png", "jpg"], ["wav", "mp3"], ["mp4", "webm"], ["docx", "pdf"], ["md", "docx"], ["pdf", "png"]];
  const inputs = path.resolve("tests/fixtures/formats");
  const hashes = routes.map(([source]) => digest(path.join(inputs, "sample." + source)));
  const fixture = { phase, version, destination, inputs, routes,
    lines: lines.map(c => c.expected), png: path.resolve(lines[0].input) };
  const env = { ...process.env, MC_PACKAGE_PROOF: JSON.stringify(fixture), LANG: "en_US.UTF-8",
    PATH: "/usr/bin:/bin:/usr/sbin:/sbin", APPIMAGE_EXTRACT_AND_RUN: "1",
    WEBKIT_DISABLE_DMABUF_RENDERER: "1", LIBGL_ALWAYS_SOFTWARE: "1" };
  for (const key of Object.keys(env)) if (/^(?:TAURI_|MULTI_CONVERTER_|GH_TOKEN|CARGO_|RUST|FFMPEG)/.test(key)) delete env[key];
  // The first launch fetches the native libraries from their publisher. Every
  // later phase must repair the reader from the installed package, offline.
  if (phase !== "clean") for (const proxy of ["http_proxy", "https_proxy", "all_proxy"]) env[proxy] = env[proxy.toUpperCase()] = "http://127.0.0.1:1";
  console.log("Testing package", phase);
  const result = spawnSync(executable(), [], { env, cwd: base, encoding: "utf8",
    timeout: 420000, killSignal: "SIGKILL", maxBuffer: 8 * 1024 * 1024 });
  const reply = result.stdout?.split(/\r?\n/).find(line => line.startsWith("MC_PACKAGE_RESULT "));
  if (!reply || result.status !== 0) console.error(result.error, result.stderr?.slice(-2500), result.stdout?.slice(-1800));
  assert(reply, "Packaged WebView produced no result");
  const report = JSON.parse(reply.slice("MC_PACKAGE_RESULT ".length));
  writeFileSync(path.join(evidence, phase + ".json"), JSON.stringify(report, null, 2));
  assert(report.passed && result.status === 0, report.error || phase);
  assert.equal(report.routes.length, routes.length);
  assert.equal(Object.keys(report.tools).length, 6);
  for (const location of Object.values(report.tools)) {
    const packageRoot = mac ? installed + "/Contents/" : "/usr/";
    const fromPackage = mac
      ? path.resolve(location).replace(/^\/private\//, "/").startsWith(packageRoot.replace(/^\/private\//, "/"))
      : location.includes(packageRoot) && !location.startsWith(packageRoot);
    assert(fromPackage,
      "engine resolved outside package: " + location);
  }
  for (const [i, route] of report.routes.entries()) {
    const file = path.resolve(destination, route.file);
    assert.equal(path.dirname(file), destination);
    assert.equal(statSync(file).size, route.outputBytes);
    assert.equal(digest(path.join(inputs, "sample." + routes[i][0])), hashes[i]);
    const magic = readFileSync(file).subarray(0, 8).toString("hex");
    const headers = { jpg: /^ffd8/, mp3: /^(494433|ff[ef])/, webm: /^1a45dfa3/, pdf: /^25504446/, docx: /^504b/, png: /^89504e47/ };
    if (route.source === "pdf") {
      // The two-page fixture exports one ZIP. Check CRCs and both PNG streams.
      assert.match(magic, /^504b0304/);
      const pages = execFileSync("unzip", ["-Z1", file], { encoding: "utf8" }).trim().split(/\r?\n/);
      assert.deepEqual(pages.sort(), ["sample-page-001.png", "sample-page-002.png"]);
      for (const page of pages) {
        const png = execFileSync("unzip", ["-p", file, page], { maxBuffer: 8 * 1024 * 1024 });
        assert.equal(png.subarray(0, 8).toString("hex"), "89504e470d0a1a0a");
        assert(png.readUInt32BE(16) > 0 && png.readUInt32BE(20) > 0);
      }
    } else {
      assert.match(magic, headers[route.targetFormat]);
      if (route.targetFormat === "docx") run("unzip", ["-tqq", file, "word/document.xml"]);
    }
  }
  console.log("Verified", report.routes.length, "exports and", report.verifiedLines, "OCR lines in", phase);
}

assert.equal(digest(previous), mac ? "f6978d93278a142c98c23a655059b77b5ed68fdc6b2408296f2df1ae8cd3421f" :
  "aa743940ed29e7426877f82b54e951681697906a5c1750dca8aee5b973093fce");
install(packageFile);
const expected = digest(executable());
exercise("clean");
const python = path.join(process.env.pythonLocation, "bin/python3");
execFileSync(python, ["scripts/import-perf/benchmark.py", executable(), mac ? "macos-aarch64" : "linux-x64"], {
  stdio: "inherit",
  env: { ...process.env, WEBKIT_DISABLE_DMABUF_RENDERER: "1", LIBGL_ALWAYS_SOFTWARE: "1",
    APPIMAGE_EXTRACT_AND_RUN: "1", LANG: "en_US.UTF-8" },
});
const worker = path.join(runtime, "mc-ocr-ensemble");
const workerHash = digest(worker);
const marker = path.join(runtime, readdirSync(runtime).find(name => name.startsWith("libonnxruntime")));
const unchanged = statSync(marker).mtimeMs;
chmodSync(worker, 0o644);
exercise("permission");
assert(statSync(worker).mode & 0o100);
const data = readFileSync(worker);
data[data.length - 1] ^= 1;
writeFileSync(worker, data);
exercise("corrupt");
assert.equal(digest(worker), workerHash);
assert.equal(statSync(marker).mtimeMs, unchanged);
renameSync(worker, path.join(base, "removed-worker"));
exercise("missing");
assert.equal(digest(worker), workerHash);
assert.equal(statSync(marker).mtimeMs, unchanged);
assert(!readdirSync(runtime, { recursive: true }).some(name => name.includes(".mc-repair-")));
uninstall("clean");
install(previous);
assert.notEqual(digest(executable()), expected);
await update(executable(), payload, bin, path.join(evidence, "updater.json"));
assert.equal(digest(executable()), expected);
exercise("upgrade");
uninstall("upgrade");
assert.equal(digest(worker), workerHash);
writeFileSync(path.join(evidence, "uninstall.json"), JSON.stringify({ removedBundle: true, userDataPreserved: true }));

checkPerformance(evidence, process.platform);
