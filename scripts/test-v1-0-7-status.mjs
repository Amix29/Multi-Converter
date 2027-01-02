import assert from "node:assert/strict";
import fs from "node:fs";
import { evidenceHeading, readReleaseEvidence, requiredEvidence } from "./report-v1-0-7-status.mjs";

const lines = requiredEvidence.map(name => `- ${name}: success (run 1)`);
const document = body => `# Title\n\n${evidenceHeading}\n\n${body.join("\n")}\n\n## Next\n\n- ${requiredEvidence[0]}: failed (other section)\n`;
const states = markdown => readReleaseEvidence(markdown).map(({ state }) => state);

assert.deepEqual(states(document(lines)), requiredEvidence.map(() => "success"));
assert.deepEqual(states(document(lines).replace(/\n/g, "\r\n")), requiredEvidence.map(() => "success"));
for (const state of ["pending", "failed"]) {
  assert.equal(states(document([lines[0].replace("success", state), ...lines.slice(1)]))[0], state);
}
assert.throws(() => readReleaseEvidence(document(lines.slice(1))), /exactly one evidence line/);
assert.throws(() => readReleaseEvidence(document([...lines, lines[0]])), /exactly one evidence line/);
for (const value of ["success", "done (run 1)", "success ()", "not success (run 1)"]) {
  assert.throws(() => readReleaseEvidence(document([`- ${requiredEvidence[0]}: ${value}`, ...lines.slice(1)])), /must be success, pending or failed/);
}
assert.throws(() => readReleaseEvidence("# Title\n"), /exactly one/);
assert.equal(readReleaseEvidence(fs.readFileSync("docs/V1_0_7_VALIDATION.md", "utf8")).length, requiredEvidence.length);

console.log("V1.0.7 status tests passed.");
