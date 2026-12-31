// Read selected members of the six SHA-256-pinned non-ZIP64 wheels in memory.
// Never install a Python package, run wheel code, or unpack archive paths.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { inflateRawSync } from "node:zlib";

export const digest = bytes => createHash("sha256").update(bytes).digest("hex");

export function verify(bytes, pin, label) {
  assert.equal(bytes.length, pin.bytes, label + ": length mismatch");
  assert.equal(digest(bytes), pin.sha256, label + ": digest mismatch");
}

export async function fetchPinned(pin) {
  const url = new URL(pin.url);
  assert.equal(url.protocol, "https:");
  assert(["files.pythonhosted.org", "raw.githubusercontent.com"].includes(url.host));
  assert(!url.username && !url.password && !url.search && !url.hash);
  const result = await fetch(url, { redirect: "error", signal: AbortSignal.timeout(90_000) });
  assert.equal(result.status, 200, pin.url);
  assert(pin.bytes > 0 && pin.bytes <= 32 * 1024 * 1024);
  const bytes = Buffer.alloc(pin.bytes);
  let length = 0;
  for await (const chunk of result.body) {
    assert(length + chunk.length <= pin.bytes, "oversized artifact");
    bytes.set(chunk, length);
    length += chunk.length;
  }
  assert.equal(length, pin.bytes);
  verify(bytes, pin, pin.url);
  return bytes;
}

export function wheel(bytes, pin) {
  verify(bytes, pin, pin.url);
  const end = bytes.length - 22;
  const u32 = offset => bytes.readUInt32LE(offset);
  const u16 = offset => bytes.readUInt16LE(offset);
  assert.equal(u32(end), 0x06054b50, "unexpected ZIP footer");
  assert.equal(u32(end + 4), 0, "multi-disk archive");
  const count = u16(end + 10);
  let at = u32(end + 16);
  assert.equal(at + u32(end + 12), end);
  const members = new Map();
  for (let i = 0; i < count; i++) {
    assert.equal(u32(at), 0x02014b50, "invalid ZIP directory");
    const flags = u16(at + 8), method = u16(at + 10);
    const packed = u32(at + 20), size = u32(at + 24);
    const nameLength = u16(at + 28);
    const name = bytes.toString("utf8", at + 46, at + 46 + nameLength);
    const local = u32(at + 42);
    assert(!members.has(name) && !(flags & 1), "duplicate or encrypted member");
    assert.equal(u32(local), 0x04034b50);
    assert.equal(u16(local + 8), method);
    assert.equal(bytes.toString("utf8", local + 30, local + 30 + u16(local + 26)), name);
    const start = local + 30 + u16(local + 26) + u16(local + 28);
    assert(start + packed <= u32(end + 16), "invalid member bounds");
    const read = () => {
      assert(size > 0 && size <= 64 * 1024 * 1024);
      assert(method === 8 || method === 0);
      const raw = bytes.subarray(start, start + packed);
      const data = method === 0 ? raw : inflateRawSync(raw, { maxOutputLength: size });
      assert.equal(data.length, size);
      return data;
    };
    read.range = () => ({
      url: pin.url, offset: start, compressed: packed, method,
      sha256: digest(read()), bytes: size, compressedSha256: digest(bytes.subarray(start, start + packed)),
    });
    members.set(name, read);
    at += 46 + nameLength + u16(at + 30) + u16(at + 32);
  }
  assert.equal(at, end);
  return members;
}
