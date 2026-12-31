// Run from the checkout. The development descriptor is never a release input.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { parseArgs } from "node:util";
import { verifyRemoteMember } from "./lib/ocr-ensemble-download.mjs";
import { verifyRust } from "./lib/ocr-rust-notices.mjs";
import { executable, hash, prepare, platform, project, validate, verified, weights, ranges, checkArchitecture } from "./lib/ocr-ensemble-profile.mjs";

const {values} = parseArgs({options:{
  "stage-bundle":{type:"boolean"},"acquire-libraries":{type:"boolean"},dir:{type:"string"},models:{type:"string"},pack:{type:"string"},
  release:{type:"boolean"},"verify-release":{type:"boolean"},emit:{type:"string"},target:{type:"string"}
}});
process.chdir(project);
assert(["pack","stage-bundle","acquire-libraries","verify-release","emit"].filter(k=>values[k]).length<=1);
assert(!values.release || !(values.pack || values["stage-bundle"] || values["acquire-libraries"] || values["verify-release"]));
assert.ok(platform && (!values.target || values.target===platform), "Run on the target host");
const base=path.join(".local-only","ocr-ensemble",platform);
const staging=path.join("src-tauri","bundled-engine-profiles",platform,"ensemble");
const devIndex=path.join(base,"development.json");
const releaseIndex=path.join(base,"release.json");

function legal(root) {
  for(const [name,...args] of [
    ["weights","--weights-dir",path.join(root,"models")],
    ["runtime","--platform",platform,"--dir",root]
  ]) {
    const child=spawnSync(process.execPath,["scripts/test-ensemble-"+name+"-legal.mjs","--release",...args],{stdio:"inherit"});
    assert.equal(child.status,0,"OCR redistribution check failed: "+name);
  }
}
function checkBundle(profile) {
  assert.deepEqual(fs.readdirSync(staging).sort(),[executable(platform),"models","legal"].sort());
  const expected=Object.keys(profile.files).filter(p=>p.startsWith("models/")).map(p=>p.slice(7));
  assert.deepEqual(fs.readdirSync(path.join(staging,"models")).sort(),expected.sort());
  for(const name of [executable(platform),...expected.map(k=>"models/"+k)]) verified(path.join(staging,name),profile.files[name]);
  legal(staging);
}
function save(file,profile) {
  fs.mkdirSync(base,{recursive:true});
  const tmp=file+"."+process.pid;
  const bytes=JSON.stringify(profile)+"\n";
  fs.writeFileSync(tmp,bytes,{flag:"wx",mode:0o600});
  fs.renameSync(tmp,file);
  console.log("Verified",Object.keys(profile.files).length,"OCR assets for",platform,"SHA-256",hash(bytes));
}
if(values["stage-bundle"]) {
  // Always start in a fresh directory. Include only known models, the local
  // executable and redistributable notices. Never copy a run directory.
  assert(values.dir);
  const local=fs.realpathSync(values.dir);
  const models=fs.realpathSync(values.models??path.join(local,"models"));
  const worker=executable(platform);
  const bytes=verified(path.join(local,worker));
  checkArchitecture(platform,bytes);
  assert(!fs.existsSync(staging),"Preserve the previous staging folder before creating a new one");
  fs.mkdirSync(path.dirname(staging),{recursive:true});
  fs.mkdirSync(staging);
  fs.mkdirSync(path.join(staging,"models"));
  fs.writeFileSync(path.join(staging,worker),bytes,{flag:"wx",mode:0o755});
  for(const [name,pin] of Object.entries(weights)) {
    const data=verified(path.join(models,name),pin);
    fs.writeFileSync(path.join(staging,"models",name),data,{flag:"wx"});
  }
  const notices=path.join(staging,"legal","weights");
  fs.mkdirSync(notices,{recursive:true});
  const source="tools/ocr-runtime/native-ensemble/legal/weights";
  const {notices:terms}=JSON.parse(fs.readFileSync(path.join(source,"manifest.json")));
  for(const name of ["fonts.lock.json","manifest.json","NOTICE.txt",...Object.keys(terms)]) {
    assert.match(name,/^[a-zA-Z0-9._-]+\.(?:txt|json)$/);
    fs.writeFileSync(path.join(notices,name),verified(path.join(source,name)),{flag:"wx"});
  }
  const child=spawnSync(process.execPath,["scripts/test-ensemble-runtime-legal.mjs","--prepare-notices","--platform",platform,"--dir",staging],{stdio:"inherit"});
  assert.equal(child.status,0,"OCR notice preparation failed");
  legal(staging);
} else if(values["acquire-libraries"]) {
  assert(values.dir);
  const root=fs.realpathSync(values.dir);
  assert(!fs.existsSync(path.join(root,"legal")), "Never install upstream libraries inside a release bundle");
  for(const [name,pin] of Object.entries(ranges[platform])) {
    const file=path.join(root,name);
    if (path.dirname(file)!==root) {
      const dir=path.dirname(file);
      if(!fs.existsSync(dir)) fs.mkdirSync(dir);
      assert(fs.lstatSync(dir).isDirectory());
    }
    if(!fs.existsSync(file)) fs.writeFileSync(file,await verifyRemoteMember(pin),{flag:"wx"});
    verified(file,pin);
  }
  console.log("Verified official libraries for",platform);
} else if(values["verify-release"]) {
  const bytes=fs.readFileSync(releaseIndex);
  assert.equal(hash(bytes),process.env.MULTI_CONVERTER_OCR_ENSEMBLE_RELEASE);
  const profile=validate(JSON.parse(bytes),true);
  assert.equal(profile.target,platform);
  checkBundle(profile);
} else if(values.emit) {
  // Cargo invokes this only for an explicitly prepared target.
  const bytes=fs.readFileSync(values.release?releaseIndex:devIndex);
  const profile=validate(JSON.parse(bytes),!!values.release);
  assert.equal(profile.target,platform);
  if(values.release) {
    assert.equal(hash(bytes),process.env.MULTI_CONVERTER_OCR_ENSEMBLE_RELEASE);
    checkBundle(profile);
  }
  fs.writeFileSync(values.emit,bytes);
} else if(values.pack) {
  // No publishing here. Produce only a local candidate for review.
  const local=fs.realpathSync(staging);
  verifyRust(local,platform,true);
  legal(local);
  const profile=prepare(local,path.join(local,"models"),platform,path.resolve(values.pack));
  checkBundle(profile);
  fs.writeFileSync(values.pack+".json",JSON.stringify(profile)+"\n",{flag:"wx"});
} else if(values.release) {
  // A local pack alone must never enable a release with a dead repair URL.
  const profile=validate(JSON.parse(fs.readFileSync(values.dir,"utf8")),true);
  assert.equal(profile.target,platform);
  checkBundle(profile);
  for (const item of Object.values(profile.files)) await verifyRemoteMember(item);
  save(releaseIndex,profile);
} else {
  assert.ok(values.dir,"Pass --dir <verified local worker folder>");
  const local=fs.realpathSync(values.dir);
  const models=fs.realpathSync(values.models??path.join(local,"models"));
  save(devIndex,prepare(local,models,platform));
}