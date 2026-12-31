import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { checkArchitecture, executable, hash, ranges, validate, weights } from "./lib/ocr-ensemble-profile.mjs";
import { checkEmbeddedProfile, checkOcrLayout, installedWindowsProfile, releaseProfile } from "./lib/ocr-ensemble-package.mjs";
import { developmentBundle, ensembleBundle, windowsPackageResources } from "./lib/ocr-ensemble-bundle.mjs";
const sha="a".repeat(64);

function example(target) {
  const local={[executable(target)]:{bytes:500,sha256:sha}};
  for(const [file,pin] of Object.entries(weights)) local["models/"+file]={...pin};
  let offset=0;
  for(const [name,pin] of Object.entries(local)) {
    offset+=30+Buffer.byteLength(name);
    Object.assign(pin,{compressedSha256:sha,method:8,offset,compressed:5,
      url:"https://github.com/Amix29/Multi-Converter/releases/download/repair-ocr-"+sha+"/ensemble.zip"});
    offset+=5;
  }
  return {target,schemaVersion:1,files:{...local,...structuredClone(ranges[target])}};
}

test("the installed Windows job requires the selected profile in the verified executable", () => {
  const bytes = Buffer.from(JSON.stringify(example("windows-x64")) + "\n");
  const exe = Buffer.concat([Buffer.from("prefix"), bytes, Buffer.from("suffix")]);
  const env = { MULTI_CONVERTER_OCR_ENSEMBLE_RELEASE: hash(bytes) };
  const receipt = { profile: "ensemble", sha256: hash(bytes), descriptorOffset: 6, descriptorBytes: bytes.length };
  const legacy = { encoding: "byte-shuffle4-v1", runtime: {}, models: {} };
  assert.equal(installedWindowsProfile(exe, legacy, {}), null);
  assert.deepEqual(installedWindowsProfile(exe, receipt, env).bytes, bytes);
  assert.throws(() => installedWindowsProfile(exe, receipt, {}));
  assert.throws(() => installedWindowsProfile(exe, legacy, env));
  for (const change of [{profile:"native"}, {sha256:sha}, {descriptorBytes:0},
    {descriptorBytes:bytes.length + 7}, {descriptorOffset:-1}, {descriptorOffset:7}]) {
    assert.throws(() => installedWindowsProfile(exe, {...receipt, ...change}, env));
  }
  exe[55] ^= 1;
  assert.throws(() => installedWindowsProfile(exe, receipt, env));
});

for(const target of ["windows-x64","linux-x64","macos-aarch64"]) {
  test(target + " rejects the wrong packaged OCR reader or embedded repair descriptor", () => {
    const bytes = Buffer.from(JSON.stringify(example(target)) + "\n");
    const env = { MULTI_CONVERTER_OCR_ENSEMBLE_RELEASE: hash(bytes) };
    const release = releaseProfile(target, env, () => bytes);
    checkOcrLayout(["ensemble"], release);
    checkEmbeddedProfile(Buffer.concat([Buffer.from("prefix"), bytes, Buffer.from("suffix")]), release);
    const legacy = target === "windows-x64" ? ["native-v1", "licenses"] : ["models", "runtime"];
    checkOcrLayout(legacy, releaseProfile(target, {}));
    for (const children of [[], legacy, ["ensemble", ...legacy], ["ensemble", "spare"]]) {
      assert.throws(() => checkOcrLayout(children, release));
    }
    assert.throws(() => checkOcrLayout(["ensemble"], null));
    assert.throws(() => checkEmbeddedProfile(Buffer.from("old reader"), release));
    assert.throws(() => checkEmbeddedProfile(bytes.subarray(0, -1), release));
    assert.throws(() => releaseProfile(target, env, () => bytes.subarray(0, -1)));
    assert.throws(() => releaseProfile(target === "linux-x64" ? "windows-x64" : "linux-x64", env, () => bytes));
    assert.throws(() => releaseProfile(target, { MULTI_CONVERTER_OCR_ENSEMBLE_RELEASE: "" }));
  });
  test(target+" rejects missing, cross-platform or modified inputs",()=>{
    const sample=example(target);
    assert.equal(validate(sample,true),sample);
    const worker=executable(target);
    const library=Object.keys(ranges[target])[0];
    const model="models/marks.onnx";
    const mutations=[
      p=>p.schemaVersion=0, p=>p.target="macos-x64",
      p=>p.local="developer-files", p=>p.models="my-models",
      p=>delete p.files[worker], p=>delete p.files[library], p=>delete p.files[model],
      p=>p.files["../unexpected"]=p.files[worker],
      p=>p.files[model].bytes--, p=>p.files[model].sha256=sha,
      p=>p.files[model].offset++,p=>p.files[model].method=0,
      p=>p.files[model].compressed=-1, p=>p.files[model].compressed=97*1024*1024,
      p=>p.files[worker].bytes=Infinity,p=>p.files[worker].sha256="",
      p=>p.files[model].url="https://github.com.evil.example/archive",
      p=>p.files[worker].url=p.files[worker].url.replace(sha,"f".repeat(64)),
      p=>p.files[library].offset++,p=>p.files[library].url="file:///not-an-official-wheel",
      p=>p.files[library].compressedSha256=sha,p=>p.files[library].bytes+=1,
    ];
    for(const mutate of mutations) {
      const bad=structuredClone(sample);
      mutate(bad);
      assert.throws(()=>validate(bad,true),undefined,mutate.toString());
    }
    assert.throws(()=>validate(sample,false));
  });
  test(target+" drops the historical reader only on an explicit release",()=>{
    assert.equal(ensembleBundle(target,{}),null);
    assert.throws(()=>ensembleBundle(target,{MULTI_CONVERTER_OCR_ENSEMBLE_RELEASE:"yes"}));
    const resources=ensembleBundle(target,{MULTI_CONVERTER_OCR_ENSEMBLE_RELEASE:sha});
    assert.deepEqual(Object.values(resources).filter(Boolean),["ocr/ensemble/"]);
    assert.equal(resources["bundled-engine-profiles/"+target+"/ensemble/"],"ocr/ensemble/");
    assert.equal(resources[target==="windows-x64"?"bundled-engine-profiles/windows-x64/native-system/ocr/":"ocr-resources/"],null);
  });
}

test("the Windows installer helper lists the packaged OCR files only",()=>{
  const read=name=>JSON.parse(readFileSync(new URL("../src-tauri/"+name,import.meta.url),"utf8")).bundle.resources;
  const base=read("tauri.conf.json"),windows=read("tauri.windows.conf.json");
  const ocr=env=>Object.values(windowsPackageResources(base,windows,env)).filter(target=>target.startsWith("ocr/"));
  assert.deepEqual(ocr({MULTI_CONVERTER_OCR_ENSEMBLE_RELEASE:sha}),["ocr/ensemble/"]);
  assert.ok(ocr({}).includes("ocr/native-v1/"));
});

test("a Windows checkout without the historical OCR folder can still start the app",()=>{
  const {resources}=JSON.parse(readFileSync(new URL("../src-tauri/tauri.windows.conf.json",import.meta.url),"utf8")).bundle;
  const removed=developmentBundle("win32",()=>false);
  assert.deepEqual(Object.values(removed),[null]);
  assert.ok(Object.keys(removed).every(key=>resources[key]==="ocr/native-v1/"));
  assert.equal(developmentBundle("win32",()=>true),null);
  assert.equal(developmentBundle("linux",()=>false),null);
});

test("worker headers must match the target architecture",()=>{
  const pe=Buffer.alloc(100),elf=Buffer.alloc(100),mac=Buffer.alloc(100);
  pe.writeUInt16LE(0x5a4d,0); pe.writeUInt32LE(64,60);
  pe.writeUInt32LE(0x4550,64); pe.writeUInt16LE(0x8664,68);
  elf.writeUInt32BE(0x7f454c46); elf[4]=2; elf[5]=1; elf[18]=62;
  mac.writeUInt32LE(0xfeedfacf); mac.writeUInt32LE(0x0100000c,4);
  for(const [target,bytes] of [["windows-x64",pe],["linux-x64",elf],["macos-aarch64",mac]]) {
    checkArchitecture(target,bytes);
    for(const item of [pe,elf,mac,Buffer.alloc(100),bytes.subarray(0,39)]) {
      if(item!==bytes) assert.throws(()=>checkArchitecture(target,item));
    }
  }
  mac.writeUInt32LE(0x01000007,4);
  assert.throws(()=>checkArchitecture("macos-aarch64",mac));
  pe.writeUInt32LE(0xffffffff,60);
  assert.throws(()=>checkArchitecture("windows-x64",pe));
});
