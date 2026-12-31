// Resource keys are JSON merge-patch entries. Null removes the legacy
// runtime before the bundler enumerates files, including its Windows alias.
import assert from "node:assert/strict";
import { existsSync } from "node:fs";

export function developmentMarker() {
  const target = { "win32-x64":"windows-x64", "darwin-arm64":"macos-aarch64", "linux-x64":"linux-x64" }[process.platform + "-" + process.arch];
  return target && existsSync(new URL("../../.local-only/ocr-ensemble/"+target+"/development.json",import.meta.url)) ? "1" : "0";
}

export function ensembleBundle(target, env) {
  const sha=env.MULTI_CONVERTER_OCR_ENSEMBLE_RELEASE;
  if(sha===undefined) return null;
  assert.match(sha,/^[a-f0-9]{64}$/,"Pin the checked release descriptor");
  assert.ok(["windows-x64","macos-aarch64","linux-x64"].includes(target));
  return {
    ...(target==="windows-x64" ? {
      "bundled-engine-profiles/windows-x64/native-system/ocr/":null,
      "ocr-resources/licenses/":null,
      "ocr-resources/README.md":null,
    } : { "ocr-resources/":null }),
    ["bundled-engine-profiles/"+target+"/ensemble/"]:"ocr/ensemble/",
  };
}

// A checkout without the historical Windows OCR folder must still start the app.
export function developmentBundle(platform, exists=existsSync) {
  const folder="bundled-engine-profiles/windows-x64/native-system/ocr/";
  if(platform!=="win32" || exists(new URL("../../src-tauri/"+folder,import.meta.url))) return null;
  return {[folder]:null};
}

// The installer helper must list the files this package really installs.
export function windowsPackageResources(base, platform, env) {
  return Object.fromEntries(Object.entries({
    ...base, ...platform, ...ensembleBundle("windows-x64",env),
  }).filter(([,target])=>target!==null));
}
