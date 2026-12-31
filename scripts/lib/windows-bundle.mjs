import fs from "node:fs";
import os from "node:os";
import { ensembleBundle } from "./ocr-ensemble-bundle.mjs";
import path from "node:path";

// NSIS File still encounters MAX_PATH in long worktree paths. A short junction
// changes only the packaging address, not the resource bytes or installed paths.
export function bundleWindows(invoke, env) {
  const source = path.resolve("src-tauri");
  // Tauri prefixes relative keys with the checkout path without collapsing
  // parent segments. Keep the junctions beside the configuration so NSIS
  // receives the shorter path even from a deeply nested worktree.
  const alias = path.join(source, `.mc-p-${process.pid}`);
  const target = path.resolve("src-tauri/bundled-engine-profiles/windows-x64/v3");
  const nativeTarget = path.resolve("src-tauri/bundled-engine-profiles/windows-x64/native-system");
  const nativeAlias = path.join(source, `.mc-n-${process.pid}`);
  const config = path.join(os.tmpdir(), `mc-tauri-bundle-${process.pid}.json`);
  fs.symlinkSync(target, alias, "junction");
  fs.symlinkSync(nativeTarget, nativeAlias, "junction");
  try {
    fs.writeFileSync(config, JSON.stringify({ bundle: {
      createUpdaterArtifacts: Boolean(env.TAURI_SIGNING_PRIVATE_KEY?.trim()),
      resources: {
        "bundled-engine-profiles/windows-x64/v3/libreoffice/": null,
        "bundled-engine-profiles/windows-x64/native-system/ocr/": null,
        [path.relative(source, path.join(alias, "libreoffice"))]: "engines/libreoffice/compatible/",
        ...(ensembleBundle("windows-x64",env) ?? {
          [path.relative(source, path.join(nativeAlias, "ocr"))]: "ocr/native-v1/",
        }),
      },
    } }));
    return invoke(["bundle", "--bundles", "nsis", "--config", config]);
  } finally {
    if (fs.existsSync(config)) fs.unlinkSync(config);
    if (!fs.lstatSync(alias).isSymbolicLink() || path.resolve(fs.readlinkSync(alias)) !== target) throw Error("Unexpected packaging junction; refusing cleanup");
    fs.rmdirSync(alias); // Remove the junction itself; never recurse into target.
    if (!fs.lstatSync(nativeAlias).isSymbolicLink() || path.resolve(fs.readlinkSync(nativeAlias)) !== nativeTarget) throw Error("Unexpected native OCR junction; refusing cleanup");
    fs.rmdirSync(nativeAlias);
  }
}
