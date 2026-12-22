import { spawnSync } from "node:child_process";
import path from "node:path";
import { readFileSync } from "node:fs";
import { excludedImageMath } from "./lib/ocr-module-policy.mjs";

const failures = [];
for (const platform of ["windows-x64", "macos-aarch64", "linux-x64"]) {
  const lock = path.join("tools", "ocr-runtime", "requirements-" + platform + ".lock.txt");
  const result = spawnSync("uvx", [
    "--from", "pip-audit==2.10.1", "pip-audit", "-r", lock,
    "--require-hashes", "--no-deps", "--disable-pip", "--format", "json",
  ], { encoding: "utf8", stdio: ["ignore", "pipe", "inherit"], windowsHide: true });
  if (result.error || ![0, 1].includes(result.status)) throw result.error ?? Error("Audit failed " + lock);
  const { dependencies } = JSON.parse(result.stdout);
  const pinned = readFileSync(lock, "utf8").match(/^[\w.-]+==/gm);
  if (!pinned?.length || dependencies.length !== pinned.length) throw Error("Incomplete audit " + lock);
  let count = 0;
  for (const dep of dependencies) {
    if (dep.skip_reason || !Array.isArray(dep.vulns)) throw Error("Unaudited dependency " + dep.name);
    for (const advisory of dep.vulns) {
      count++;
      const detail = [platform, dep.name, dep.version, advisory.id].join(" ");
      if (excludedImageMath(dep, advisory)) {
        console.warn("::warning::" + detail + " in Python build lock. ImageMath excluded and checked at packaging.");
      } else {
        failures.push(detail + " fixes: " + advisory.fix_versions);
      }
    }
  }
  if (result.status !== Number(count > 0)) throw Error("Inconsistent audit " + lock);
}
if (failures.length) throw Error(failures.join("\n"));
console.log("Checked all three OCR locks for blocking advisories.");
