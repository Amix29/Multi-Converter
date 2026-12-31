import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { executable, hash, weights } from "./lib/ocr-ensemble-profile.mjs";
import { archivePin, committedProfile, downloadArchive, extractArchive, selectRelease } from "./lib/ocr-release-archive.mjs";
import { repairZip } from "./lib/ocr-repair-zip.mjs";

const targets = ["windows-x64", "linux-x64", "macos-aarch64"];
const temporary = context => {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), "mc-ocr-release-"));
  context.after(() => fs.rmSync(folder, { recursive: true }));
  return folder;
};

test("every platform has one committed, public and checkout-independent release", () => {
  const models = targets.map(target => {
    const { bytes, profile } = committedProfile(target);
    const crlf = committedProfile(target, (file, encoding) => fs.readFileSync(file, encoding).replace(/\r?\n/g, "\r\n"));
    assert.equal(hash(crlf.bytes), hash(bytes), "line endings must not change the pin");
    assert.doesNotMatch(bytes.toString(), /[A-Z]:[\\/]|\/(?:home|Users)\//, "local path in a public profile");
    return Object.keys(weights).map(name => profile.files["models/" + name].sha256);
  });
  assert.deepEqual(models[0], models[1]);
  assert.deepEqual(models[0], models[2]);
  assert.throws(() => committedProfile("linux-x64", () => committedProfile("windows-x64").bytes), /Wrong OCR release target/);
});

test("release selection defaults to the committed pin and respects a candidate", context => {
  const root = temporary(context);
  const file = path.join(root, ".local-only/ocr-ensemble/linux-x64/release.json");
  const candidate = { MULTI_CONVERTER_OCR_ENSEMBLE_RELEASE: "b".repeat(64) };
  assert.equal(selectRelease("linux-x64", candidate, root), "b".repeat(64));
  assert(!fs.existsSync(file));
  const env = {};
  assert.equal(selectRelease("linux-x64", env, root), hash(fs.readFileSync(file)));
  assert.equal(env.MULTI_CONVERTER_OCR_ENSEMBLE_RELEASE, hash(committedProfile("linux-x64").bytes));
});

function archive(folder, extra = []) {
  const worker = executable("linux-x64");
  const entries = [worker, ...Object.keys(weights).map(name => "models/" + name),
    "legal/runtime/NOTICE.txt", "source/rebuild.py", ...extra].map(name => [name, () => Buffer.from("content of " + name)]);
  const file = path.join(folder, "archive-" + extra.length + ".zip");
  const members = repairZip(file, entries);
  const files = Object.fromEntries([...members].slice(0, 1 + Object.keys(weights).length).map(([name, read]) => [name, read.range()]));
  return { bytes: fs.readFileSync(file), profile: { target: "linux-x64", files }, worker };
}

test("extraction publishes exactly the pinned files", context => {
  const folder = temporary(context);
  const { bytes, profile, worker } = archive(folder);
  const bundle = path.join(folder, "bundle"), reader = path.join(folder, "reader");
  extractArchive(bytes, profile, bundle);
  extractArchive(bytes, profile, reader, false);
  assert.deepEqual(fs.readdirSync(bundle).sort(), ["legal", worker, "models"].sort());
  assert.deepEqual(fs.readdirSync(reader).sort(), [worker, "models"].sort());
  assert.equal(fs.readdirSync(path.join(bundle, "models")).length, Object.keys(weights).length);
  if (process.platform !== "win32") assert(fs.statSync(path.join(bundle, worker)).mode & 0o100);

  const refused = path.join(folder, "refused");
  const damaged = Buffer.from(bytes);
  damaged[100] ^= 1;
  assert.throws(() => extractArchive(damaged, profile, refused), /checksum mismatch/);
  const moved = structuredClone(profile);
  moved.files[worker].offset++;
  assert.throws(() => extractArchive(bytes, moved, refused), /Wrong repair range/);
  const native = archive(folder, ["libonnxruntime.so"]);
  assert.throws(() => extractArchive(native.bytes, native.profile, refused), /Unexpected OCR archive member/);
  assert(!fs.existsSync(refused), "a refused archive must leave no staging directory");
});

test("downloads retry failures and never accept other bytes", async () => {
  const bytes = Buffer.from("archive"), pin = { url: "https://example.test/ensemble.zip", sha256: hash(bytes) };
  const replies = [() => { throw Error("reset"); }, () => new Response("busy", { status: 503 }),
    () => new Response("damaged"), () => new Response(bytes)];
  let calls = 0;
  assert.deepEqual(await downloadArchive(pin, async () => replies[calls++](), 0), bytes);
  assert.equal(calls, 4);
  await assert.rejects(downloadArchive(pin, async () => new Response("damaged"), 0), /checksum mismatch/);
  assert.match(archivePin(committedProfile("windows-x64").profile).url, /repair-ocr-[a-f0-9]{64}\/ensemble\.zip$/);
});
