// The ephemeral signer and HTTP feed exist only on an isolated GitHub runner.
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { copyFileSync, createReadStream, existsSync, readFileSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import path from "node:path";
import { once } from "node:events";
import { fileURLToPath } from "node:url";

export const temp = process.env.RUNNER_TEMP;
assert(process.env.GITHUB_ACTIONS === "true" && path.isAbsolute(temp));
const windows = process.platform === "win32";
export const version = JSON.parse(readFileSync("package.json")).version;
export const driver = "package-updater" + (windows ? ".exe" : "");
const key = path.join(temp, "ci-updater.key");
export const publicKey = () => readFileSync(key + ".pub", "utf8").trim();
export const digest = file => createHash("sha256").update(readFileSync(file)).digest("hex");
export const run = (cmd, args, options = {}) => execFileSync(cmd, args, {
  stdio: "inherit", timeout: 45 * 60_000, ...options,
});

export function signingEnv() {
  const env = { ...process.env };
  for (const name of Object.keys(env)) if (/^TAURI_SIGNING_/.test(name)) delete env[name];
  const password = randomUUID();
  run(process.execPath, ["node_modules/@tauri-apps/cli/tauri.js", "signer", "generate",
    "--ci", "-p", password, "-w", key], { env, stdio: "ignore" });
  return { ...env, TAURI_SIGNING_PRIVATE_KEY: readFileSync(key, "utf8").trim(),
    TAURI_SIGNING_PRIVATE_KEY_PASSWORD: password };
}

export function buildDriver(destination) {
  const log = run(process.execPath, ["scripts/cargo-test-temp.mjs", "test", "--locked",
    "--manifest-path", "src-tauri/Cargo.toml", "--features", "native-format-tests",
    "--test", "package_updater", "--no-run", "--message-format=json-render-diagnostics"], {
    stdio: ["ignore", "pipe", "inherit"], encoding: "utf8", maxBuffer: 64 * 1024 * 1024,
    env: { ...process.env, CARGO_TERM_COLOR: "never" },
  });
  const result = log.trim().split(/\r?\n/).map(line => JSON.parse(line))
    .find(item => item.target?.name === "package_updater" && item.executable);
  assert(result?.executable);
  copyFileSync(result.executable, path.join(destination, driver));
}

export async function update(exe, payload, bin, evidence) {
  if (windows) {
    run(process.execPath, ["node_modules/@tauri-apps/cli/tauri.js", "signer", "sign", payload],
      { env: signingEnv(), stdio: "ignore" });
  }
  const signature = readFileSync(payload + ".sig", "utf8").trim();
  const platform = windows ? "windows-x86_64" : process.platform === "darwin" ? "darwin-aarch64" : "linux-x86_64";
  const requests = [];
  const server = createServer((req, res) => {
    requests.push(req.url);
    if (req.url === "/latest.json") {
      res.setHeader("Content-Type", "application/json");
      res.end(JSON.stringify({ version, platforms: {
        [platform]: { signature, url: "http://127.0.0.1:" + server.address().port + "/update" },
      } }));
    } else if (req.url === "/update") {
      createReadStream(payload).pipe(res);
    } else res.writeHead(404).end();
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  try {
    assert(existsSync(exe));
    const child = spawn(bin, [], { stdio: "inherit", timeout: 300000, env: { ...process.env,
      MC_UPDATE_FIXTURE: exe, MC_INSTALL_DIR: path.dirname(exe), MC_UPDATE_PORT: String(server.address().port) } });
    const [code] = await once(child, "exit");
    assert.equal(code, 0, "Tauri updater host failed");
    assert.deepEqual(requests, ["/latest.json", "/update"]);
    writeFileSync(evidence, JSON.stringify({ platform, version, previous: "1.0.6",
      sha256: digest(payload), rejectedTamper: true, verificationOnly: Boolean(process.env.MC_VERIFY_ONLY), requests }));
  } finally { server.close(); }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const [command, ...args] = process.argv.slice(2);
  if (command === "build") buildDriver(...args);
  else if (command === "update") await update(...args);
  else throw Error("Expected build or update");
}
