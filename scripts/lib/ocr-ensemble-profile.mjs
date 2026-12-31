// Trusted build input. No URL or file name is read from downloaded metadata.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { repairZip, notices } from "./ocr-repair-zip.mjs";
import { fileURLToPath } from "node:url";

const read = file => JSON.parse(fs.readFileSync(new URL("../../tools/ocr-runtime/native-ensemble/" + file, import.meta.url)));
export const weights = read("weights.json");
export const ranges = read("legal/runtime/ranges.json");
export const hash = data => createHash("sha256").update(data).digest("hex");
export const platform = { "win32-x64":"windows-x64", "darwin-arm64":"macos-aarch64", "linux-x64":"linux-x64" }[process.platform + "-" + process.arch];
export const project = fileURLToPath(new URL("../../", import.meta.url));
export const executable = os => "mc-ocr-ensemble" + (os === "windows-x64" ? ".exe" : "");

export function verified(file, pin) {
  const stat = fs.lstatSync(file);
  assert.ok(stat.isFile() && stat.size > 0 && stat.size <= 96*1024*1024, "Invalid OCR component");
  const buffer = fs.readFileSync(file);
  if (pin) {
    assert.equal(buffer.length, pin.bytes, "Size mismatch " + path.basename(file));
    assert.equal(hash(buffer), pin.sha256, "Checksum mismatch " + path.basename(file));
  }
  return buffer;
}

export function checkArchitecture(os, bytes) {
  assert.ok(bytes.length >= 64);
  switch(os) {
    case "windows-x64": {
      const offset = bytes.readUInt32LE(60);
      assert.equal(bytes.readUInt16LE(), 0x5a4d);
      assert.equal(bytes.readUInt32LE(offset), 0x4550);
      assert.equal(bytes.readUInt16LE(offset+4), 0x8664);
      break;
    }
    case "linux-x64":
      assert.equal(bytes.readUInt32BE(), 0x7f454c46);
      assert.equal(bytes[4],2);
      assert.equal(bytes[5],1);
      assert.equal(bytes.readUInt16LE(18), 62);
      break;
    case "macos-aarch64":
      assert.equal(bytes.readUInt32LE(), 0xfeedfacf);
      assert.equal(bytes.readUInt32LE(4), 0x0100000c);
      break;
    default: throw Error("Unsupported platform");
  }
}

export function validate(profile, release = false) {
  const {schemaVersion, target, files, local, models} = profile;
  assert.equal(schemaVersion,1);
  assert.ok(Object.hasOwn(ranges,target));
  if (release) {
    assert.equal(local, undefined);
    assert.equal(models, undefined);
  } else {
    assert.ok(path.isAbsolute(local) && path.isAbsolute(models));
  }
  const exe = executable(target);
  const expected = { [exe]:files[exe], ...Object.fromEntries(Object.entries(weights).map(([k,v])=>["models/"+k,v])) };
  assert.deepEqual(Object.keys(files).sort(),[...Object.keys(expected),...Object.keys(ranges[target])].sort());
  assert.equal(Object.keys(weights).length,28);
  let offset=0;
  let url;
  for(const [name, pin] of Object.entries(expected)) {
    const item = files[name];
    assert.match(item.sha256,/^[a-f0-9]{64}$/);
    assert.ok(Number.isSafeInteger(item.bytes) && item.bytes > 0 && item.bytes <= 96*1024*1024);
    assert.equal(item.bytes,pin.bytes);
    assert.equal(item.sha256,pin.sha256);
    if(release) {
      assert.match(item.url,/^https:\/\/github\.com\/Amix29\/Multi-Converter\/releases\/download\/repair-ocr-[a-f0-9]{64}\/ensemble\.zip$/);
      url ??= item.url;
      assert.equal(item.url,url);
      assert.equal(item.method,8);
      offset+=30+Buffer.byteLength(name);
      assert.equal(item.offset,offset);
      assert.match(item.compressedSha256,/^[a-f0-9]{64}$/);
      assert.ok(Number.isSafeInteger(item.compressed) && item.compressed > 0 && item.compressed <= 96*1024*1024);
      offset+=item.compressed;
    } else assert.equal(item.url,undefined);
  }
  for(const [key,pin] of Object.entries(ranges[target])) {
    assert.deepEqual(files[key],pin);
    assert.match(pin.url,/^https:\/\/files\.pythonhosted\.org\/packages\/[A-Za-z0-9/_.-]+\.whl$/);
  }
  return profile;
}

export function prepare(local, models, target, packFile) {
  assert.ok(Object.hasOwn(ranges,target));
  const exe=executable(target);
  const worker=verified(path.join(local,exe));
  checkArchitecture(target,worker);
  const files={};
  const inputs=[[exe,()=>worker],...Object.entries(weights).map(([name,pin])=>
    ["models/"+name,()=>verified(path.join(models,name),pin)])];
  if(packFile) {
    const source=path.join(project,"tools/ocr-runtime/native-ensemble");
    const members=repairZip(packFile,[...inputs,...notices(local,source)]);
    for(const [name] of inputs) files[name]=members.get(name).range();
  } else {
    for(const [name,read] of inputs) {
      const data=read();
      files[name]={bytes:data.length,sha256:hash(data)};
    }
    for(const [name,pin] of Object.entries(ranges[target])) verified(path.join(local,name),pin);
  }
  Object.assign(files,ranges[target]);
  return validate({schemaVersion:1,target,files,...(packFile?{}:{local,models})},!!packFile);
}

// Only test tools use the local descriptor at run time. The desktop embeds
// its catalogue when Cargo builds the binary.
export function stagedTestReader() {
  const marker=path.join(project,".local-only","ocr-ensemble",String(platform),"development.json");
  if(!fs.existsSync(marker)) return null;
  const profile=validate(JSON.parse(fs.readFileSync(marker,"utf8")));
  assert.equal(profile.target,platform);
  const exe=path.join(profile.local,executable(platform));
  for (const [file,pin] of Object.entries(profile.files)) {
    verified(file.startsWith("models/")?path.join(profile.models,file.slice(7)):path.join(profile.local,file),pin);
  }
  return {exe,models:profile.models,prefix:["--threads","4"]};
}