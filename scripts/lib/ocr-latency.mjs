// Measure the entire request, including decoding, IPC and output. Never
// discard a slow, rejected or inexact page to improve the distribution.
function distribution(values) {
  const sorted = values.slice().sort((a, b) => a - b);
  const n = sorted.length;
  const mid = Math.floor(n / 2);
  return {
    count: n,
    p50: (sorted[mid] + sorted[Math.floor((n - 1) / 2)]) / 2,
    p95: sorted[Math.ceil(n * 0.95) - 1],
    max: sorted[n - 1],
  };
}

export function ocrLatency(initializationMs, results) {
  if (!results.length || ![initializationMs, ...results.map(r => r.elapsedMs)]
    .every(value => Number.isFinite(value) && value >= 0)) throw new Error("Missing OCR timing");
  const bySuite = new Map();
  for (const { suite, elapsedMs } of results) {
    if (!bySuite.has(suite)) bySuite.set(suite, []);
    bySuite.get(suite).push(elapsedMs);
  }
  return {
    initializationMs,
    firstPageMs: results[0].elapsedMs,
    allMs: distribution(results.map(r => r.elapsedMs)),
    bySuiteMs: Object.fromEntries([...bySuite].map(([key, data]) => [key, distribution(data)])),
  };
}

// The same 20 unique images are sent twice, with new file and job names.
// A slow or inaccurate first pass belongs in the report.
export function latencySample(cases, languages) {
  const layouts = ["notice", "concert"];
  const sample = cases.filter(item => item.suite === "quality" && layouts.includes(item.layout));
  const keys = new Set(sample.map(item => item.language + "/" + item.layout));
  if (sample.length !== layouts.length * languages.length ||
      new Set(sample.map(item => item.sha256)).size !== sample.length ||
      languages.some(lang => layouts.some(layout => !keys.has(lang + "/" + layout)))) {
    throw new Error("Unbalanced OCR timing sample");
  }
  return sample.sort((a, b) => a.sha256.localeCompare(b.sha256));
}

export function latencyCeilings(args) {
  const limits = {};
  for (const arg of args) {
    const [, metric, raw] = /^--(startup|p50|p95|max)-ms=([1-9]\d*)$/.exec(arg) ?? [];
    if (!metric || Object.hasOwn(limits, metric) || !Number.isSafeInteger(Number(raw))) {
      throw new Error("Expected distinct positive OCR limits in milliseconds");
    }
    limits[metric] = Number(raw);
  }
  return limits;
}

export function overBudget(timing, limits) {
  const measured = { ...timing.allMs, startup: timing.initializationMs };
  return Object.entries(limits).flatMap(([metric, limit]) => {
    const actual = measured[metric];
    if (!Number.isFinite(actual)) throw new Error("Missing measured OCR latency");
    return actual > limit ? [{ metric, actual, limit }] : [];
  });
}