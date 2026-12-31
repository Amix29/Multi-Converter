// Use the worker's own target-filtered Cargo graph. Generate deterministic,
// UTF-8 notice text, without including any registry or developer paths.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import { createHash } from "node:crypto";
import path from "node:path";
import { fileURLToPath } from "node:url";
const project=fileURLToPath(new URL("../../",import.meta.url));
const root=path.join(project,"tools/ocr-runtime/native-ensemble");
const digest=data=>createHash("sha256").update(data).digest("hex");
export const triples={
  "windows-x64":"x86_64-pc-windows-msvc",
  "macos-aarch64":"aarch64-apple-darwin",
  "linux-x64":"x86_64-unknown-linux-gnu"
};
const text=file=>{
  assert(fs.lstatSync(file).isFile());
  const contents=new TextDecoder("utf-8",{fatal:true}).decode(fs.readFileSync(file));
  assert(contents.trim() && !contents.includes("\0"));
  return contents.replaceAll("\r\n","\n");
};
export const lockDigest=()=>digest(text(path.join(root,"Cargo.lock")));
export function render(target){
  assert(Object.hasOwn(triples,target));
  const graph=JSON.parse(execFileSync("cargo",["metadata","--offline","--locked","--format-version","1",
    "--filter-platform",triples[target],"--manifest-path",path.join(root,"Cargo.toml")],
    {encoding:"utf8",maxBuffer:16*1024*1024,windowsHide:true}));
  const ids=new Set(graph.resolve.nodes.map(n=>n.id));
  const notices=[], inventory=[];
  const id=p=>p.name+"-"+p.version;
  for(const p of graph.packages.filter(p=>ids.has(p.id)).sort((a,b)=>id(a)<id(b)?-1:1)){
    const worker=p.id===graph.resolve.root;
    assert(worker || p.source==="registry+https://github.com/rust-lang/crates.io-index",id(p));
    const folder=worker?project:path.dirname(p.manifest_path);
    const files=worker?["LICENSE"]:fs.readdirSync(folder).filter(n=>/^(license|licence|notice|copyright|copying)/i.test(n)).sort();
    assert(files.length>0 && p.license,"Missing terms for "+id(p));
    if(p.license.includes("Unicode-3.0"))assert(files.includes("LICENSE-UNICODE"));
    inventory.push({crate:p.name,version:p.version,license:p.license,files});
    for(const name of files){
      notices.push("=== "+id(p)+" / "+name+" ===\n\n"+text(path.join(folder,name))+"\n");
    }
  }
  assert.equal(inventory.length,ids.size);
  return Buffer.from("Multi-Converter OCR | "+triples[target]+"\nCargo.lock SHA-256 "+lockDigest()+
    "\n\n"+JSON.stringify(inventory,null,2)+"\n\n"+notices.join("\n"));
}
export function verifyRust(rootDir,target,write=false){
  const pins=JSON.parse(text(path.join(root,"legal/rust.json")));
  assert.equal(pins.lock,lockDigest(),"Recheck licenses after updating Cargo.lock");
  const dir=path.join(rootDir,"legal","rust");
  const file=path.join(dir,"NOTICES.txt");
  if(write){
    const bytes=render(target);
    assert.equal(digest(bytes),pins[target]);
    if(!fs.existsSync(dir)) fs.mkdirSync(dir);
    assert(fs.lstatSync(dir).isDirectory());
    if(!fs.existsSync(file))fs.writeFileSync(file,bytes,{flag:"wx"});
  }
  assert(fs.lstatSync(dir).isDirectory());
  assert.deepEqual(fs.readdirSync(dir),["NOTICES.txt"]);
  assert(fs.lstatSync(file).isFile());
  assert.equal(digest(fs.readFileSync(file)),pins[target],"Missing or altered Rust notices");
}