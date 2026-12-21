import assert from "node:assert/strict";

// Shared by the local generator and the PR writer. Only validated extensions,
// fixed category labels and calculated counts can enter the Markdown.
export function renderCatalog(entries, source) {
  assert(Array.isArray(entries) && entries.length > 0, "Empty format registry");
  const ids = new Set(), extensions = new Set();
  for (const entry of entries) {
    assert(typeof entry.id === "string" && /^[a-z0-9-]+$/.test(entry.id) && !ids.has(entry.id));
    ids.add(entry.id);
    assert(typeof entry.category === "string" && Array.isArray(entry.extensions) && entry.extensions.length);
    for (const ext of entry.extensions) {
      assert(typeof ext === "string" && /^[a-z0-9]+$/.test(ext) && !extensions.has(ext), "Invalid extension");
      extensions.add(ext);
    }
    assert(Array.isArray(entry.routes) && typeof entry.compression === "boolean");
  }
  for (const entry of entries) {
    for (const route of entry.routes) {
      assert(ids.has(route.target) && typeof route.macos === "boolean", "Invalid format route");
    }
  }
  const platforms = ["windows-x64", "macos-aarch64", "linux-x64"];
  const formats = entries.map(({ routes, ...format }) => {
    const merged = new Map();
    for (const { macos, ...route } of routes) {
      const key = JSON.stringify(route);
      const item = merged.get(key) ?? { ...route, platforms: [] };
      item.platforms.push(...platforms.filter(p => p.startsWith("macos") === macos));
      merged.set(key, item);
    }
    const conversions = [...merged.values()];
    for (const route of conversions) route.platforms = platforms.filter(p => route.platforms.includes(p));
    const self = conversions.filter(r => r.target === format.id);
    assert.equal(self.length, Number(format.compression), format.id);
    return { ...format, compression: self[0] ?? null, conversions: conversions.filter(r => r.target !== format.id) };
  });
  const counts = Object.fromEntries(platforms.map(p => [p,
    formats.flatMap(f => f.conversions).filter(r => r.platforms.includes(p)).length]));
  const total = formats.reduce((n, f) => n + f.extensions.length, 0);
  // Keep each route on one line so that adding a conversion yields a small diff.
  const header = JSON.stringify({ schemaVersion: 1, platforms, counts }, null, 2).slice(0, -2);
  const rows = formats.map(({ conversions, ...format }) => {
    const fields = Object.entries(format).map(([key, value]) => '      "' + key + '": ' + JSON.stringify(value));
    const routes = conversions.map(route => "        " + JSON.stringify(route));
    return '    {\n' + fields.join(",\n") + ',\n      "conversions": [\n' + routes.join(",\n") + '\n      ]\n    }';
  });
  const json = header + ',\n  "formats": [\n' + rows.join(",\n") + '\n  ]\n}\n';
  assert.deepEqual(JSON.parse(json).formats, formats);
  const labels = { documents: "Documents", images: "Images", audio: "Audio", video: "Video" };
  const categories = Object.groupBy(formats, f => f.category);
  const begin = "<!-- formats:start -->", end = "<!-- formats:end -->";
  const block = [
    begin,
    "**" + formats.length + " formats · " + total + " recognized extensions**",
    "",
    "| Type | File extensions |",
    "| --- | --- |",
    ...Object.entries(categories).map(([id, entries]) => {
      assert(Object.hasOwn(labels, id), "Missing category label: " + id);
      const exts = entries.flatMap(f => f.extensions).map(ext => "`" + ext + "`").join(" ");
      return "| " + labels[id] + " | " + exts + " |";
    }),
    "",
    "**Conversion pairs** — " + platforms.map((p, i) => ["Windows", "macOS", "Linux"][i] + " " + counts[p]).join(" · ") + ".",
    "Counts exclude same-format compression. Some outputs depend on the input file and available engines.",
    "",
    "[Format catalog](catalog/formats.json) · [How to read it](catalog/README.md)",
    end,
  ].join("\n");
  const a = source.indexOf(begin), b = source.indexOf(end);
  assert(a >= 0 && b > a && a === source.lastIndexOf(begin) && b === source.lastIndexOf(end),
    "Expected one ordered pair of format markers");
  const markdown = source.slice(0, a) + block.replaceAll("\n", source.includes("\r\n") ? "\r\n" : "\n") + source.slice(b + end.length);
  return { json, markdown, counts, total, formats };
}
