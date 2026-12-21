import { renderCatalog } from "./lib/render-catalog.mjs";
import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";

const check = process.argv.includes("--check");
const manifest = "tools/format-catalog/Cargo.toml";
const cargo = command => execFileSync("cargo", [command, "--quiet", "--locked", "--manifest-path", manifest],
  { encoding: "utf8", stdio: ["ignore", "pipe", "inherit"], maxBuffer: 8 * 1024 * 1024 });
if (check) process.stdout.write(cargo("test"));
const file = "catalog/formats.json";
const readme = "README.md";
const { json, markdown, counts, total, formats } = renderCatalog(
  JSON.parse(cargo("run")), readFileSync(readme, "utf8")
);
for (const [path, content] of [[file, json], [readme, markdown]]) {
  let current;
  try { current = readFileSync(path, "utf8"); } catch (e) { if (e.code !== "ENOENT") throw e; }
  if (current?.replaceAll("\r\n", "\n") === content.replaceAll("\r\n", "\n")) continue;
  if (check) throw new Error(path + " is stale. Run npm run catalog:generate and commit both outputs.");
  writeFileSync(path, content);
}
console.log(formats.length, "formats,", total, "extensions", counts);

if (check) {
  execFileSync(process.platform === "win32" ? "python" : "python3",
    ["-B", "tools/format-tests/check_catalog.py"], { stdio: "inherit" });
}
