import { createHash } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { inflateRawSync } from "node:zlib";

const digest = data => createHash("sha256").update(data).digest("hex");

export async function restoreRenderer(directory, wrapper, request = fetch) {
  const { repair, binarySizeBytes, binarySha256 } = wrapper;
  const file = path.join(directory, "pdfium-render-" + binarySha256 + ".exe");
  const cached = await readFile(file).catch(error => {
    if (error.code !== "ENOENT") throw error;
  });
  if (cached?.length === binarySizeBytes && digest(cached) === binarySha256) return file;

  // Fetch only the raw DEFLATE record in the project's immutable repair ZIP.
  const tag = "repair-windows-" + repair.archiveSha256.slice(0, 24);
  const url = "https://github.com/Amix29/Multi-Converter/releases/download/" + tag + "/windows-x64.zip";
  const range = repair.offset + "-" + (repair.offset + repair.compressedBytes - 1);
  const response = await request(url, {
    headers: { Range: "bytes=" + range, "Accept-Encoding": "identity" },
    signal: AbortSignal.timeout(120000),
  });
  if (response.status !== 206 ||
      response.headers.get("content-range") !== "bytes " + range + "/" + repair.archiveBytes) {
    await response.body?.cancel();
    throw Error("Unexpected PDFium repair range, HTTP " + response.status);
  }
  const bytes = Buffer.alloc(repair.compressedBytes);
  let length = 0;
  for await (const chunk of response.body) {
    if (chunk.length > bytes.length - length) throw Error("Oversized PDFium record");
    bytes.set(chunk, length);
    length += chunk.length;
  }
  if (length !== bytes.length || digest(bytes) !== repair.compressedSha256) throw Error("Invalid PDFium record");
  const renderer = inflateRawSync(bytes, { maxOutputLength: binarySizeBytes });
  if (renderer.length !== binarySizeBytes || digest(renderer) !== binarySha256) throw Error("Invalid PDFium renderer");
  await writeFile(file, renderer);
  return file;
}
