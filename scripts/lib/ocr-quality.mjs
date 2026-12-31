import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFile, readdir } from "node:fs/promises";
import path from "node:path";

export const qualityRoot = path.resolve("tests/fixtures/ocr/quality");
export const layouts = {
  classic: ["letter", "notice", "memo", "book", "note"],
  punctuation: ["quotes", "double", "tight", "wide", "marks"],
  design: ["concert", "travel", "menu", "cover", "workshop"],
  difficult: ["blur", "perspective", "contrast", "compression", "rotation"],
  structured: ["invoice", "schedule", "contacts", "stock", "prices"],
};
export const languages = ["ar", "de", "en", "es", "fr", "it", "ja", "pt", "ru", "zh-CN"];
const quotePairs = { en: /“[^”]+”/u, de: /„[^“]+“/u, ja: /「[^」]+」/u, "zh-CN": /“[^”]+”/u };
const scripts = {
  ar: /\p{Script=Arabic}/u, ru: /\p{Script=Cyrillic}/u,
  ja: /[\p{Script=Hiragana}\p{Script=Katakana}]/u, "zh-CN": /\p{Script=Han}/u,
};
const accents = {
  ru: /ё/iu, ar: /[أإ]/u,
  de: /[äöüß]/iu, es: /[áéíóúñü]/iu, fr: /[àâéèêëîïôùûçœ]/iu,
  it: /[àèéìòù]/iu, pt: /[áàâãçéêíóôõú]/iu,
};
export const sha256 = bytes => createHash("sha256").update(bytes).digest("hex");

export function qualityReferences(language, data) {
  assert(languages.includes(language), "Unexpected OCR language");
  assert.deepEqual(Object.keys(data).sort(), Object.keys(layouts).sort(), language + " incomplete categories");
  const cases = [];
  for (const [category, names] of Object.entries(layouts)) {
    const group = data[category];
    assert(Array.isArray(group) && group.length === 5, language + " needs five " + category + " cases");
    for (const [index, layout] of names.entries()) {
      const id = [language, category, layout].join("-");
      const lines = group[index];
      const count = category === "structured" ? 7 : category === "design" ? 3 : 2;
      assert(Array.isArray(lines) && lines.length === count, id + " invalid line count");
      for (const line of lines) {
        assert(typeof line === "string" && line === line.normalize("NFC") && line.trim() === line &&
          !/[\p{C}\p{Zl}\p{Zp}]/u.test(line) && /[\p{L}\p{N}]/u.test(line), id + " invalid line");
      }
      const text = lines.join("\n");
      if (scripts[language]) assert.match(text, scripts[language], id + " missing native script");
      if (category === "punctuation") {
        if (layout === "quotes") assert.match(text, quotePairs[language] ?? /«[^»]+»/u, id + " needs local quotation marks");
        if (layout === "marks") {
          const cjk = language === "ja" || language === "zh-CN";
          const question = language === "ar" ? "؟" : cjk ? "？" : "?";
          assert(text.includes(question) && text.includes(cjk ? "！" : "!"), id + " needs both question and exclamation marks");
        }
        if (layout === "double") assert.match(lines[0], /^\S+ {2}\d+ {2}\d+$/u, id + " needs two double spaces");
        if (layout === "tight" || layout === "wide") {
          assert(lines.every(line => line.split(" ").length >= 3), id + " needs word boundaries");
        }
      }
      cases.push({ id, suite: "quality", language, category, layout, lines });
    }
  }
  const classic = data.classic.flat().join("\n");
  if (accents[language]) assert.match(classic, accents[language], language + " missing accented letters");
  if (language === "es") {
    const marks = data.punctuation.flat().join("\n");
    assert.match(marks, /¡.+!/u, "Keep inverted exclamation marks");
    assert.match(marks, /¿.+\?/u, "Keep inverted question marks");
  }
  return cases;
}

export async function readQualityReferences() {
  const ui = (await readdir("src/i18n")).filter(file => file.endsWith(".json")).map(file => file.slice(0, -5));
  assert.deepEqual(ui.sort(), languages, "Update the OCR quality matrix for the interface languages");
  const cases = [];
  for (const language of languages) {
    const data = JSON.parse(await readFile(path.join(qualityRoot, language + ".json"), "utf8"));
    cases.push(...qualityReferences(language, data));
  }
  assert.equal(new Set(cases.map(item => item.lines.join("\n"))).size, cases.length, "Duplicate quality text");
  return cases;
}

export function verifyQualityFixture(item, manifest, bytes) {
  const fileHash = sha256(bytes);
  const referenceHash = sha256(item.lines.join("\n"));
  assert.deepEqual(manifest.cases[item.id], { image: fileHash, text: referenceHash }, item.id + " image or reference changed");
  return fileHash;
}

export async function readQualityCases() {
  const cases = await readQualityReferences();
  const manifest = JSON.parse(await readFile(path.join(qualityRoot, "manifest.json"), "utf8"));
  assert.equal(manifest.schemaVersion, 1);
  assert.equal(manifest.license, "CC0-1.0");
  assert(manifest.provenance);
  const ids = cases.map(item => item.id).sort();
  assert.deepEqual(Object.keys(manifest.cases).sort(), ids, "Unexpected quality manifest entries");
  const images = path.join(qualityRoot, "images");
  assert.deepEqual((await readdir(images)).sort(), ids.map(id => id + ".png").sort(), "Unlisted or missing quality images");
  for (const item of cases) {
    item.input = path.join(images, item.id + ".png");
    item.sha256 = verifyQualityFixture(item, manifest, await readFile(item.input));
  }
  assert.equal(new Set(cases.map(item => item.sha256)).size, cases.length, "Duplicate quality images");
  return cases;
}

// The per-language core is balanced. Extra regression cases stay compulsory.
export function summarizePrimaryLanguages(results) {
  const summaries = {};
  for (const language of languages) {
    const group = results.filter(row => row.language === language ||
      (language === "zh-CN" && row.suite === "world" && row.language === "zh-Hans"));
    assert.equal(new Set(group.map(row => row.id)).size, group.length, "Duplicate " + language + " case");
    const counts = { typography: language === "es" ? 3 : 2,
      design: language === "fr" ? 5 : language === "en" ? 2 : 1, quality: 25, world: 12 };
    for (const [suite, n] of Object.entries(counts)) {
      assert.equal(group.filter(row => row.suite === suite).length, n, language + " " + suite);
    }
    const exact = group.filter(row => row.exact).length;
    summaries[language] = { required: group.length, exact, failed: group.length - exact };
  }
  return summaries;
}

// Exact pages determine success. Counts of aligned spaces explain failures
// without turning unaligned text into fabricated spacing mistakes.
export function summarizeQuality(results) {
  const byLanguage = {}, byCategory = {}, byPair = {};
  const seen = new Set();
  for (const { id, suite, language, category, layout, exact, spacing } of results) {
    if (suite !== "quality") continue;
    assert(languages.includes(language) && Object.hasOwn(layouts, category) && layouts[category].includes(layout) &&
      id === [language, category, layout].join("-"), "Unexpected OCR result " + id);
    assert(!seen.has(id), "Duplicate OCR result " + id);
    seen.add(id);
    for (const [table, key] of [[byLanguage, language], [byCategory, category], [byPair, language + "-" + category]]) {
      const row = table[key] ??= { required: 0, exact: 0, missing: 0, extra: 0, substituted: 0,
        breaksAdded: 0, breaksLost: 0, skippedLines: 0 };
      row.required++;
      if (exact) row.exact++;
      for (const name of ["missing", "extra", "substituted", "breaksAdded", "breaksLost", "skippedLines"]) {
        row[name] += spacing[name];
      }
    }
  }
  for (const language of languages) {
    for (const category of Object.keys(layouts)) {
      const key = language + "-" + category;
      assert.equal(byPair[key]?.required, 5, "Incomplete OCR run for " + key);
    }
  }
  return { byLanguage, byCategory, byPair };
}
