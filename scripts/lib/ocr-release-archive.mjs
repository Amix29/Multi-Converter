import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { executable, hash, project, validate, weights } from "./ocr-ensemble-profile.mjs";
import { wheel } from "../../tools/ocr-runtime/native-ensemble/legal/runtime/wheels.mjs";

const limit = 256 * 1024 * 1024;

// Hash canonical JSON so that a CRLF checkout gives the same release pin.
export function committedProfile(target, read = fs.readFileSync) {
  const file = path.join(project, "tools/ocr-runtime/native-ensemble/releases", target + ".json");
  const profile = validate(JSON.parse(read(file, "utf8")), true);
  assert.equal(profile.target, target, "Wrong OCR release target");
  return { profile, bytes: Buffer.from(JSON.stringify(profile) + "\n") };
}

// Every installer uses the committed release unless a caller pins another
// descriptor explicitly. Write that descriptor where the build reads it.
export function selectRelease(target, env = process.env, root = project) {
  const { bytes } = committedProfile(target);
  const pin = hash(bytes);
  env.MULTI_CONVERTER_OCR_ENSEMBLE_RELEASE ??= pin;
  if (env.MULTI_CONVERTER_OCR_ENSEMBLE_RELEASE === pin) {
    const folder = path.join(root, ".local-only/ocr-ensemble", target);
    fs.mkdirSync(folder, { recursive: true });
    fs.writeFileSync(path.join(folder, "release.json"), bytes);
  }
  return env.MULTI_CONVERTER_OCR_ENSEMBLE_RELEASE;
}

export function archivePin(profile) {
  const { url } = profile.files[executable(profile.target)];
  return { url, sha256: /\/repair-ocr-([a-f0-9]{64})\/ensemble\.zip$/.exec(url)[1] };
}

export function repairArchive(target) {
  const { sha256 } = archivePin(committedProfile(target).profile);
  return path.join(project, ".local-only/ocr-ensemble", target, "ensemble-" + sha256.slice(0, 12) + ".zip");
}

export async function downloadArchive({ url, sha256 }, request = fetch, pause = 5000) {
  for (let attempt = 1; ; attempt++) {
    try {
      const response = await request(url, { signal: AbortSignal.timeout(600_000) });
      assert.equal(response.status, 200, "OCR archive unavailable: HTTP " + response.status);
      const parts = [];
      let size = 0;
      for await (const chunk of response.body) {
        size += chunk.length;
        assert(size <= limit, "Oversized OCR archive");
        parts.push(chunk);
      }
      const bytes = Buffer.concat(parts);
      assert.equal(hash(bytes), sha256, "OCR archive checksum mismatch");
      return bytes;
    } catch (error) {
      if (attempt === 4) throw error;
      console.warn("OCR archive attempt", attempt, "failed:", error.message);
      await new Promise(done => setTimeout(done, pause * attempt));
    }
  }
}

// `legal` is false only for a private test reader. It receives upstream native
// libraries, which must never share a directory with redistributable files.
export function extractArchive(bytes, profile, destination, legal = true) {
  const pin = archivePin(profile);
  assert.equal(hash(bytes), pin.sha256, "OCR archive checksum mismatch");
  const members = wheel(bytes, { ...pin, bytes: bytes.length });
  const worker = executable(profile.target);
  const required = [worker, ...Object.keys(weights).map(name => "models/" + name)];
  const wanted = new Map();
  for (const [name, read] of members) {
    assert.match(name, /^[a-zA-Z0-9_-][a-zA-Z0-9._-]*(?:\/[a-zA-Z0-9_-][a-zA-Z0-9._-]*)*$/, "Unsafe OCR archive path");
    if (name.startsWith("source/") || (!legal && name.startsWith("legal/"))) continue;
    assert(required.includes(name) || name.startsWith("legal/"), "Unexpected OCR archive member: " + name);
    wanted.set(name, read);
  }
  for (const name of required) {
    assert(wanted.has(name), "Missing OCR archive member: " + name);
    const { url, offset, compressed, bytes: size, sha256 } = profile.files[name];
    const { url: from, offset: at, compressed: packed, bytes: length, sha256: digest } = wanted.get(name).range();
    assert.deepEqual([from, at, packed, length, digest], [url, offset, compressed, size, sha256], "Wrong repair range: " + name);
  }
  // Expose the directory only once complete, so an interrupted run is retried.
  const partial = destination + ".partial-" + process.pid;
  fs.mkdirSync(partial, { recursive: true });
  for (const [name, read] of wanted) {
    const file = path.join(partial, name);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, read(), { flag: "wx", mode: name === worker ? 0o755 : 0o644 });
  }
  fs.renameSync(partial, destination);
}
