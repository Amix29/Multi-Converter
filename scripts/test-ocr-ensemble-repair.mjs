// Serve a real repair archive over loopback. Only the two deliberately
// broken members may be requested. Nothing here contacts a remote service.
import { createServer } from "node:http";
import fs from "node:fs";
import path from "node:path";
import { once } from "node:events";
import { spawn } from "node:child_process";
import assert from "node:assert/strict";
import { platform, executable, validate, hash, stagedTestReader } from "./lib/ocr-ensemble-profile.mjs";
import { repairArchive } from "./lib/ocr-release-archive.mjs";

const zip = path.resolve(process.argv[2] ?? process.env.MC_OCR_TEST_ZIP ?? repairArchive(platform));
assert(zip.endsWith(".zip") && stagedTestReader());
const profile = validate(JSON.parse(fs.readFileSync(zip+".json")),true);
assert.equal(profile.target, platform);
const archive = fs.readFileSync(zip);
const route = "/repair-ocr-"+hash(archive)+"/ensemble.zip";
const worker = executable(platform);
const order = [worker,worker,worker,worker,"models/detector.onnx"];
let count=0;
const server=createServer((req,res)=>{
  const index=count++;
  const item=profile.files[order[index]];
  if(!item || req.method!=="GET" || req.url!==route ||
     req.headers.range!=="bytes="+item.offset+"-"+(item.offset+item.compressed-1) ||
     req.headers["accept-encoding"]!=="identity") {
    res.writeHead(416).end();
    return;
  }
  const bytes=Buffer.from(archive.subarray(item.offset,item.offset+item.compressed));
  if(index===2) bytes[0]^=1;
  res.writeHead(index===0 ? 200 : 206, {
    "Content-Range":req.headers.range.replace("="," ")+"/"+archive.length,
    "Content-Length":index===1?bytes.length-1:bytes.length,
  });
  res.end(index===1?bytes.subarray(1):bytes);
});
server.listen(0,"127.0.0.1");
await once(server,"listening");
try {
  const cmd=spawn(process.execPath,["scripts/cargo-test-temp.mjs","test","--locked","--manifest-path",
     "src-tauri/Cargo.toml","--lib","real_interrupted_range_repair_and_retry","--","--ignored"],{
     windowsHide:true,stdio:"inherit",
     env:{...process.env,MULTI_CONVERTER_REPAIR_PORT:String(server.address().port),MC_OCR_TEST_ZIP:zip},
  });
  const [code]=await once(cmd,"close");
  assert.equal(code,0);
  assert.equal(count,order.length,"unexpected range request count");
} finally {
  server.close();
}
