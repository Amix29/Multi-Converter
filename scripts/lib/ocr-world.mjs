import assert from "node:assert/strict";
import { readFile, readdir } from "node:fs/promises";
import path from "node:path";
import { sha256 } from "./ocr-quality.mjs";

export const worldRoot = path.resolve("tests/fixtures/ocr/world");
// Keep language coverage independent of the UI locale list. A traditional
// Chinese written sample is a separate test track, not another UI language.
const groups = {
  Arabic: ["ar", "fa", "ur"], Hebrew: ["he"],
  Han: ["zh-Hans", "zh-Hant"], Japanese: ["ja"], Hangul: ["ko"], Thai: ["th"],
  Devanagari: ["hi", "mr", "ne"], Bengali: ["bn"], Tamil: ["ta"], Telugu: ["te"],
  Gujarati: ["gu"], Gurmukhi: ["pa"], Ethiopic: ["am"], Greek: ["el"],
  Cyrillic: ["ru", "uk"],
  Latin: ["fr", "en", "es", "de", "pt", "it", "tr", "vi", "id", "ms", "tl", "sw", "pl", "ha", "yo"],
};
export const worldLanguages = Object.entries(groups).flatMap(([script, codes]) =>
  codes.map(language => ({ language, script, direction: ["Arabic", "Hebrew"].includes(script) ? "rtl" : "ltr" })));

const counts = { document: 3, quotes: 2, mixed: 2, receipt: 6, poster: 3, dense: 4, message: 2, transit: 2 };
export const variants = { shadow: "document", compression: "quotes", rotation: "mixed", faded: "dense" };
export const worldLayouts = [...Object.keys(counts), ...Object.keys(variants)];
const segments = new Intl.Segmenter("und", { granularity: "grapheme" });
const scripts = script => script === "Japanese" ? /[\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Han}]/u
  : new RegExp("\\p{Script=" + script + "}", "u");

export function worldCases(profile, texts) {
  const { language, script } = profile;
  const local = scripts(script);
  assert.deepEqual(Object.keys(texts).sort(), Object.keys(counts).sort(), language + " incomplete layouts");
  const pages = [];
  for (const layout of worldLayouts) {
    const source = variants[layout] ?? layout;
    const lines = texts[source];
    const id = "world-" + language.toLowerCase() + "-" + layout;
    assert.ok(Array.isArray(lines) && lines.length === counts[source], id + " wrong line count");
    for (const [i, line] of lines.entries()) {
      assert.ok(typeof line === "string" && line === line.normalize("NFC") && line.trim() === line &&
        !/[\p{C}\p{Zl}\p{Zp}\p{Default_Ignorable_Code_Point}\uFFFD]/u.test(line) &&
        /[\p{L}\p{N}]/u.test(line), id + " invalid text");
      const limit = source === "receipt" || (source === "poster" && !i) ? 16 : 45;
      assert.ok([...segments.segment(line)].length <= limit, id + " line too long");
      if (source === "receipt" && i % 2) assert.match(line, /\p{Nd}/u, id + " missing amount");
      else assert.ok(Array.from(line).some(c => local.test(c) && /\p{L}/u.test(c)), id + " missing local letter");
    }
    assert.equal(new Set(lines).size, lines.length, id + " repeated line");
    const text = lines.join("\n");
    if (source === "mixed") assert.match(text, /[A-Za-z]+[-/]?\d+/u, id + " missing mixed identifier");
    if (source === "transit") assert.match(text, /\p{Nd}{1,2}:\p{Nd}{2}/u, id + " missing time");
    if (source === "quotes") {
      for (const line of lines) {
        assert.match(line, /«.+»|“.+”|”.+“|„.+[“”]|「.+」|『.+』|".+"/u, id + " missing quotation pair");
      }
      assert.match(text, language === "el" ? /;/u : /[?؟？፧]/u, id + " missing question");
    }
    if (source === "message") {
      assert.match(text, /\p{Nd}/u, id + " missing digit");
      if (script === "Latin") assert.match(text, /\S {2}\S/u, id + " missing repeated spaces");
    }
    pages.push({ ...profile, id, layout, source, lines, suite: "world" });
  }
  return pages;
}

export async function readWorldReferences() {
  const dir = path.join(worldRoot, "text");
  assert.deepEqual((await readdir(dir)).sort(), worldLanguages.map(p => p.language + ".json").sort());
  const pages = [];
  for (const profile of worldLanguages) {
    const data = JSON.parse(await readFile(path.join(dir, profile.language + ".json"), "utf8"));
    pages.push(...worldCases(profile, data));
  }
  const clean = pages.filter(p => p.layout === p.source);
  assert.equal(new Set(clean.map(p => p.lines.join("\n"))).size, clean.length, "Duplicate world reference");
  return pages;
}

export function worldDigest(item, bytes) {
  const reference = sha256(JSON.stringify([item.language, item.script, item.direction, item.layout, item.source, item.lines]));
  return { image: sha256(bytes), reference };
}

export function verifyWorldFixture(item, manifest, bytes) {
  const digest = worldDigest(item, bytes);
  assert.deepEqual(manifest.cases[item.id], digest, item.id + " image or reference changed");
  return digest.image;
}

export async function readWorldCases() {
  const cases = await readWorldReferences();
  const manifest = JSON.parse(await readFile(path.join(worldRoot, "manifest.json"), "utf8"));
  assert.equal(manifest.schemaVersion, 1);
  assert.equal(manifest.license, "CC0-1.0");
  assert.ok(manifest.provenance);
  const images = path.join(worldRoot, "images");
  const ids = cases.map(p => p.id).sort();
  assert.deepEqual(Object.keys(manifest.cases).sort(), ids, "Unexpected world entries");
  assert.deepEqual((await readdir(images)).sort(), ids.map(id => id + ".png"), "Missing or unlisted world images");
  for (const page of cases) {
    page.input = path.join(images, page.id + ".png");
    page.sha256 = verifyWorldFixture(page, manifest, await readFile(page.input));
  }
  assert.equal(new Set(cases.map(p => p.sha256)).size, cases.length, "Duplicate world image");
  return cases;
}
