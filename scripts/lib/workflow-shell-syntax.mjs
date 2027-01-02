import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

// Returns the block scripts that Bash runs. Jobs on Windows use PowerShell unless a step says otherwise.
export function bashScripts(workflow) {
  const scripts = [];
  for (const job of workflow.replace(/\r\n/g, "\n").split(/\n(?= {2}[\w-]+:\n)/)) {
    const windows = /^ {4}runs-on: windows/m.test(job);
    for (const step of job.split(/\n(?= {6}- )/).slice(1)) {
      const shell = /^ {6}(?:- | {2})shell: (\S+)/m.exec(step)?.[1] ?? (windows ? "pwsh" : "bash");
      const block = /^ {6}(?:- | {2})run: \|[+-]?\n((?: {10}.*\n?|\s*\n)+)/m.exec(step)?.[1];
      if (shell === "bash" && block) scripts.push(block.replace(/^ {10}/gm, "").replace(/\$\{\{[\s\S]*?\}\}/g, "X"));
    }
  }
  return scripts;
}

export function assertWorkflowShellSyntax(root) {
  const check = script => spawnSync("bash", ["-n"], { input: script, encoding: "utf8" });
  // On Windows "bash" can be the WSL launcher, which fails even on a valid script.
  if (process.platform === "win32" && check("true\n").status !== 0) return;
  assert.notEqual(check("if true; then\n  true\nfi\nfi\n").status, 0, "the syntax check must reject a stray fi");
  const directory = path.join(root, ".github", "workflows");
  let count = 0;
  for (const file of fs.readdirSync(directory).filter(name => /\.ya?ml$/.test(name))) {
    for (const script of bashScripts(fs.readFileSync(path.join(directory, file), "utf8"))) {
      const result = check(script);
      assert.equal(result.status, 0, `${file} has an invalid Bash step: ${result.stderr}\n${script}`);
      count += 1;
    }
  }
  assert.ok(count > 50, `only ${count} Bash steps were found in the workflows`);
}
