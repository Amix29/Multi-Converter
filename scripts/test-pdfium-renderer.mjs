import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFile, mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { deflateRawSync } from "node:zlib";
import { restoreRenderer } from "./lib/pdfium-renderer.mjs";

const hash = data => createHash("sha256").update(data).digest("hex");
const binary = Buffer.from("synthetic renderer");
const record = deflateRawSync(binary);
const wrapper = {
  binarySizeBytes: binary.length, binarySha256: hash(binary),
  repair: { archiveSha256: "a".repeat(64), offset: 7, archiveBytes: 120,
    compressedBytes: record.length, compressedSha256: hash(record) },
};
const end = 6 + record.length;
const reply = (data = record) => new Response(data, {
  status: 206, headers: { "content-range": "bytes 7-" + end + "/120" },
});

test("repair downloads only the pinned renderer, verifies cache hits and repairs corruption", async () => {
  const dir = await mkdtemp(join(tmpdir(), "renderer-"));
  const request = async (url, options) => {
    assert.equal(options.headers.Range, "bytes=7-" + end);
    return reply();
  };
  const path = await restoreRenderer(dir, wrapper, request);
  assert.equal(await restoreRenderer(dir, wrapper, assert.fail), path);
  await writeFile(path, "broken");
  await restoreRenderer(dir, wrapper, request);
  assert.deepEqual(await readFile(path), binary);
});

test("full responses, wrong ranges, damaged records and wrong binary hashes fail closed", async () => {
  const dir = await mkdtemp(join(tmpdir(), "renderer-"));
  for (const response of [new Response(record), new Response(record, { status: 206 }),
    reply(record.subarray(1)), reply(Buffer.alloc(record.length)), reply(Buffer.alloc(record.length + 1))]) {
    await assert.rejects(restoreRenderer(dir, wrapper, async () => response), /PDFium/);
  }
  await assert.rejects(restoreRenderer(dir, { ...wrapper, binarySha256: "0".repeat(64) }, async () => reply()), /Invalid PDFium renderer/);
});
