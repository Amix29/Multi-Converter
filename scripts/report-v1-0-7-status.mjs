import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";

export const evidenceHeading = "## Release Evidence";
export const requiredEvidence = [
  "Windows, macOS and Linux CI",
  "OCR quality gate on all platforms",
  "OCR repair resources reachable over HTTPS",
  "Windows clean installation",
  "Windows upgrade from V1.0.6",
  "macOS DMG Build",
  "Manual clean-Mac DMG check",
  "Linux AppImage Build",
  "Manual Linux AppImage launch",
  "npm run test:secret-leaks",
  "npm run test:production-config",
  "Release notes reviewed",
];

// Evidence lines look like "- macOS DMG Build: success (run 123)" or "- ...: pending (reason)".
export function readReleaseEvidence(markdown) {
  const parts = markdown.replace(/\r\n/g, "\n").split(`\n${evidenceHeading}\n`);
  if (parts.length !== 2) throw new Error(`Expected exactly one "${evidenceHeading}" section, found ${parts.length - 1}.`);
  const lines = parts[1].split(/\n## /)[0].split("\n");
  return requiredEvidence.map(name => {
    const matches = lines.filter(line => line.startsWith(`- ${name}: `));
    if (matches.length !== 1) throw new Error(`Expected exactly one evidence line for "${name}", found ${matches.length}.`);
    const value = matches[0].slice(name.length + 4).trim();
    const [, state, detail] = /^(success|pending|failed) \((.+)\)$/.exec(value) ?? [];
    if (!state) throw new Error(`Evidence for "${name}" must be success, pending or failed, followed by details in parentheses.`);
    return { name, state, detail };
  });
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  const args = process.argv.slice(2);
  const unknown = args.filter(arg => arg !== "--require-ready");
  if (unknown.length) throw new Error(`Unknown option: ${unknown.join(", ")}`);
  const { version } = JSON.parse(fs.readFileSync("package.json", "utf8"));
  if (version !== "1.0.7") throw new Error(`This readiness report covers 1.0.7, not ${version}.`);
  const evidence = readReleaseEvidence(fs.readFileSync("docs/V1_0_7_VALIDATION.md", "utf8"));
  const missing = evidence.filter(({ state }) => state !== "success");
  for (const { name, state, detail } of evidence) console.log(`${state.padEnd(7)}  ${name}: ${detail}`);
  console.log(missing.length ? `V1.0.7 is not ready: ${missing.length} of ${evidence.length} checks remain.` : "V1.0.7 is ready for publication.");
  if (missing.length && args.includes("--require-ready")) process.exitCode = 1;
}
