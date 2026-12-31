import { latencyCeilings, latencySample, ocrLatency, overBudget } from "./lib/ocr-latency.mjs";
import assert from "node:assert/strict";
import { test } from "node:test";
import { EventEmitter } from "node:events";
import { monitorNetwork } from "./lib/ocr-test-worker.mjs";
import { readFile } from "node:fs/promises";
import path from "node:path";
import {
  languages as primaryLanguages, qualityReferences, qualityRoot, readQualityCases, summarizeQuality, verifyQualityFixture,
} from "./lib/ocr-quality.mjs";
import {
  comparePage, compareSpacing, readDesignCases, readTypographyCases, validateCoverage, validateDesignCoverage,
} from "./lib/ocr-typography.mjs";

const cases = await readTypographyCases();

function fakeProbe() {
  return Object.assign(new EventEmitter(), {
    stdout: new EventEmitter(), stderr: new EventEmitter(),
    kill() { this.killed = true; },
  });
}

test("disabled observation never counts as a successful sample", async () => {
  const probe = monitorNetwork(88, { enabled: false, launch: () => assert.fail() });
  const report = await probe.stop();
  assert.equal(report.status, "disabled");
  assert.equal(report.samples, 0);
});

test("stop waits for the pending Windows sample, filters PID and is idempotent", async () => {
  const child = fakeProbe();
  const monitor = monitorNetwork(88, { platform: "win32", launch: () => child });
  const pending = monitor.stop();
  setImmediate(() => {
    child.stdout.emit("data", "TCP 10.1.1.1:20 192.0.2.1:20 ESTABLISHED 89\n" +
      "TCP 10.1.1.1:20 [::1]:90 ESTABLISHED 88\nTCP 10.1.1.1:20 192.0.2.2:90 ESTABLISHED 88");
    child.emit("close", 0);
  });
  const report = await pending;
  assert.equal(report.status, "observed");
  assert.equal(report.samples, 1);
  assert.equal(report.connectionCount, 1);
  assert.deepEqual(await monitor.stop(), report);
});

test("lsof distinguishes no sockets from missing tool, timeout and failed command", async () => {
  for (const mode of ["none", "missing", "timeout", "failed"]) {
    const child = fakeProbe();
    const monitor = monitorNetwork(77, {
      platform: "linux", enabled: true, launch: () => child, timeoutMs: 20,
    });
    if (mode === "missing") child.emit("error", new Error("ENOENT"));
    if (mode === "failed") child.stderr.emit("data", "access denied");
    if (mode !== "timeout") child.emit("close", 1);
    const report = await monitor.stop();
    assert.equal(report.status, mode === "none" ? "observed" : "error");
    assert.equal(report.samples, mode === "none" ? 1 : 0);
    if (mode !== "none") assert.match(report.error, /^lsof:/);
    if (mode === "timeout") assert.equal(child.killed, true);
    child.emit("close", 0);
    assert.deepEqual(await monitor.stop(), report);
  }
});
const designs = await readDesignCases();
const quality = await readQualityCases();
const byId = new Map([...cases, ...designs, ...quality].map(item => [item.id, item]));

function payload(text, lines = text.split("\n")) {
  return { text, pages: [{ blocks: lines.map(value => ({ text: value })) }] };
}

test("all checked-in images have independent IDs and exact, canonically equivalent references", () => {
  assert.equal(byId.size, cases.length + designs.length + quality.length);
  assert.equal(new Set([...byId.values()].map(item => item.sha256)).size, byId.size);
  for (const item of byId.values()) {
    const expected = item.lines.join("\n");
    assert.equal(comparePage(item, payload(expected)).exact, true, item.id);
    assert.equal(comparePage(item, payload(expected.normalize("NFD"))).exact, true, item.id);
  }
});

test("designs cover all reference languages, with different images and a controlled spacing series", () => {
  const languages = new Set(primaryLanguages);
  assert.throws(() => validateDesignCoverage(designs.slice(1), languages), /Missing/);
  assert.throws(() => validateDesignCoverage(designs, new Set([...languages, "new"])), /language/);
  const copied = structuredClone(designs);
  copied[1].sha256 = copied[0].sha256;
  assert.throws(() => validateDesignCoverage(copied, languages), /Duplicate/);
  const changed = structuredClone(designs);
  changed.find(item => item.id === "fr-tight").lines[0] = "Au filde l'eau";
  assert.throws(() => validateDesignCoverage(changed, languages), /identical/);
  const collapsed = structuredClone(designs);
  collapsed.find(item => item.id === "en-table").lines[1] = "Order 2026 0184";
  assert.throws(() => validateDesignCoverage(collapsed, languages), /double spaces/);
});

test("joined words in a title are counted at their reference columns in either representation", () => {
  const item = byId.get("fr-tight");
  const original = item.lines.join("\n");
  const typo = original.replace("Au fil de l'eau", "Aufildel'eau");
  const page = comparePage(item, payload(typo));
  assert.equal(page.exact, false);
  assert.equal(page.spacing.missing, 3);
  assert.deepEqual(page.spacing.differences.map(d => [d.line, d.column]), [[1, 3], [1, 7], [1, 10]]);
  const blocks = comparePage(item, payload(original, typo.split("\n")));
  assert.equal(blocks.exact, false);
  assert.equal(blocks.spacing.missing, 0);
  assert.deepEqual(blocks.blockSpacing, page.spacing);
});

test("a split receipt identifier loses four spaces and gains one line break", () => {
  const item = byId.get("en-table");
  const text = item.lines.join("\n");
  const result = comparePage(item, payload(text.replace("Order  2026  0184", "Order2026\n0184")));
  assert.equal(result.exact, false);
  assert.equal(result.spacing.missing, 4);
  assert.equal(result.spacing.breaksAdded, 1);
  assert.equal(result.spacing.skippedLines, 0);
  assert.deepEqual(result.spacing.differences[1], { line: 2, column: 12, expected: ["U+0020", "U+0020"], actual: ["U+000A"] });
  assert.equal(compareSpacing("A\nB", "A B").breaksLost, 1);
});

test("added spaces, whitespace substitutions and unaligned text are distinct", () => {
  const stats = compareSpacing("海と光\nA B !\nÉté à Lyon\nAu fil", "海 と光\nA\tB\u202f!\nEteàLyon\nAufil");
  assert.equal(stats.extra, 1);
  assert.equal(stats.substituted, 2);
  assert.equal(stats.skippedLines, 1);
  assert.equal(stats.missing, 1);
  assert.deepEqual(stats.differences.at(-1), { line: 4, column: 3, expected: ["U+0020"], actual: [] });
  assert.equal(compareSpacing("A B", " AB ").extra, 2);
  assert.equal(compareSpacing("A B", " AB ").missing, 1);
});

test("two-column program order and headings are mandatory even with perfect page text", () => {
  const item = byId.get("de-agenda");
  const lines = [...item.lines];
  [lines[3], lines[4]] = [lines[4], lines[3]];
  assert.equal(comparePage(item, payload(item.lines.join("\n"), lines)).exact, false);
  assert.equal(comparePage(item, payload(item.lines.slice(1).join("\n"))).exact, false);
});

test("incomplete coverage, reused images and loss of the Spanish opening mark are errors", () => {
  const languages = new Set(primaryLanguages);
  assert.throws(() => validateCoverage(cases.slice(1), languages), /Incomplete/);
  assert.throws(() => validateCoverage(cases, new Set([...languages, "new"])), /Incomplete/);
  assert.throws(() => validateCoverage([...cases, cases[0]], languages), /duplicate/);
  const copies = structuredClone(cases);
  copies[1].sha256 = copies[0].sha256;
  assert.throws(() => validateCoverage(copies, languages), /Duplicate/);
  const changed = structuredClone(cases);
  changed.find(item => item.id === "es-inverted-exclamation").lines[0] = "Hola, María!";
  assert.throws(() => validateCoverage(changed, languages), /Spanish/);
});

for (const [id, from, to] of [
  ["fr-message", "É", "E"], ["fr-message", " !", "!"], ["fr-message", " :", "  :"],
  ["fr-details", " ?", "\u202f?"], ["fr-details", "avez-vous", "avez vous"],
  ["en-message", "It's", "Its"], ["en-message", " ", "\t"], ["en-message", "H", "h"],
  ["en-details", "12.50", "12,50"], ["es-message", "¿", ""],
  ["es-inverted-exclamation", "¡", ""], ["de-details", "ß", "ss"],
  ["it-details", "'", "’"], ["pt-details", "12,50", "1250"], ["pt-message", ",", ""],
  ["ar-message", "،", ","], ["ar-details", "٩:٣٠", "9:30"],
  ["ru-message", "ё", "е"], ["ru-details", " — ", " - "],
  ["zh-CN-message", "，", ","], ["zh-CN-details", " 2 ", "2"],
  ["ja-message", "、", ","], ["ja-message", "世界", "世 界"], ["ja-details", "？", "?"],
]) {
  test(id + " rejects " + JSON.stringify([from, to]) + " in either OCR representation", () => {
    const item = byId.get(id);
    const original = item.lines.join("\n");
    const typo = original.replace(from, to);
    assert.notEqual(typo, original);
    for (const [source, input] of [["page", payload(typo, item.lines)], ["blocks", payload(original, typo.split("\n"))]]) {
      const result = comparePage(item, input);
      assert.equal(result.exact, false);
      assert.equal(result.difference.source, source);
      if (from === "¡") assert.equal(result.difference.expected, "U+00A1");
    }
  });
}

test("a missing or extra line, a line break in the wrong place and outer whitespace fail", () => {
  const item = byId.get("fr-message");
  const [a, b] = item.lines;
  const text = item.lines.join("\n");
  for (const wrong of [a, b, "", b + "\n" + a, a + " " + b, a + "\n\n" + b, " " + text, text + " ", text + "\n"]) {
    assert.equal(comparePage(item, payload(wrong)).exact, false);
  }
  assert.equal(comparePage(item, payload(text, [text])).exact, false);
});

test("the quality matrix binds each image and its transcript independently", async () => {
  const manifest = JSON.parse(await readFile(path.join(qualityRoot, "manifest.json"), "utf8"));
  for (const language of primaryLanguages) {
    const item = quality.find(entry => entry.language === language);
    const bytes = await readFile(item.input);
    const changedText = { ...item, lines: item.lines.toReversed() };
    assert.throws(() => verifyQualityFixture(changedText, manifest, bytes), /reference changed/);
    bytes[bytes.length - 1] ^= 1;
    assert.throws(() => verifyQualityFixture(item, manifest, bytes), /image or reference changed/);
  }
});

test("a missing category, row, double space or Spanish mark cannot shrink the test", async () => {
  const original = JSON.parse(await readFile(path.join(qualityRoot, "es.json"), "utf8"));
  for (const mutate of [
    data => delete data.classic,
    data => data.difficult.pop(),
    data => data.structured[0].splice(2, 1),
    data => data.punctuation[1] = data.punctuation[1].map(text => text.replaceAll("  ", " ")),
    data => data.punctuation[1][0] = data.punctuation[1][0].replace("  ", " "),
    data => data.punctuation[0][0] = data.punctuation[0][0].replace("«", ""),
    data => data.punctuation[4] = data.punctuation[4].map(text => text.replace("¡", "")),
    data => data.punctuation[4] = data.punctuation[4].map(text => text.replace("¿", "")),
  ]) {
    const data = structuredClone(original);
    mutate(data);
    assert.throws(() => qualityReferences("es", data), assert.AssertionError);
  }
});

for (const language of primaryLanguages) {
  test(language + " requires 25 distinct pages and catches word joins, dropped titles and swapped amounts", () => {
    const subset = quality.filter(item => item.language === language);
    assert.equal(subset.length, 25);
    for (const category of ["classic", "punctuation", "design", "difficult", "structured"]) {
      const group = subset.filter(item => item.category === category);
      assert.equal(group.length, 5);
      assert.equal(new Set(group.map(item => item.layout)).size, 5);
      for (const item of group) {
        const text = item.lines.join("\n");
        const broken = [...item.lines];
        if (category === "structured") [broken[2], broken[4]] = [broken[4], broken[2]];
        else if (category === "design") broken.shift();
        else {
          const i = broken.findIndex(line => line.includes(" "));
          // Also catch spurious segmentation in unspaced Chinese and Japanese lines.
          if (i < 0) broken[0] = broken[0].replace(/^./u, "$& ");
          else broken[i] = broken[i].replace(" ", "");
        }
        assert.notEqual(broken.join("\n"), text, item.id);
        assert.equal(comparePage(item, payload(text, broken)).exact, false, item.id);
        assert.equal(comparePage(item, payload(broken.join("\n"), item.lines)).exact, false, item.id);
      }
    }
  });
}

test("a single bad page is visible in its language, category and pair, even when others pass", () => {
  const results = quality.map(item => {
    const text = item.lines.join("\n");
    const actual = item.id === "pt-punctuation-double" ? text.replace("  ", " ") : text;
    return { ...item, ...comparePage(item, payload(actual)) };
  });
  const summary = summarizeQuality(results);
  assert.equal(Object.keys(summary.byPair).length, 50);
  assert.equal(summary.byLanguage.pt.exact, 24);
  assert.equal(summary.byCategory.punctuation.exact, 49);
  assert.equal(summary.byPair["pt-punctuation"].exact, 4);
  assert.equal(summary.byLanguage.pt.missing, 1);
  assert.equal(summary.byLanguage.fr.missing, 0);
  assert.throws(() => summarizeQuality(results.slice(1)), /Incomplete OCR run/);
  assert.throws(() => summarizeQuality([results[1], ...results.slice(1)]), /Duplicate OCR result/);
  assert.throws(() => summarizeQuality([{ ...results[0], language: "it" }, ...results.slice(1)]), /Unexpected OCR result/);
});

test("locale-specific quotes and both terminal marks are required in all ten languages", async () => {
  for (const lang of primaryLanguages) {
    const data = JSON.parse(await readFile(path.join(qualityRoot, lang + ".json"), "utf8"));
    for (const [index, pattern] of [[0, /[«»“”„「」]/gu], [4, /[؟？?]/gu], [4, /[！!]/gu]]) {
      const changed = structuredClone(data);
      changed.punctuation[index] = changed.punctuation[index].map(text => text.replace(pattern, "."));
      assert.throws(() => qualityReferences(lang, changed), /needs local quotation|needs both/);
    }
  }
});

test("OCR latency includes failures, isolates startup and uses nearest-rank p95", () => {
  const rows = Array.from({ length: 20 }, (_, i) => ({
    suite: i ? "world" : "quality", elapsedMs: i ? i : 3000, exact: i !== 0,
  }));
  const report = ocrLatency(450, rows);
  assert.equal(report.initializationMs, 450);
  assert.equal(report.firstPageMs, 3000);
  assert.deepEqual(report.allMs, { count: 20, p50: 10.5, p95: 19, max: 3000 });
  assert.equal(report.bySuiteMs.quality.p95, 3000);
  assert.equal(report.bySuiteMs.world.p50, 10);
  assert.equal(rows[0].elapsedMs, 3000);
  for (const elapsedMs of [NaN, -1, Infinity, undefined]) {
    assert.throws(() => ocrLatency(0, [{ elapsedMs }]), /Missing OCR timing/);
  }
  assert.throws(() => ocrLatency(0, []), /Missing OCR timing/);
});

test("OCR speed sample represents every primary language twice on unique pages", () => {
  const sample = latencySample(quality, primaryLanguages);
  assert.equal(sample.length, 20);
  assert.deepEqual(latencySample([...quality].reverse(), primaryLanguages), sample);
  const [, ...rest] = sample;
  assert.throws(() => latencySample(rest, primaryLanguages), /Unbalanced/);
  assert.throws(() => latencySample([rest[0], ...rest], primaryLanguages), /Unbalanced/);
  assert.throws(() => latencySample([{ ...sample[0], sha256: rest[0].sha256 }, ...rest], primaryLanguages), /Unbalanced/);
});

test("OCR ceilings compare raw times and reject silent configuration errors", () => {
  const timing = ocrLatency(450, [1, 2, 3, 5].map(elapsedMs => ({ suite: "quality", elapsedMs })));
  assert.deepEqual(overBudget(timing, latencyCeilings(["--startup-ms=450", "--p50-ms=3", "--max-ms=5"])), []);
  assert.deepEqual(overBudget(timing, latencyCeilings(["--p50-ms=2", "--p95-ms=4"])), [
    { metric: "p50", actual: 2.5, limit: 2 }, { metric: "p95", actual: 5, limit: 4 },
  ]);
  assert.throws(() => overBudget(timing, { typo: 2 }), /Missing/);
  for (const arg of ["--p95-ms=0", "--p95-ms=NaN", "--p95-ms=-3", "--p95=100", "--max-ms=1.5"]) {
    assert.throws(() => latencyCeilings([arg]), /positive/);
  }
  assert.throws(() => latencyCeilings(["--max-ms=1", "--max-ms=2"]), /distinct/);
});
