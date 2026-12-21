import { readFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { gunzipSync } from "node:zlib";
import { renderCatalog } from "./lib/render-catalog.mjs";
import { updateStack } from "./readme-stack.mjs";

const bot = "dependabot[bot]";
const api = (path, body) => JSON.parse(execFileSync("gh",
  ["api", path, ...(body ? ["--input", "-"] : [])],
  { encoding: "utf8", input: body && JSON.stringify(body), maxBuffer: 3 * 1024 * 1024 }));

export function decodeRegistry(encoded) {
  if (!encoded || encoded.length >= 100000) throw Error("Missing or oversized format registry");
  return JSON.parse(gunzipSync(Buffer.from(encoded, "base64"), { maxOutputLength: 2 * 1024 * 1024 }));
}

export function refreshPR(run, repo, registry, request = api) {
  const branch = run.head_branch, sha = run.head_sha;
  const team = branch === "codex/test";
  const automatic = run.actor?.login === bot && /^dependabot\/[\w./+-]+$/.test(branch);
  if (run.event !== "pull_request" || run.head_repository?.full_name !== repo ||
      !(team || automatic) || !/^[a-f0-9]{40}$/.test(sha)) return;
  const head = encodeURIComponent(repo.split("/")[0] + ":" + branch);
  const prs = request("repos/" + repo + "/pulls?state=open&head=" + head);
  const pr = prs.find(p => (team || p.user.login === bot) && p.base.ref === "main" && p.head.repo?.full_name === repo &&
    p.head.ref === branch && p.head.sha === sha && p.base.repo.full_name === repo);
  if (!pr) return;

  // Paths are constants in trusted code. No PR checkout, package install or PR scripts.
  function read(path) {
    const data = request("repos/" + repo + "/contents/" + path + "?ref=" + sha);
    if (data.type !== "file" || data.encoding !== "base64" || data.path !== path)
      throw Error("Unexpected input for " + path);
    return Buffer.from(data.content, "base64").toString("utf8");
  }
  const original = read("README.md");
  const { markdown, json } = renderCatalog(registry, original);
  const updated = updateStack(markdown, read);
  const additions = [];
  function include(path, current, next) {
    if (current.replaceAll("\r\n", "\n") !== next.replaceAll("\r\n", "\n"))
      additions.push({ path, contents: Buffer.from(next).toString("base64") });
  }
  include("README.md", original, updated);
  include("catalog/formats.json", read("catalog/formats.json"), json);
  if (!additions.length) return;
  // Atomic head comparison prevents updating a rebased branch or losing newer edits.
  const result = request("graphql", {
    query: "mutation($input: CreateCommitOnBranchInput!) { createCommitOnBranch(input: $input) { commit { oid } } }",
    variables: { input: {
      branch: { repositoryNameWithOwner: repo, branchName: branch },
      expectedHeadOid: sha,
      message: { headline: "Sync README and format catalog" },
      fileChanges: { additions }
    } }
  });
  if (!result.data?.createCommitOnBranch?.commit?.oid) throw Error("Documentation update failed");
}

if (resolve(process.argv[1] || "") === fileURLToPath(import.meta.url)) {
  refreshPR(JSON.parse(readFileSync(process.env.GITHUB_EVENT_PATH, "utf8")).workflow_run,
    process.env.GITHUB_REPOSITORY, decodeRegistry(process.env.PR_REGISTRY));
}
