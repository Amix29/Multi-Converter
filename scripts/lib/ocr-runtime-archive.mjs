import { spawnSync } from "node:child_process";
import fs from "node:fs/promises";
import path from "node:path";
import process from "node:process";
import { validateMacosDeploymentTargets } from "./macos-deployment-target.mjs";

export function ocrRuntimeArchivePath(root, platform) {
  return path.join(root, "src-tauri", "ocr-resources", "runtime", `${platform}.zip`);
}

export function ocrRuntimeLibraryEnvironment(workerPath) {
  if (process.platform !== "linux") return {};
  if (path.basename(workerPath) === "mc-ocr-ensemble") return { LD_LIBRARY_PATH: undefined };
  const internal = path.join(path.dirname(workerPath), "_internal");
  return { LD_LIBRARY_PATH: [path.join(internal, "paddle", "libs"), internal].join(path.delimiter) };
}

export function hostOcrPlatform() {
  if (process.platform === "win32" && process.arch === "x64") return "windows-x64";
  if (process.platform === "darwin" && process.arch === "arm64") return "macos-aarch64";
  if (process.platform === "linux" && process.arch === "x64") return "linux-x64";
  throw new Error(`Plateforme OCR non prise en charge: ${process.platform}/${process.arch}.`);
}

export async function extractOcrRuntimeArchive(archivePath, destination, platform) {
  await fs.mkdir(destination, { recursive: true });
  if (process.platform === "win32") {
    const script = [
      "Add-Type -AssemblyName System.IO.Compression.FileSystem",
      "[System.IO.Compression.ZipFile]::ExtractToDirectory($env:MC_OCR_ZIP_SOURCE, $env:MC_OCR_ZIP_TARGET)",
    ].join("; ");
    const result = spawnSync("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", script], {
      env: { ...process.env, MC_OCR_ZIP_SOURCE: archivePath, MC_OCR_ZIP_TARGET: destination },
      stdio: "inherit",
    });
    if (result.status !== 0) throw new Error("Extraction de l’archive OCR Windows impossible.");
  } else {
    const result = spawnSync("unzip", ["-q", archivePath, "-d", destination], { stdio: "inherit" });
    if (result.status !== 0) throw new Error("Extraction de l’archive OCR impossible.");
  }
  if (platform === "macos-aarch64") {
    const config = JSON.parse(await fs.readFile(path.join(process.cwd(), "src-tauri", "tauri.macos.conf.json"), "utf8"));
    const errors = validateMacosDeploymentTargets([destination], config.bundle.macOS.minimumSystemVersion);
    if (errors.length) throw new Error(`OCR runtime exceeds its macOS target:\n${errors.slice(0, 10).join("\n")}`);
  }
  return path.join(destination, platform === "windows-x64" ? "ocr-worker.exe" : "ocr-worker");
}
