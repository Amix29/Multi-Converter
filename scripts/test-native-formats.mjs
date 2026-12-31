import { spawnSync } from "node:child_process";

const python = process.platform === "win32" ? "python" : "python3";
const args = process.argv.slice(2);
const script = args[0] === "--large-pdf-only" ? "verify_large_pdf.py" : "run.py";
if (script === "verify_large_pdf.py") args.shift();
const result = spawnSync(python, ["-B", "tools/format-tests/" + script, ...args], {
  stdio: "inherit",
  windowsHide: true,
  env: { ...process.env, PYTHONUTF8: "1" },
});
if (result.error) console.error(result.error.message);
process.exitCode = result.status ?? 1;
