import assert from "node:assert/strict";
import fs from "node:fs";
import { createRequire } from "node:module";
import merge from "../vendor/config-merge/index.cjs";
const require = createRequire(import.meta.url);
const pluginRequire = createRequire(
  require.resolve("@sveltejs/vite-plugin-svelte"),
);
const installedPath = pluginRequire.resolve("deepmerge");
const installedMerge = pluginRequire("deepmerge");
// Worktrees may share node_modules: function identity depends on realpath, not bytes.
assert.equal(
  fs.readFileSync(installedPath, "utf8"),
  fs.readFileSync(
    new URL("../vendor/config-merge/index.cjs", import.meta.url),
    "utf8",
  ),
  "The Vite plugin must resolve the exact patched module source",
);
for (const candidate of [merge, installedMerge]) {
  const malicious = JSON.parse(
    '{"__proto__":{"poisoned":true},"constructor":{"prototype":{"poisoned":true}},"nested":{"__proto__":{"poisoned":true},"valid":1}}',
  );
  for (const result of [
    candidate({}, malicious),
    candidate(malicious, {}),
    candidate({ nested: {} }, malicious),
  ]) {
    assert.equal(Object.getPrototypeOf(result), Object.prototype);
    assert.equal(result.poisoned, undefined);
    assert.equal(Object.hasOwn(result, "__proto__"), false);
    assert.equal(Object.hasOwn(result, "constructor"), false);
    assert.equal(result.nested.valid, 1);
    assert.equal(Object.getPrototypeOf(result.nested), Object.prototype);
  }
  assert.equal({}.poisoned, undefined);
  const preprocess = () => {};
  const symbol = Symbol("config");
  const result = candidate(
    {
      compilerOptions: { dev: false },
      include: ["old"],
      preprocess,
      [symbol]: 1,
    },
    { compilerOptions: { runes: true }, include: ["new"], [symbol]: 2 },
    { arrayMerge: (_old, next) => next },
  );
  assert.deepEqual(result.compilerOptions, { dev: false, runes: true });
  assert.deepEqual(result.include, ["new"]);
  assert.equal(result.preprocess, preprocess);
  assert.equal(result[symbol], 2);
  assert.deepEqual(candidate.all([{ a: 1 }, { b: 2 }]), { a: 1, b: 2 });
}
console.log(
  "Configuration merge passed: source/target/nested prototype payloads, arrays, functions, symbols and ordinary Svelte options",
);
