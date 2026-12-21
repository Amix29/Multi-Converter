import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

const local = file => readFileSync(file, "utf8");
const plain = value => value.replaceAll(String.fromCharCode(96), "").trim();
function unique(values, name) {
  const versions = new Set(values);
  assert(versions.size === 1 && values[0], "Missing or inconsistent " + name);
  return values[0];
}

// Cargo.lock can contain several versions of a crate. Follow the app's direct edge.
function rustPackages(lock) {
  const entries = lock.split("[[package]]").slice(1);
  const app = entries.find(entry => entry.includes('name = "multi-converter"'));
  assert(app, "Missing desktop package");
  return name => {
    const direct = app.match(new RegExp('^ +"' + name + '(?: ([^ "]+))?(?: [^"]+)?",', "m"));
    assert(direct, "Missing direct dependency " + name);
    const candidates = entries.filter(entry => entry.includes('name = "' + name + '"'))
      .map(entry => entry.match(/^version = "([^"]+)"/m)?.[1]);
    return unique(candidates.filter(v => !direct[1] || v === direct[1]), name);
  };
}

export function updateStack(source, read = local) {
  const start = "<!-- stack:start -->", end = "<!-- stack:end -->";
  const a = source.indexOf(start), b = source.indexOf(end);
  assert(a >= 0 && b > a && a === source.lastIndexOf(start) && b === source.lastIndexOf(end),
    "Expected one ordered pair of stack markers");
  const block = source.slice(a,b);
  const json = path => JSON.parse(read(path));
  const pkg = json("package.json");
  const npm = json("package-lock.json").packages;
  const crate = rustPackages(read("src-tauri/Cargo.lock"));
  const cargo = read("src-tauri/Cargo.toml");
  const ci = read(".github/workflows/build.yml");
  const configs = ["", "macos."].map(os => json("tools/engine-packages." + os + "config.json").engines);
  const media = id => unique(configs.map(list => list.find(e => e.engineId === id)?.version), id);
  const node = unique(Array.from(ci.matchAll(/node-version:\s*['"]?(\d+)/g), m => m[1]), "Node.js");
  const versions = new Map(Object.entries({
    Tauri: crate("tauri"),
    Rust: unique(Array.from(ci.matchAll(/dtolnay\/rust-toolchain@\S+ +# +([\d.]+)/g), m => m[1]), "CI Rust"),
    "Tauri Updater": crate("tauri-plugin-updater"),
    "shadcn-svelte": read("src/components/ui/PROVENANCE.md").match(/generated with shadcn-svelte ([\d.]+)/)?.[1],
    FFmpeg: media("ffmpeg"), ffprobe: media("ffprobe"),
    PDFium: unique([json("tools/pdfium-windows-x64.lock.json").upstream.version,
      json("tools/platform-runtime-provenance-lock.json").pdfium.version], "PDFium"),
    "pdf-extract": crate("pdf-extract"), image: crate("image"), resvg: crate("resvg"),
    "ONNX Runtime": json("tools/ocr-runtime/native-worker/runtime-sources.json").version,
    "Node.js": node + ".x", npm: pkg.packageManager.match(/^npm@([^+]+)/)?.[1]
  }));
  for (const [label, name] of Object.entries({
    Svelte: "svelte", TypeScript: "typescript", "Tailwind CSS": "tailwindcss", "Bits UI": "bits-ui",
    "Lucide Svelte": "@lucide/svelte", Vite: "vite", "Tauri CLI": "@tauri-apps/cli",
    Vitest: "vitest", Playwright: "@playwright/test"
  })) versions.set(label, npm["node_modules/" + name]?.version);
  if (block.includes("[Static site]")) {
    const site = json("site/package-lock.json").packages;
    versions.set("Next.js", site["node_modules/next"]?.version);
    versions.set("React", site["node_modules/react"]?.version);
  }

  const rows = block.replace(/^(\| [^|\r\n]+ \| ([^|\r\n]+) \| )\x60[^|\r\n]*\x60 \|$/gm, (_, prefix, label) => {
    const key = plain(label), version = versions.get(key);
    assert(typeof version === "string" && /^\d+(?:\.(?:\d+|x)){1,3}(?:-[a-zA-Z0-9.-]+)?$/.test(version),
      "Missing, duplicate or invalid version for " + key);
    versions.delete(key);
    return prefix + "\x60" + version + "\x60 |";
  });
  assert.equal(versions.size, 0, "Missing rows: " + [...versions.keys()].join(", "));
  const edition = cargo.match(/^edition = "(\d+)"/m)?.[1];
  const minimum = cargo.match(/^rust-version = "([\d.]+)"/m)?.[1];
  const model = json("src-tauri/ocr-runtime-lock.json").model;
  assert(edition && minimum && typeof model === "string" && /^[\w.-]+$/.test(model));
  const rust = /\d+ edition · Rust \x60[\d.]+\+\x60/;
  const ocr = /\[[\w.-]+\](?=\(src-tauri\/ocr-runtime-lock\.json\))/;
  assert(rust.test(rows) && ocr.test(rows), "Missing Rust or OCR reference");
  return source.slice(0,a) + rows.replace(rust, edition + " edition · Rust \x60" + minimum + "+\x60")
    .replace(ocr, "[" + model + "]") + source.slice(b);
}

export function sync(path, check, read = local) {
  const original = local(path);
  const result = updateStack(original, read);
  if (result === original) return;
  if (check) throw Error("Stale README stack. Run npm run stack:generate and commit README.md.");
  writeFileSync(path, result);
  console.log("Updated stack in " + path);
}

if (resolve(process.argv[1] || "") === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  if (!args.includes("--local") || !process.env.CI) sync("README.md", args.includes("--check"));
}
