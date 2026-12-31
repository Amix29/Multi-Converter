// Network access is restricted to the explicit upstream and notice preparation commands.
import assert from "node:assert/strict";
import { inflateRawSync } from "node:zlib";
import { wheel, fetchPinned, digest, verify } from "./wheels.mjs";

export function noticeText(platform, manifest, wheels) {
  const { files, notices } = manifest.targets[platform];
  const lines = [
    "Multi-Converter | Native OCR libraries | " + platform,
    "",
    "Native binaries are acquired separately from their upstream wheels.",
    "This software is based in part on the work of the Independent JPEG Group.",
    "ONNX Runtime dependency sources and build patches",
    "https://github.com/microsoft/onnxruntime/tree/v1.26.0/cmake",
    "https://github.com/microsoft/onnxruntime/blob/v1.26.0/cmake/deps.txt",
    "Eigen (MPL-2.0) https://github.com/eigen-mirror/eigen/tree/1d8b82b0740839c0de7f1242a3585e3390ff5f33",
    "Tesseract and Leptonica build recipes",
    "https://github.com/sirfz/tesserocr/tree/v2.13.0/.github/build-scripts",
    "",
  ];
  for (const [pkg, pin] of Object.entries(wheels)) {
    lines.push(pkg + " " + pin.version, pin.url, "SHA-256 " + pin.sha256, "");
  }
  for (const id of new Set(Object.values(files))) {
    const component = manifest.components[id];
    lines.push(component.name + " | " + component.license, component.source);
    for (const [file, kind] of Object.entries(files)) if (kind === id) lines.push("  " + file);
    for (const name of component.notices) {
      const pin = notices[name];
      lines.push("  " + name, "    " + (pin.url || (pin.wheel + " / " + pin.member)));
    }
    lines.push("");
  }
  return Buffer.from(lines.join("\n"), "utf8");
}

function termsReference(pin, wheels) {
  return Buffer.from([
    "Microsoft Visual C++ Runtime",
    "Read Microsoft's terms for your installation before using the runtime.",
    "https://visualstudio.microsoft.com/license-terms/",
    "https://learn.microsoft.com/en-us/cpp/windows/redistributing-visual-cpp-files",
    "The upstream wheel references the following copy of its license terms.",
    wheels[pin.wheel].url, pin.member, "SHA-256 " + pin.sha256, "",
  ].join("\n"));
}

export function noticePins(platform, policy, wheels) {
  const output = new Map();
  function add(name, bytes) {
    output.set(name, { sha256: digest(bytes), bytes: bytes.length, content: bytes });
  }
  add("NOTICE.txt", noticeText(platform, policy, wheels));
  for (const [name, pin] of Object.entries(policy.targets[platform].notices)) {
    if (pin.referenceOnly) add(name, termsReference(pin, wheels));
    else output.set(name, { ...pin });
  }
  return output;
}

async function checkRange(pin, total) {
  const end = pin.offset + pin.compressed - 1;
  const interval = pin.offset + "-" + end;
  const result = await fetch(pin.url, {
    headers: { Range: "bytes=" + interval, "Accept-Encoding": "identity" },
    redirect: "error", signal: AbortSignal.timeout(90_000),
  });
  assert.equal(result.status, 206, pin.url);
  assert.equal(result.headers.get("content-range"), "bytes " + interval + "/" + total);
  assert.equal(result.headers.get("content-encoding"), null);
  const bytes = Buffer.alloc(pin.compressed);
  let length = 0;
  for await (const chunk of result.body) {
    assert(length + chunk.length <= pin.compressed, "range response exceeds pinned size");
    bytes.set(chunk, length);
    length += chunk.length;
  }
  assert.equal(length, pin.compressed);
  assert.equal(digest(bytes), pin.compressedSha256);
  const raw = pin.method === 0 ? bytes : inflateRawSync(bytes, { maxOutputLength: pin.bytes });
  verify(raw, pin, interval);
}

// Read each wheel once. Only copy selected license files from known paths.
// No native libraries, wheel metadata or Python modules are written to disk.
export async function inspectUpstream(platform, policy, wheels, ranges, checkRanges) {
  const archives = {};
  for (const [name, pin] of Object.entries(wheels)) {
    archives[name] = wheel(await fetchPinned(pin), pin);
  }
  for (const [name, pin] of Object.entries(ranges)) {
    const pkg = name.startsWith("tess/") ? "tesserocr" : "onnxruntime";
    const prefix = pkg === "onnxruntime" ? "onnxruntime/capi/"
      : platform === "macos-aarch64" ? "tesserocr/.dylibs/" : "tesserocr.libs/";
    const path = prefix + name.split("/").at(-1);
    const read = archives[pkg].get(path);
    assert(read, path + " missing upstream");
    assert.deepEqual(read.range(), pin, path);
    if (checkRanges) await checkRange(pin, wheels[pkg].bytes);
  }
  const output = noticePins(platform, policy, wheels);
  for (const [name, pin] of Object.entries(policy.targets[platform].notices)) {
    const bytes = pin.url ? await fetchPinned(pin) : archives[pin.wheel].get(pin.member)();
    verify(bytes, pin, name);
    if (!pin.referenceOnly) output.get(name).content = bytes;
  }
  return output;
}
