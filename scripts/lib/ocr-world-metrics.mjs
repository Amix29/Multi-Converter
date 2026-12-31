import assert from "node:assert/strict";
import { variants, worldLanguages, worldLayouts } from "./ocr-world.mjs";

const segmenter = new Intl.Segmenter("und", { granularity: "grapheme" });
const units = text => Array.from(segmenter.segment(text.normalize("NFC")), part => part.segment);

// Diagnostic edit distance includes spaces and line breaks. The exact page
// and ordered block comparison remains the only recognition pass condition.
export function graphemeDistance(reference, reading) {
  const a = units(reference), b = units(reading);
  let prev = Uint32Array.from({ length: a.length + 1 }, (_, i) => i);
  let next = new Uint32Array(a.length + 1);
  for (let j = 0; j < b.length; j++) {
    next[0] = j + 1;
    for (let i = 1; i <= a.length; i++) {
      next[i] = Math.min(prev[i] + 1, next[i - 1] + 1, prev[i - 1] + Number(a[i - 1] !== b[j]));
    }
    [prev, next] = [next, prev];
  }
  return { edits: prev[a.length], graphemes: a.length };
}

export function summarizeWorld(results) {
  const byLanguage = {}, byLayout = {}, byScript = {}, byDirection = {}, paired = {};
  const profiles = new Map(worldLanguages.map(x => [x.language, x]));
  const seen = new Map();
  for (const result of results) {
    if (result.suite !== "world") continue;
    const { id, language, layout, source, script, direction, expected, actual, blocks, exact } = result;
    const profile = profiles.get(language);
    assert.ok(profile && profile.script === script && profile.direction === direction &&
      worldLayouts.includes(layout) && source === (variants[layout] ?? layout) &&
      id === "world-" + language.toLowerCase() + "-" + layout, "Unexpected world result " + id);
    assert.ok(!seen.has(id), "Duplicate world result " + id);
    seen.set(id, result);
    const { edits, graphemes } = graphemeDistance(expected, actual);
    const lines = expected.split("\n");
    const cells = layout === "receipt" ? lines.filter((_, n) => n % 2).length : 0;
    const correct = cells ? lines.filter((l, n) => n % 2 && l === blocks[n]).length : 0;
    const blocksMatch = blocks.length === lines.length && lines.every((l, n) => blocks[n] === l);
    assert.equal(exact, expected === actual && blocksMatch, id + " inconsistent score");
    for (const [table, key] of [[byLanguage, language], [byLayout, layout], [byScript, script], [byDirection, direction]]) {
      const row = table[key] ??= { required: 0, exact: 0, empty: 0, blockErrors: 0, edits: 0, graphemes: 0,
        amounts: 0, correctAmounts: 0 };
      row.required++;
      row.exact += Number(exact);
      row.empty += Number(!actual.trim());
      row.blockErrors += Number(!blocksMatch);
      row.edits += edits;
      row.graphemes += graphemes;
      row.amounts += cells;
      row.correctAmounts += correct;
    }
  }
  for (const { language } of worldLanguages) {
    assert.equal(byLanguage[language]?.required, worldLayouts.length, "Incomplete world run for " + language);
    for (const [layout, source] of Object.entries(variants)) {
      const prefix = "world-" + language.toLowerCase() + "-";
      const before = seen.get(prefix + source), after = seen.get(prefix + layout);
      assert.equal(before.expected, after.expected, "Changed paired reference " + after.id);
      const pair = paired[layout] ??= { bothExact: 0, lost: 0, recovered: 0, neitherExact: 0 };
      if (before.exact) pair[after.exact ? "bothExact" : "lost"]++;
      else pair[after.exact ? "recovered" : "neitherExact"]++;
    }
  }
  return { byLanguage, byLayout, byScript, byDirection, paired };
}
