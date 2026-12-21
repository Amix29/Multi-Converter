import { restoreRenderer } from "./lib/pdfium-renderer.mjs";
import fs from "node:fs/promises";
import { createHash } from "node:crypto";
import path from "node:path";
import { spawnSync } from "node:child_process";
import process from "node:process";
import {
  downloadIfMissingVerified,
  publicSourceLabel,
  sha256File,
} from "./lib/download-integrity.mjs";
import { validatePdfiumLock } from "./lib/pdfium-package.mjs";

const root = process.cwd();
const downloads = path.join(root, "engine-sources", ".downloads");
const extracts = path.join(root, "engine-sources", ".extracts");
const sourceDir = path.join(root, "engine-sources", "windows-x64", "pdfium");
const wrapperSource = path.join(root, "tools", "pdfium-render-wrapper");
const provenancePath = path.join(root, "tools", "pdfium-windows-x64.lock.json");
const wrapperBuild = "C:\\multi-converter-pdfium-render-build";
const userAgent = { "User-Agent": "Multi-Converter-Packager" };

const provenance = JSON.parse(await fs.readFile(provenancePath, "utf8"));
validatePdfiumLock(provenance);
if (process.platform !== "win32" || process.arch !== "x64") throw new Error("La preparation PDFium Phase 7 exige Windows x64.");

await fs.mkdir(downloads, { recursive: true });
await fs.mkdir(extracts, { recursive: true });

const archive = path.join(downloads, provenance.upstream.archiveName);
await downloadIfMissingVerified(
  provenance.upstream.archiveUrl,
  archive,
  provenance.upstream.archiveSha256,
  userAgent,
);
await assertExactFile(archive, provenance.upstream.archiveSizeBytes, provenance.upstream.archiveSha256, "archive PDFium");

const extractDir = path.join(extracts, "pdfium");
rejectUnsafeArchiveEntries(listArchive(archive));
await extractTgz(archive, extractDir);

const dll = path.join(extractDir, "bin", "pdfium.dll");
await assertFile(dll, "pdfium.dll absent du paquet PDFium.");
await assertExactFile(dll, provenance.upstream.librarySizeBytes, provenance.upstream.librarySha256, "pdfium.dll");

await assertWrapperManifest(provenance.wrapper);
await assertCanonicalTextHash(path.join(wrapperSource, "Cargo.lock"), provenance.wrapper.cargoLockSha256, "Cargo.lock PDFium");
// Release CI must reproduce the binary. Local MSVC installations may link a different CRT.
const fromSource = process.argv.includes("--from-source")
  || (process.env.GITHUB_ACTIONS === "true" && !process.argv.includes("--locked-renderer"));
const wrapperExecutable = fromSource
  ? await compileRenderer()
  : await restoreRenderer(downloads, provenance.wrapper);
await assertExactFile(wrapperExecutable, provenance.wrapper.binarySizeBytes, provenance.wrapper.binarySha256, "wrapper PDFium");

await fs.rm(sourceDir, { recursive: true, force: true });
await fs.mkdir(path.join(sourceDir, "bin"), { recursive: true });
await fs.mkdir(path.join(sourceDir, "licenses"), { recursive: true });
await fs.copyFile(dll, path.join(sourceDir, "bin", "pdfium.dll"));
await fs.copyFile(
  wrapperExecutable,
  path.join(sourceDir, "bin", "pdfium-render-x86_64-pc-windows-msvc.exe"),
);

await copyIfExists(path.join(extractDir, "LICENSE"), path.join(sourceDir, "licenses", "LICENSE.txt"));
await fs.cp(path.join(extractDir, "licenses"), path.join(sourceDir, "licenses", "pdfium-third-party"), {
  recursive: true,
  force: true,
});
await copyCargoPackageLicense(
  "pdfium-render",
  provenance.wrapper.pdfiumRenderCrateVersion,
  "LICENSE.md",
  "pdfium-render-LICENSE.md",
);
await copyCargoPackageLicense(
  "lopdf",
  provenance.wrapper.lopdfCrateVersion,
  "LICENSE",
  "lopdf-LICENSE.txt",
);
await fs.writeFile(
  path.join(sourceDir, "licenses", "THIRD_PARTY_NOTICES.txt"),
  [
    "PDFium Windows x64 package",
    `Source: ${publicSourceLabel(provenance.upstream.archiveUrl)}`,
    `Release: PDFium ${provenance.upstream.version} (${provenance.upstream.releaseTag})`,
    `Archive SHA-256: ${provenance.upstream.archiveSha256}`,
    `pdfium.dll SHA-256: ${provenance.upstream.librarySha256}`,
    "",
    "PDFium is distributed by bblanchon/pdfium-binaries from Chromium PDFium sources.",
    "The extracted package includes third-party notices under licenses/pdfium-third-party/.",
    "",
    "Wrapper: Multi-Converter pdfium-render, built with the Rust pdfium-render and lopdf crates.",
    "Wrapper license: AGPL-3.0-or-later for Multi-Converter code; pdfium-render keeps its MIT OR Apache-2.0 license and lopdf keeps its MIT license.",
    "",
  ].join("\n"),
  "utf8",
);

console.log(`PDFium ${provenance.upstream.version} ready from locked provenance.`);

async function compileRenderer() {
  assertDedicatedBuildRoot(wrapperBuild);
  await fs.rm(wrapperBuild, { recursive: true, force: true });
  await fs.cp(wrapperSource, wrapperBuild, { recursive: true, force: true });
  await normalizeWrapperTextFiles(wrapperBuild);
  if (!(await fileExists(path.join(wrapperBuild, "Cargo.lock")))) {
    throw new Error("Le wrapper PDFium doit fournir un Cargo.lock versionne.");
  }
  await assertCanonicalTextHash(path.join(wrapperBuild, "Cargo.lock"), provenance.wrapper.cargoLockSha256, "Cargo.lock PDFium");
  assertRustToolchain(provenance.wrapper.buildRustVersion);
  const linker = rustLldPath(provenance.wrapper);
  const build = spawnSync("cargo", [
    "build",
    "--manifest-path",
    path.join(wrapperBuild, "Cargo.toml"),
    "--release",
    "--locked",
    "--target",
    provenance.wrapper.target,
  ], {
    cwd: root,
    env: reproducibleCargoEnvironment(provenance, linker),
    stdio: "inherit",
  });
  if (build.status !== 0) process.exit(build.status ?? 1);
  const executable = path.join(wrapperBuild, "target", provenance.wrapper.target, "release", "pdfium-render.exe");
  await normalizePeDebugIdentity(executable, provenance);
  return executable;
}

async function extractTgz(archivePath, destination) {
  await fs.rm(destination, { recursive: true, force: true });
  await fs.mkdir(destination, { recursive: true });
  const result = spawnSync("tar", ["-xzf", archivePath, "-C", destination], { stdio: "inherit" });
  if (result.status !== 0) throw new Error(`Extraction PDFium impossible : ${archivePath}`);
}

async function assertFile(filePath, message) {
  const stat = await fs.stat(filePath).catch(() => null);
  if (!stat?.isFile()) throw new Error(message);
}

async function assertExactFile(filePath, expectedBytes, expectedSha256, label) {
  const stat = await fs.stat(filePath);
  if (stat.size !== expectedBytes) throw new Error(`${label}: taille inattendue (${stat.size}, attendu ${expectedBytes}).`);
  const actual = await sha256File(filePath);
  if (actual !== expectedSha256) throw new Error(`${label}: SHA-256 inattendu (${actual}).`);
}

async function assertCanonicalTextHash(filePath, expectedSha256, label) {
  const canonical = (await fs.readFile(filePath, "utf8")).replace(/\r\n?/g, "\n");
  const actual = createHash("sha256").update(canonical, "utf8").digest("hex");
  if (actual !== expectedSha256) throw new Error(`${label}: SHA-256 inattendu (${actual}).`);
}

async function normalizePeDebugIdentity(filePath, lock) {
  const executable = await fs.readFile(filePath);
  const peOffset = executable.readUInt32LE(0x3c);
  if (executable.toString("ascii", peOffset, peOffset + 4) !== "PE\0\0") throw new Error("Wrapper PDFium PE invalide.");
  const optionalHeader = peOffset + 24;
  const optionalSize = executable.readUInt16LE(peOffset + 20);
  const sectionsOffset = optionalHeader + optionalSize;
  const sectionCount = executable.readUInt16LE(peOffset + 6);
  const debugRva = executable.readUInt32LE(optionalHeader + 112 + 6 * 8);
  const debugSize = executable.readUInt32LE(optionalHeader + 112 + 6 * 8 + 4);
  const debugOffset = rvaToFileOffset(executable, sectionsOffset, sectionCount, debugRva);
  if (debugSize === 0 || debugSize % 28 !== 0) throw new Error("Repertoire de debogage PDFium invalide.");
  const identity = createHash("sha256")
    .update(`${lock.wrapper.version}\0${lock.wrapper.buildRustVersion}\0${lock.wrapper.cargoLockSha256}`, "utf8")
    .digest()
    .subarray(0, 16);
  let normalized = 0;
  for (let offset = debugOffset; offset < debugOffset + debugSize; offset += 28) {
    if (executable.readUInt32LE(offset + 12) !== 2) continue;
    const dataSize = executable.readUInt32LE(offset + 16);
    const dataOffset = executable.readUInt32LE(offset + 24);
    if (dataSize < 24 || executable.toString("ascii", dataOffset, dataOffset + 4) !== "RSDS") {
      throw new Error("Identifiant CodeView PDFium invalide.");
    }
    identity.copy(executable, dataOffset + 4);
    normalized += 1;
  }
  if (normalized !== 1) throw new Error(`Nombre d'identifiants CodeView PDFium inattendu: ${normalized}.`);
  await fs.writeFile(filePath, executable);
}

async function normalizeWrapperTextFiles(directory) {
  for (const entry of await fs.readdir(directory, { withFileTypes: true })) {
    const entryPath = path.join(directory, entry.name);
    if (entry.isDirectory()) {
      if (entry.name !== "target") await normalizeWrapperTextFiles(entryPath);
      continue;
    }
    if (!entry.isFile() || !(/\.rs$/i.test(entry.name) || /^(Cargo\.toml|Cargo\.lock)$/i.test(entry.name))) continue;
    const original = await fs.readFile(entryPath, "utf8");
    const canonical = original.replace(/\r\n?/g, "\n");
    if (canonical !== original) await fs.writeFile(entryPath, canonical, "utf8");
  }
}

function rvaToFileOffset(executable, sectionsOffset, sectionCount, rva) {
  for (let index = 0; index < sectionCount; index += 1) {
    const section = sectionsOffset + index * 40;
    const virtualSize = executable.readUInt32LE(section + 8);
    const virtualAddress = executable.readUInt32LE(section + 12);
    const rawSize = executable.readUInt32LE(section + 16);
    const rawOffset = executable.readUInt32LE(section + 20);
    if (rva >= virtualAddress && rva < virtualAddress + Math.max(virtualSize, rawSize)) {
      return rawOffset + rva - virtualAddress;
    }
  }
  throw new Error(`RVA PDFium hors sections: ${rva}.`);
}

async function assertWrapperManifest(wrapper) {
  const manifest = await fs.readFile(path.join(wrapperSource, "Cargo.toml"), "utf8");
  if (!manifest.includes(`version = "${wrapper.version}"`)) throw new Error("Version du wrapper PDFium non conforme au verrou.");
  if (!manifest.includes(`rust-version = "${wrapper.minimumRustVersion}"`)) throw new Error("Version Rust minimale du wrapper non conforme au verrou.");
  if (!manifest.includes(`license = "${wrapper.license}"`)) throw new Error("Licence du wrapper PDFium non conforme au verrou.");
  if (!manifest.includes(`pdfium-render = "=${wrapper.pdfiumRenderCrateVersion}"`)) throw new Error("Version de pdfium-render non conforme au verrou.");
  if (!manifest.includes(`lopdf = "=${wrapper.lopdfCrateVersion}"`)) throw new Error("Version de lopdf non conforme au verrou.");
}

function listArchive(archivePath) {
  const result = spawnSync("tar", ["-tf", archivePath], { encoding: "utf8", windowsHide: true });
  if (result.status !== 0) throw new Error(`Archive PDFium illisible: ${result.stderr || archivePath}`);
  return result.stdout.split(/\r?\n/).filter(Boolean);
}

function rejectUnsafeArchiveEntries(entries) {
  if (!entries.length) throw new Error("Archive PDFium vide.");
  const seen = new Set();
  for (const entry of entries) {
    const normalized = entry.replaceAll("\\", "/").replace(/^\.\//, "");
    const parts = normalized.split("/").filter(Boolean);
    if (!normalized || normalized.startsWith("/") || /^[A-Za-z]:/.test(normalized) || parts.includes("..")) {
      throw new Error(`Entree PDFium dangereuse refusee: ${entry}`);
    }
    const key = normalized.toLowerCase();
    if (seen.has(key)) throw new Error(`Entree PDFium dupliquee refusee: ${entry}`);
    seen.add(key);
  }
}

async function fileExists(filePath) {
  return Boolean((await fs.stat(filePath).catch(() => null))?.isFile());
}

function assertRustToolchain(expected) {
  const result = spawnSync("rustc", ["--version"], { encoding: "utf8", windowsHide: true });
  if (result.status !== 0) throw new Error(`rustc indisponible: ${result.stderr || result.stdout}`);
  const actual = result.stdout.trim().split(/\s+/)[1];
  if (actual !== expected) throw new Error(`Toolchain Rust PDFium ${actual}, attendu ${expected}.`);
}

function assertDedicatedBuildRoot(buildRoot) {
  const parsed = path.parse(buildRoot);
  if (path.dirname(buildRoot) !== parsed.root || path.basename(buildRoot) !== "multi-converter-pdfium-render-build") {
    throw new Error(`Dossier de build PDFium non sur: ${buildRoot}`);
  }
}

function rustLldPath(wrapper) {
  if (wrapper.linker !== "rust-lld") throw new Error(`Linker PDFium non pris en charge : ${wrapper.linker}.`);
  const result = spawnSync("rustc", ["--print", "sysroot"], { encoding: "utf8", windowsHide: true });
  if (result.status !== 0) throw new Error(`Sysroot Rust indisponible: ${result.stderr || result.stdout}`);
  return path.join(result.stdout.trim(), "lib", "rustlib", wrapper.target, "bin", "rust-lld.exe");
}

function reproducibleCargoEnvironment(lock, linker) {
  const { RUSTFLAGS: _rustFlags, CARGO_ENCODED_RUSTFLAGS: _encodedFlags, ...cleanEnvironment } = process.env;
  const cargoHome = process.env.CARGO_HOME ?? path.join(process.env.USERPROFILE ?? root, ".cargo");
  const sourceDateEpoch = Math.floor(new Date(lock.package.deterministicTimestamp).valueOf() / 1000);
  const flags = [
    "-Clink-arg=/build-id:no",
    "-Clink-arg=/threads:1",
    `-Clink-arg=/timestamp:${sourceDateEpoch}`,
    `--remap-path-prefix=${wrapperBuild}=C:/multi-converter/pdfium-wrapper`,
    `--remap-path-prefix=${cargoHome}=C:/cargo`,
  ];
  return {
    ...cleanEnvironment,
    CARGO_ENCODED_RUSTFLAGS: flags.join("\u001f"),
    CARGO_INCREMENTAL: "0",
    CARGO_PROFILE_RELEASE_CODEGEN_UNITS: "1",
    CARGO_TARGET_X86_64_PC_WINDOWS_MSVC_LINKER: linker,
    SOURCE_DATE_EPOCH: String(sourceDateEpoch),
  };
}

async function copyIfExists(source, target) {
  await assertFile(source, `Fichier requis absent : ${source}`);
  await fs.copyFile(source, target);
}

async function copyCargoPackageLicense(packageName, packageVersion, licenseName, outputName) {
  const metadata = spawnSync(
    "cargo",
    ["metadata", "--manifest-path", path.join(fromSource ? wrapperBuild : wrapperSource, "Cargo.toml"), "--locked", "--format-version", "1"],
    { cwd: root, encoding: "utf8", windowsHide: true },
  );
  if (metadata.status !== 0) {
    throw new Error(`Metadonnees Cargo indisponibles pour ${packageName}: ${metadata.stderr || metadata.stdout}`);
  }
  const packages = JSON.parse(metadata.stdout).packages;
  const selected = packages.find((entry) => entry.name === packageName && entry.version === packageVersion);
  if (!selected) throw new Error(`Paquet Cargo verrouille absent: ${packageName} ${packageVersion}.`);
  await copyIfExists(
    path.join(path.dirname(selected.manifest_path), licenseName),
    path.join(sourceDir, "licenses", outputName),
  );
}
