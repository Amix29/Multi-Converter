import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { test } from "node:test";
import { compareMatrix, compareReports, readCorpus } from "./compare-ocr-quality.mjs";
import { readQualityCases, summarizePrimaryLanguages } from "./lib/ocr-quality.mjs";
import { comparePage, readDesignCases, readTypographyCases } from "./lib/ocr-typography.mjs";
import { readWorldCases, worldCases, worldRoot, verifyWorldFixture } from "./lib/ocr-world.mjs";
import { graphemeDistance, summarizeWorld } from "./lib/ocr-world-metrics.mjs";

const pages = await readWorldCases();
const languages = "am ar bn de el en es fa fr gu ha he hi id it ja ko mr ms ne pa pl pt ru sw ta te th tl tr uk ur vi yo zh-Hans zh-Hant".split(" ");
const layouts = "compression dense document faded message mixed poster quotes receipt rotation shadow transit".split(" ");
const pairs = { compression: "quotes", rotation: "mixed", shadow: "document", faded: "dense" };
const find = (language, layout) => pages.find(p => p.language === language && p.layout === layout);
function sample(page, lines = page.lines, text = lines.join("\n")) {
  const { suite, language, layout, source, script, direction } = page;
  const payload = { text, pages: [{ blocks: lines.map(text => ({ text })) }] };
  return { suite, language, layout, source, script, direction, ...comparePage(page, payload) };
}
const perfect = pages.map(page => sample(page));

test("each UI language has the complete core and its own mandatory regressions", async () => {
  const cases = (await readCorpus()).map(page => ({ ...page, exact: true }));
  const counts = summarizePrimaryLanguages(cases);
  assert.equal(Object.keys(counts).length, 10);
  for (const language of Object.keys(counts)) {
    assert.ok(counts[language].required >= 40);
    assert.equal(counts[language].failed, 0);
    const missing = cases.find(row => row.language === language && row.suite === "design");
    assert.throws(() => summarizePrimaryLanguages(cases.filter(row => row !== missing)));
  }
  const simplified = cases.find(row => row.language === "zh-Hans" && row.suite === "world");
  simplified.exact = false;
  assert.equal(summarizePrimaryLanguages(cases)["zh-CN"].failed, 1);
  assert.equal(summarizePrimaryLanguages(cases).ja.failed, 0);
});

test("OCR precision comparison recomputes page and block accuracy on the three hosts", async () => {
  const cases = await readCorpus();
  const results = cases.map(page => ({ ...sample(page), sha256: page.sha256 }));
  const perfectReport = platform => ({ platform, required: cases.length, results });
  const matrix = ["windows-x64", "linux-x64", "macos-aarch64"].map(os =>
    [perfectReport(os), { ...perfectReport(os), results: [...results].reverse() }]);
  assert.ok(compareMatrix(cases, matrix).passed);
  assert.throws(() => compareMatrix(cases, matrix.slice(1)), /per desktop platform/);
  assert.throws(() => compareMatrix(cases, [matrix[0], matrix[1], matrix[0]]), /per desktop platform/);
  const [before, after] = matrix[1];
  const check = changes => compareReports(cases, before, { ...after, ...changes });
  assert.throws(() => check({ platform: "windows-x64" }), /Different OCR platforms/);
  assert.throws(() => check({ results: results.slice(1) }), /Incomplete OCR results/);
  assert.throws(() => check({ results: [results[1], ...results.slice(1)] }), /Duplicate OCR page/);
  assert.throws(() => check({ results: [{ ...results[0], sha256: results[1].sha256 }, ...results.slice(1)] }), /Wrong image/);
  assert.throws(() => check({ results: [{ ...results[0], expected: "wrong" }, ...results.slice(1)] }), /Changed reference/);
  assert.equal(check({ passed: false }).passed, false);
  // Same reported scores, same number of real successes, different failed IDs.
  const [a, b] = results;
  before.results = [{ ...a, actual: a.actual + " " }, ...results.slice(1)];
  after.results = [a, { ...b, blocks: [...b.blocks, ""] }, ...results.slice(2)];
  const comparison = compareMatrix(cases, matrix);
  assert.equal(comparison.passed, false);
  assert.deepEqual(comparison.comparisons[1], {
    platform: "linux-x64", required: 718, reference: 717, candidate: 717,
    lost: [b.id], gained: [a.id], retained: 716, passed: false,
  });
  assert.equal(check({ results: before.results }).passed, false);
});

test("718 distinct PNGs, 36 complete world tracks and four matched degradations per track", async () => {
  const all = [...await readTypographyCases(), ...await readDesignCases(), ...await readQualityCases(), ...pages];
  assert.equal(all.length, 718);
  for (const key of ["id", "sha256"]) assert.equal(new Set(all.map(page => page[key])).size, all.length);
  assert.equal(pages.length, 432);
  assert.equal(new Set(pages.map(page => page.lines.join("\n"))).size, 288);
  for (const language of languages) {
    const track = pages.filter(p => p.language === language);
    assert.deepEqual(track.map(p => p.layout).sort(), layouts);
    for (const p of track) {
      assert.equal(p.direction, ["ar", "fa", "he", "ur"].includes(language) ? "rtl" : "ltr");
      assert.equal(p.source, pairs[p.layout] ?? p.layout);
      assert.deepEqual(p.lines, find(language, p.source).lines);
    }
  }
});

test("manifest binds references, direction and pixel data to a specific page", async () => {
  const manifest = JSON.parse(await readFile(path.join(worldRoot, "manifest.json")));
  const p = find("ar", "mixed");
  const buffer = await readFile(p.input);
  for (const edit of [{ direction: "ltr" }, { id: "world-ar-rotation" }, { lines: p.lines.toReversed() }]) {
    assert.throws(() => verifyWorldFixture({ ...p, ...edit }, manifest, buffer), /changed/);
  }
  buffer[64] ^= 1;
  assert.throws(() => verifyWorldFixture(p, manifest, buffer), /changed/);
});

test("reject script-free lines, invisible controls, bad quotation marks and missing spaces", () => {
  function reject(lang, key, edit, reason) {
    const texts = Object.fromEntries(pages.filter(p => p.language === lang && p.source === p.layout)
      .map(p => [p.layout, [...p.lines]]));
    texts[key] = texts[key].map(edit);
    const { language, script, direction } = find(lang, key);
    assert.throws(() => worldCases({ language, script, direction }, texts), reason);
  }
  reject("ar", "document", s => "٣ Only English letters.", /missing local letter/);
  for (const hidden of ["\u200B", "\uFE0F", "\u202E", "\u2067", "\uFFFD"]) {
    reject("he", "mixed", s => s + hidden, /invalid text/);
  }
  reject("zh-Hant", "quotes", s => s.replace("」", ""), /quotation pair/);
  reject("es", "message", s => s.replaceAll("  ", " "), /repeated spaces/);
  reject("hi", "transit", s => s.replaceAll(":", "."), /missing time/);
  reject("fa", "receipt", s => s.replace(/\p{Nd}/gu, "x"), /missing amount/);
});

test("every page rejects a silent edit, line reversal or a merged block even with exact page text", () => {
  for (const p of pages) {
    assert.equal(sample(p, p.lines.map(l => l.normalize("NFD"))).exact, true, p.id);
    const text = p.lines.join("\n");
    for (const result of [sample(p, p.lines, text + " "), sample(p, p.lines, text.slice(1)),
      sample(p, p.lines.toReversed(), text), sample(p, [text], text), sample(p, [])]) {
      assert.equal(result.exact, false, p.id);
      assert.ok(result.difference, p.id);
    }
  }
  const arabic = find("ar", "quotes");
  assert.equal(sample(arabic, arabic.lines.map(s => s.replace("؟", "?"))).exact, false);
  const chinese = find("zh-Hans", "document");
  assert.equal(sample(chinese, chinese.lines.map(s => [...s].join(" "))).exact, false);
});

test("diagnostics count combining marks as graphemes and preserve whitespace", () => {
  assert.deepEqual(graphemeDistance("é", "e\u0301"), { edits: 0, graphemes: 1 });
  assert.deepEqual(graphemeDistance("بَ", "ب"), { edits: 1, graphemes: 1 });
  assert.deepEqual(graphemeDistance("की", ""), { edits: 1, graphemes: 1 });
  assert.deepEqual(graphemeDistance("明  天\n", "明 天"), { edits: 2, graphemes: 5 });
});

test("one failure in any track is visible, including RTL receipt cells in logical order", () => {
  const summary = summarizeWorld(perfect);
  assert.deepEqual(Object.keys(summary.byLanguage).sort(), languages);
  assert.equal(summary.byDirection.rtl.required, 48);
  assert.equal(summary.byLayout.receipt.correctAmounts, 108);
  const failed = summarizeWorld(pages.map(p => {
    if (p.layout !== "receipt") return sample(p);
    const lines = [...p.lines];
    [lines[0], lines[1]] = [lines[1], lines[0]];
    return sample(p, lines, p.lines.join("\n"));
  }));
  for (const language of languages) {
    const row = failed.byLanguage[language];
    assert.equal(row.exact, 11);
    assert.equal(row.blockErrors, 1);
    assert.equal(row.correctAmounts, 2);
    assert.equal(row.edits, 0);
  }
});

test("distinguish both exact, loss, recovery and both wrong within a matched pair", () => {
  const missing = new Set(["ar-shadow", "zh-hans-document", "fr-document", "fr-shadow"]);
  const report = summarizeWorld(pages.map(p => missing.has(p.id.slice(6)) ? sample(p, []) : sample(p)));
  assert.deepEqual(report.paired.shadow, { bothExact: 33, lost: 1, recovered: 1, neitherExact: 1 });
  assert.equal(report.byLanguage.fr.empty, 2);
});

test("a partial, repeated, mislabelled or falsely successful run cannot be scored", () => {
  const first = perfect[0];
  const rest = perfect.slice(1);
  assert.throws(() => summarizeWorld(rest), /Incomplete/);
  assert.throws(() => summarizeWorld([first, first]), /Duplicate/);
  for (const edit of [{ language: "xx" }, { direction: "ltr" }, { script: "Latin" }, { source: "quotes" }]) {
    assert.throws(() => summarizeWorld([{ ...first, ...edit }]), /Unexpected/);
  }
  assert.throws(() => summarizeWorld([{ ...first, actual: "" }]), /inconsistent/);
  const changed = sample({ ...pages[0], lines: ["New reference"] });
  assert.throws(() => summarizeWorld([changed, ...rest]), /Changed paired/);
});
