import assert from "node:assert/strict";
import { inflateRawSync } from "node:zlib";
import { hash } from "./ocr-ensemble-profile.mjs";

// Exercise the same HTTP and decompression bounds as the installed reader
// before allowing a release to point at a remote repair archive.
export async function verifyRemoteMember(pin, request = fetch) {
  const { url, offset, compressed, compressedSha256, sha256, bytes } = pin;
  const end = offset + compressed - 1;
  const response = await request(url, {
    headers: { Range: "bytes=" + offset + "-" + end, "Accept-Encoding": "identity" },
    signal: AbortSignal.timeout(120000),
  });
  let body;
  try {
    assert.equal(response.status, 206);
    const origin = new URL(url).hostname;
    const final = new URL(response.url || url);
    assert(final.protocol === "https:" && (final.hostname === origin ||
      (origin === "github.com" && final.hostname.endsWith(".githubusercontent.com"))));
    const range = /^bytes (\d+)-(\d+)\/(\d+)$/.exec(response.headers.get("content-range"));
    assert(range && +range[1] === offset && +range[2] === end && +range[3] > end);
    assert.equal(response.headers.get("content-encoding") ?? "identity", "identity");
    if (response.headers.has("content-length")) {
      assert.equal(Number(response.headers.get("content-length")), compressed);
    }
    body = Buffer.alloc(compressed);
    let at = 0;
    for await (const chunk of response.body) {
      assert(at + chunk.length <= compressed);
      body.set(chunk, at);
      at += chunk.length;
    }
    assert.equal(at, compressed);
  } finally {
    if (response.body && !response.body.locked) await response.body.cancel().catch(() => {});
  }
  assert.equal(hash(body), compressedSha256);
  const decoded = inflateRawSync(body, { maxOutputLength: bytes, info: true });
  assert.equal(decoded.engine.bytesWritten, compressed);
  assert.equal(decoded.buffer.length, bytes);
  assert.equal(hash(decoded.buffer), sha256);
  return decoded.buffer;
}
