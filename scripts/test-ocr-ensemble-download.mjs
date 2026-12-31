import assert from "node:assert/strict";
import test from "node:test";
import { deflateRawSync } from "node:zlib";
import { hash } from "./lib/ocr-ensemble-profile.mjs";
import { verifyRemoteMember } from "./lib/ocr-ensemble-download.mjs";

const data = Buffer.alloc(32768, 0x44);
const compressed = deflateRawSync(data);
const pin = {
  url: "https://github.com/Amix29/Multi-Converter/releases/download/test/ensemble.zip",
  bytes: data.length, sha256: hash(data), compressed: compressed.length, offset: 201,
  compressedSha256: hash(compressed),
};
const end = pin.offset + pin.compressed - 1;
function reply({ body = compressed, status = 206, range = "bytes 201-" + end + "/8192", headers, url }={}) {
  return async (input, config) => {
    assert.equal(input, pin.url);
    assert.equal(config.headers.Range, "bytes=201-" + end);
    assert.equal(config.headers["Accept-Encoding"],"identity");
    const result = new Response(body, {status, headers:{"content-range":range, ...headers}});
    if (url) Object.defineProperty(result, "url", {value:url});
    return result;
  };
}

test("checks both the range and the decoded bytes before enabling repair",async () => {
  assert.deepEqual(await verifyRemoteMember(pin,reply()),data);
  for (const options of [
    {status:200}, {range:"bytes 201-"+end+"/*"}, {range:"bytes 201-"+end+"/"+end},
    {range:"bytes 200-"+(end-1)+"/8192"}, {headers:{"content-length":"1"}},
    {headers:{"content-encoding":"gzip"}}, {url:"https://githubusercontent.com.example.org/download"},
    {url:"http://github.com/no"}, {body:compressed.subarray(1)}, {body:Buffer.concat([compressed,compressed])},
    {body:Buffer.alloc(compressed.length)},
  ]) await assert.rejects(verifyRemoteMember(pin,reply(options)));
  for (const overrides of [{bytes:data.length-1}, {bytes:data.length+1}, {sha256:hash(compressed)}]) {
    await assert.rejects(verifyRemoteMember({...pin,...overrides},reply()));
  }
});
