import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFile, readdir } from "node:fs/promises";
import path from "node:path";

export function readTypographyCases() {
  return readCases("typography", validateCoverage);
}

export function readDesignCases() {
  return readCases("design", validateDesignCoverage);
}

// Keep regional tags intact, including zh-CN. Case names may also contain hyphens.
function languageOf(id) {
  const match = /^([a-z]{2}(?:-[A-Z]{2})?)-[a-z]+(?:-[a-z]+)*$/u.exec(id);
  assert(match, "Invalid OCR case ID " + id);
  return match[1];
}

async function readCases(suite, validate) {
  const root = path.resolve("tests/fixtures/ocr", suite);
  const ui = (await readdir("src/i18n")).filter(name => name.endsWith(".json")).map(name => name.slice(0, -5));
  const corpus = JSON.parse(await readFile("tests/fixtures/ocr/corpus-manifest.json", "utf8"));
  const clean = corpus.cases.filter(item => item.category === "clean").map(item => item.language);
  const manifest = JSON.parse(await readFile(path.join(root, "manifest.json"), "utf8"));
  assert.equal(manifest.schemaVersion, 1);
  assert.equal(manifest.license, "CC0-1.0");
  assert(manifest.provenance);
  const languages = new Set([...ui, ...clean]);
  assert(["fr", "en", "es", "de", "pt", "it", "ar", "ru", "zh-CN", "ja"].every(lang => ui.includes(lang)),
    "Missing OCR interface language");
  validate(manifest.cases, languages);
  const images = (await readdir(root)).filter(name => name.endsWith(".png")).sort();
  assert.deepEqual(images, manifest.cases.map(item => item.id + ".png").sort(), "Unlisted or missing OCR images");
  for (const item of manifest.cases) {
    const input = path.join(root, item.id + ".png");
    const digest = createHash("sha256").update(await readFile(input)).digest("hex");
    assert.equal(digest, item.sha256, item.id + " image changed");
    item.language = languageOf(item.id);
    item.suite = suite;
    item.input = input;
  }
  return manifest.cases;
}

export function validateDesignCoverage(cases, languages) {
  const controls = ["fr-normal", "fr-tight", "fr-wide", "fr-tracked"];
  const required = ["fr-poster", "en-cover", "es-ticket", "de-agenda", "it-menu", "pt-card", "ja-exhibit",
    "ar-concert", "ru-festival", "zh-CN-lecture", "en-table", ...controls];
  assert.deepEqual(cases.map(item => item.id).sort(), required.sort(), "Missing or duplicate design cases");
  assert.deepEqual(new Set(cases.map(item => languageOf(item.id))), languages, "Design language coverage changed");
  assert.equal(new Set(cases.map(item => item.sha256)).size, cases.length, "Duplicate design images");
  const references = new Map(cases.map(item => [item.id, item.lines]));
  for (const id of controls) {
    assert.deepEqual(references.get(id), references.get("fr-normal"), "Spacing controls must use identical wording");
  }
  assert.equal(references.get("en-table")[1], "Order  2026  0184", "Preserve both double spaces");
  assert.match(references.get("ar-concert")[4], /تُفتح .+ ٧:٣٠ مساءً\.$/u, "Keep Arabic marks and time");
  assert.match(references.get("ru-festival")[1], /Лёд и звёзды/u, "Keep Cyrillic ё in both words");
  assert.match(references.get("zh-CN-lecture")[3], /6 月 15 日（周六）14:30/u, "Keep Chinese date spacing and brackets");
  for (const { id, lines } of cases) {
    assert(Array.isArray(lines) && lines.length >= 4, id + " needs a title and body");
    for (const line of lines) {
      assert(typeof line === "string" && /[\p{L}\p{N}]/u.test(line) && line === line.normalize("NFC") &&
        !/[\r\n\t]/u.test(line) && line.trim() === line, id + " malformed reference");
    }
  }
}

export function validateCoverage(cases, languages) {
  const required = [...languages].flatMap(lang => [lang + "-message", lang + "-details"]);
  required.push("es-inverted-exclamation");
  assert.deepEqual(cases.map(item => item.id).sort(), required.sort(), "Incomplete or duplicate OCR cases");
  assert.equal(new Set(cases.map(item => item.sha256)).size, cases.length, "Duplicate OCR images");
  for (const { id, lines } of cases) {
    assert(Array.isArray(lines) && lines.length === 2, id + " must have two lines");
    if (id === "es-inverted-exclamation") assert.match(lines[0], /^¡.+!$/u, "Keep the Spanish opening and closing marks");
    for (const line of lines) {
      assert(typeof line === "string" && /\p{L}/u.test(line) && /\p{P}/u.test(line), id + " missing letters or punctuation");
      assert(!/[\r\n\t]/u.test(line) && line.trim() === line && line === line.normalize("NFC"), id + " malformed line");
      if (!id.startsWith("ja-") && !id.startsWith("zh-CN-")) assert(line.includes(" "), id + " missing spaces");
      if (id.startsWith("ar-")) assert.match(line, /\p{Script=Arabic}/u, id + " missing Arabic");
      if (id.startsWith("ru-")) assert.match(line, /\p{Script=Cyrillic}/u, id + " missing Cyrillic");
      if (id.startsWith("zh-CN-")) assert.match(line, /\p{Script=Han}/u, id + " missing Han characters");
    }
    if (id === "ar-message") assert.match(lines.join(" "), /ًا، .+! .+؟$/u, "Keep Arabic marks and punctuation");
    if (id === "ar-details") assert.match(lines[0], /٩:٣٠\.$/u, "Keep Arabic-Indic time");
    if (id === "ru-message") assert(lines.every(line => line.includes("ё")), "Preserve both Cyrillic ё");
    if (id === "ru-details") assert.match(lines.join(" "), /№ 27.+19:30 — .+«.+»\.$/u, "Keep Russian number, dash and quotes");
    if (id === "zh-CN-message") assert.match(lines.join(""), /^\p{Script=Han}+，\p{Script=Han}+！\p{Script=Han}+？$/u,
      "Keep Chinese punctuation without spaces");
    if (id === "zh-CN-details") assert.match(lines.join(""), /：.+。请在 2 号.+。$/u, "Preserve both spaces around the number");
  }
}

// Compare the full page and the selectable text separately. No trim, case
// folding, punctuation replacement, or substitution of Unicode space types.
export function comparePage(item, payload) {
  const expected = item.lines.join("\n").normalize("NFC");
  const actual = payload.text.normalize("NFC");
  const blocks = payload.pages[0].blocks.map(({ text }) => text.normalize("NFC"));
  const selected = blocks.join("\n");
  const exact = actual === expected && selected === expected && blocks.length === item.lines.length &&
    blocks.every((line, i) => line === item.lines[i].normalize("NFC"));
  const result = { id: item.id, expected, actual, blocks, exact, spacing: compareSpacing(expected, actual) };
  if (actual !== selected) result.blockSpacing = compareSpacing(expected, selected);
  if (!exact && actual === expected && selected === expected) {
    result.difference = { source: "block count", position: 1, expected: item.lines.length, actual: blocks.length };
  } else if (!exact) {
    const mismatch = actual !== expected ? actual : selected;
    const points = Array.from(expected);
    const got = Array.from(mismatch);
    const index = points.findIndex((char, i) => char !== got[i]);
    const offset = index < 0 ? points.length : index;
    result.difference = {
      source: actual === expected ? "blocks" : "page",
      position: offset + 1,
      expected: codePoint(points[offset]),
      actual: codePoint(got[offset]),
    };
  }
  return result;
}

function codePoint(char) {
  return char === undefined ? "end" : "U+" + char.codePointAt(0).toString(16).padStart(4, "0").toUpperCase();
}

// Diagnostics only. Align by non-whitespace code point, even when OCR splits
// a word group into two lines. Never infer a gap across a misread character.
export function compareSpacing(expected, actual) {
  const stats = { missing: 0, extra: 0, substituted: 0, breaksAdded: 0, breaksLost: 0, skippedLines: 0, differences: [] };
  const stripped = text => text.replace(/[\p{Zs}\t\n]/gu, "");
  const gaps = text => text.split(/[^\p{Zs}\t\n]/u);
  function compare(a, b, firstLine) {
    const got = gaps(b);
    let line = firstLine;
    let column = 1;
    for (const [i, left] of gaps(a).entries()) {
      const right = got[i];
      if (left !== right) {
        const from = left.replaceAll("\n", "");
        const to = right.replaceAll("\n", "");
        stats.missing += Math.max(0, from.length - to.length);
        stats.extra += Math.max(0, to.length - from.length);
        for (let j = 0; j < Math.min(from.length, to.length); j++) {
          if (from[j] !== to[j]) stats.substituted++;
        }
        const delta = (right.length - to.length) - (left.length - from.length);
        stats.breaksAdded += Math.max(0, delta);
        stats.breaksLost += Math.max(0, -delta);
        stats.differences.push({ line, column, expected: Array.from(left, codePoint), actual: Array.from(right, codePoint) });
      }
      for (const char of left) {
        if (char === "\n") { line++; column = 1; }
        else column++;
      }
      column++;
    }
  }
  if (stripped(expected) === stripped(actual)) {
    compare(expected, actual, 1);
  } else {
    const a = expected.split("\n");
    const b = actual.split("\n");
    for (let i = 0; i < Math.max(a.length, b.length); i++) {
      if (a[i] === undefined || b[i] === undefined || stripped(a[i]) !== stripped(b[i])) stats.skippedLines++;
      else compare(a[i], b[i], i + 1);
    }
  }
  return stats;
}
