import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { updateStack } from "./readme-stack.mjs";
import { execFileSync } from "node:child_process";
import { gzipSync } from "node:zlib";
import { decodeRegistry, refreshPR } from "./refresh-stack-pr.mjs";

const read = path => readFileSync(path, "utf8");
const doc = read("README.md");
const changed = path => {
  if (path === "package-lock.json") {
    const lock = JSON.parse(read(path));
    lock.packages["node_modules/svelte"].version = "99.1.2";
    return JSON.stringify(lock);
  }
  if (path === "src-tauri/Cargo.lock") {
    return read(path).replace(/(name = "tauri"\s+version = ")[^"]+/, "$199.2.3");
  }
  return read(path);
};

test("updates only version cells and preserves other blocks and line endings", () => {
  for (const eol of ["\n", "\r\n"]) {
    const source = doc.replace(/\r?\n/g, eol);
    const expected = source.replace(/Svelte \| \x60[\d.]+\x60/, "Svelte | \x6099.1.2\x60")
      .replace(/Tauri \| \x60[\d.]+\x60/, "Tauri | \x6099.2.3\x60");
    const result = updateStack(source, changed);
    assert.equal(result, expected);
    assert.equal(updateStack(result, changed), result);
  }
});

test("rejects malformed markers, invalid versions and inconsistent binaries", () => {
  assert.throws(() => updateStack(doc + "<!-- stack:end -->"), /markers/);
  assert.throws(() => updateStack(doc.replace("<!-- stack:start -->", "")), /markers/);
  assert.throws(() => updateStack(doc, p => changed(p).replace("99.1.2", "1.2.3|bad")), /invalid version/);
  assert.throws(() => updateStack(doc, p => {
    if (p !== "tools/engine-packages.macos.config.json") return read(p);
    const file = JSON.parse(read(p));
    file.engines.find(e => e.engineId === "ffmpeg").version = "99.0.0";
    return JSON.stringify(file);
  }), /inconsistent ffmpeg/);
});

const data = execFileSync("cargo", ["run", "--quiet", "--locked", "--manifest-path", "tools/format-catalog/Cargo.toml"]);
const registry = decodeRegistry(gzipSync(data).toString("base64"));
const repo = { full_name: "owner/project" }, bot = { login: "dependabot[bot]" };
const run = { event: "pull_request", actor: bot, head_repository: repo,
  head_branch: "dependabot/npm_and_yarn/svelte-99.1.2", head_sha: "a".repeat(40) };
const pr = { user: bot, base: {repo, ref: "main"}, head: {repo, ref: run.head_branch, sha: run.head_sha} };

test("only updates the README of a matching Dependabot PR at its exact head", () => {
  const writes = [];
  function request(path, body) {
    if (path.includes("/pulls?")) return [pr];
    if (path === "graphql") {
      writes.push(body.variables.input);
      return { data: { createCommitOnBranch: { commit: {oid: "ok"} } } };
    }
    const file = path.split("/contents/")[1].split("?")[0];
    assert(path.endsWith("?ref=" + run.head_sha));
    return {path:file, type:"file", encoding:"base64", content:Buffer.from(changed(file)).toString("base64")};
  }
  refreshPR(run, repo.full_name, registry, request);
  assert.equal(writes.length, 1);
  assert.equal(writes[0].expectedHeadOid, run.head_sha);
  assert.equal(writes[0].branch.branchName, run.head_branch);
  assert.deepEqual(writes[0].fileChanges, {additions:[{
    path:"README.md", contents:Buffer.from(updateStack(doc, changed)).toString("base64")
  }]});
});

test("no writes for forks, other authors, moved branches or current docs", () => {
  for (const change of [{actor:{}}, {head_repository:{}}, {head_branch:"main"}, {event:"push"}]) {
    refreshPR({...run,...change}, repo.full_name, registry, () => assert.fail("unexpected request"));
  }
  for (const candidate of [{...pr, user:{}}, {...pr, head:{...pr.head,sha:"b".repeat(40)}}, pr]) {
    refreshPR(run, repo.full_name, registry, path => {
      if (path.includes("/pulls?")) return [candidate];
      assert.notEqual(path, "graphql");
      assert.equal(candidate, pr);
      const file = path.split("/contents/")[1].split("?")[0];
      return {path:file, type:"file", encoding:"base64", content:Buffer.from(read(file)).toString("base64")};
    });
  }
});

test("all three platform gates check the README before npm ci", () => {
  const build = read(".github/workflows/build.yml");
  for (const job of ["quality-gate", "macos-code-check", "linux-code-check"]) {
    const steps = build.split("  " + job + ":")[1].split(/\n  [\w-]+:/)[0];
    const gate = steps.indexOf("npm run stack:check");
    assert(gate >= 0 && gate < steps.indexOf("npm ci"), job);
  }
  const scripts = JSON.parse(read("package.json")).scripts;
  assert.match(scripts["pretauri:dev"], /catalog:generate/);
  assert.match(scripts["catalog:generate"], /stack:generate/);
  assert.match(scripts.dependencies, /readme-stack\.mjs --local/);
  const workflow = read(".github/workflows/refresh-stack.yml");
  assert.match(workflow, /ref: \$\{\{ github.sha \}\}/);
  assert.match(workflow, /persist-credentials: false/);
  assert.doesNotMatch(workflow, /run: npm|pull_request_target/);
  const [reader, writer] = workflow.split("\n  refresh:");
  assert.match(reader, /contents: read/);
  assert.match(reader, /ref: \$\{\{ github.event.workflow_run.head_sha \}\}/);
  assert.doesNotMatch(reader, /contents: write|secrets\.|GH_TOKEN/);
  assert.match(writer, /needs: registry/);
  assert.match(writer, /contents: write/);
  assert.match(writer, /ref: \$\{\{ github.sha \}\}/);
  assert.doesNotMatch(writer, /cargo run|workflow_run.head_sha|run: \|/);
  assert.equal(writer.match(/- run:/g)?.length, 1);
});

test("team PRs combine updates into one commit, then converge", () => {
  const branch = "codex/test";
  const member = { login: "maintainer" };
  const event = { ...run, actor: member, head_branch: branch };
  const teamPR = { ...pr, user: member, head: { ...pr.head, ref: branch } };
  for (const [dependencies, formats] of [[true, true], [true, false], [false, true], [false, false], [false, "route"]]) {
    const snapshot = structuredClone(registry);
    if (formats === "route") {
      const first = snapshot.find(f => f.routes.length);
      const target = first.routes[0].target;
      for (const route of first.routes.filter(r => r.target === target)) route.engines = ["example-engine"];
    } else if (formats) snapshot[0].extensions.push("examplealias");
    const writes = [], files = new Map();
    function request(path, body) {
      if (path.includes("/pulls?")) return [teamPR];
      if (path === "graphql") {
        const input = body.variables.input;
        assert.equal(input.branch.branchName, branch);
        assert.equal(input.expectedHeadOid, event.head_sha);
        writes.push(input.fileChanges.additions.map(f => f.path));
        for (const f of input.fileChanges.additions)
          files.set(f.path, Buffer.from(f.contents, "base64").toString("utf8"));
        return { data: { createCommitOnBranch: { commit: {oid: "ok"} } } };
      }
      const file = path.split("/contents/")[1].split("?")[0];
      const text = files.get(file) ?? (dependencies ? changed(file) : read(file));
      return {path:file, type:"file", encoding:"base64", content:Buffer.from(text).toString("base64")};
    }
    refreshPR(event, repo.full_name, snapshot, request);
    refreshPR(event, repo.full_name, snapshot, request);
    if (formats === "route") {
      assert.deepEqual(writes, [["catalog/formats.json"]]);
      assert.match(files.get("catalog/formats.json"), /example-engine/);
      continue;
    }
    assert.deepEqual(writes, formats ? [["README.md", "catalog/formats.json"]] : dependencies ? [["README.md"]] : []);
    if (dependencies) assert.match(files.get("README.md"), /99\.1\.2/);
    if (formats) {
      assert.match(files.get("README.md"), /examplealias/);
      assert(JSON.parse(files.get("catalog/formats.json")).formats[0].extensions.includes("examplealias"));
    }
  }
});

test("rejects unsafe output, stale team heads and non-main targets", () => {
  assert.throws(() => decodeRegistry(""), /Missing/);
  assert.throws(() => decodeRegistry("a".repeat(100000)), /oversized/);
  const event = { ...run, head_branch: "codex/test", actor: {login:"maintainer"} };
  const head = { ...pr.head, ref: event.head_branch };
  for (const candidate of [{...pr,head,base:{repo,ref:"other"}}, {...pr,head:{...head,sha:"c".repeat(40)}}]) {
    refreshPR(event, repo.full_name, registry, path => {
      assert(path.includes("/pulls?"));
      return [candidate];
    });
  }
  const bad = structuredClone(registry);
  bad[0].extensions.push("bad|cell");
  assert.throws(() => refreshPR(event, repo.full_name, bad, path => {
    if (path.includes("/pulls?")) return [{...pr,head}];
    assert(path.includes("/contents/README.md?"));
    return {path:"README.md", type:"file", encoding:"base64", content:Buffer.from(doc).toString("base64")};
  }), /Invalid extension/);
});
