// Deterministic non-ZIP64 file with independently addressable DEFLATE streams.
// Only the supplied set of reviewed files is written. No absolute host paths.
import assert from "node:assert/strict";
import { crc32, deflateRawSync } from "node:zlib";
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { wheel } from "../../tools/ocr-runtime/native-ensemble/legal/runtime/wheels.mjs";

const sha = data => createHash("sha256").update(data).digest("hex");
export function repairZip(file, entries) {
  const names=new Set(), central=[];
  let offset=0;
  const fd=fs.openSync(file,"wx");
  try {
    for(const [name,read] of entries) {
      assert.match(name,/^[a-zA-Z0-9._/-]+$/);
      assert.ok(name.split("/").every(p=>p && !p.startsWith(".")));
      assert(!names.has(name.toLowerCase()));
      names.add(name.toLowerCase());
      const plain=read(), body=deflateRawSync(plain,{level:6});
      assert.ok(plain.length>0 && plain.length<=64*1024*1024);
      const filename=Buffer.from(name);
      const header=Buffer.alloc(30);
      header.writeUInt32LE(0x04034b50);
      header.writeUInt16LE(20,4);
      header.writeUInt16LE(8,8);
      header.writeUInt16LE(33,12); // 1980-01-01
      header.writeUInt32LE(crc32(plain),14);
      header.writeUInt32LE(body.length,18);
      header.writeUInt32LE(plain.length,22);
      header.writeUInt16LE(filename.length,26);
      const record=Buffer.alloc(46);
      record.writeUInt32LE(0x02014b50);
      record.writeUInt16LE(20,4);
      header.copy(record,6,4);
      record.writeUInt32LE(offset,42);
      central.push(record,filename);
      for(const buf of [header,filename,body]) {
        fs.writeFileSync(fd,buf);
        offset+=buf.length;
      }
    }
    const table=Buffer.concat(central);
    const footer=Buffer.alloc(22);
    footer.writeUInt32LE(0x06054b50);
    footer.writeUInt16LE(names.size,8);
    footer.writeUInt16LE(names.size,10);
    footer.writeUInt32LE(table.length,12);
    footer.writeUInt32LE(offset,16);
    fs.writeFileSync(fd,table);
    fs.writeFileSync(fd,footer);
  } finally { fs.closeSync(fd); }
  const bytes=fs.readFileSync(file);
  const sha256=sha(bytes);
  const url="https://github.com/Amix29/Multi-Converter/releases/download/repair-ocr-"+sha256+"/ensemble.zip";
  const members=wheel(bytes,{bytes:bytes.length,sha256,url});
  assert.equal(members.size,names.size);
  for(const [name,read] of entries) assert.equal(sha(members.get(name)()),sha(read()),name);
  return members;
}

// License texts accompany both the application and the repair archive.
// Include source recipes for rebuilding the local classifier. Never include
// the third-party native binaries or arbitrary staging contents.
export function notices(local,source) {
  const entries=[];
  for(const dir of ["weights","runtime","rust"]) {
    const folder=path.join(local,"legal",dir);
    for(const name of fs.readdirSync(folder,{recursive:true}).sort()) {
      const file=path.join(folder,name);
      if(fs.lstatSync(file).isDirectory()) continue;
      assert(fs.lstatSync(file).isFile());
      entries.push(["legal/"+dir+"/"+name.replaceAll("\\","/"),()=>fs.readFileSync(file)]);
    }
  }
  for(const name of ["train_marks.py","rebuild.py"]) {
    entries.push(["source/"+name,()=>fs.readFileSync(path.join(source,"legal/weights",name))]);
  }
  return entries;
}