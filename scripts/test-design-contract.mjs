import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { createHash } from "node:crypto";
const root = path.resolve(import.meta.dirname, "..");
const themeDir = path.join(root, "src/styles/theme");
const css = fs.readFileSync(path.join(themeDir, "tokens.css"), "utf8");
const blocks = [...css.matchAll(/[^{}]+\{([^{}]+)\}/g)];
const actionRoles = {
  "light": {
    "--action-bg": "#b05a2b",
    "--action-hover": "#a65328",
    "--action-active": "#984820",
    "--action-on": "#fffdf7"
  },
  "dark": {
    "--action-bg": "#45763d",
    "--action-hover": "#3d6b35",
    "--action-active": "#345e2e",
    "--action-on": "#fffdf7"
  }
};
function luminance(hex) {
  const linear = hex.match(/[a-f0-9]{2}/gi).map(value => parseInt(value, 16) / 255)
    .map(value => value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4);
  return linear.reduce((sum, value, index) => sum + value * [0.2126, 0.7152, 0.0722][index], 0);
}
const measurements = [];
for (const [index, mode] of ["light", "dark"].entries()) {
  const roles = actionRoles[mode];
  for (const [name, value] of Object.entries(roles)) {
    const actual = blocks[index][1].match(new RegExp(`${name}:\\s*([^;]+);`))?.[1].trim();
    assert.equal(actual, value, `${mode} ${name}: unexpected action color`);
  }
  assert.equal(roles["--action-on"], "#fffdf7");
  for (const state of ["bg", "hover", "active"]) {
    const values = [luminance(roles[`--action-${state}`]), luminance(roles["--action-on"])].sort((a,b) => a-b);
    const ratio = (values[1] + 0.05) / (values[0] + 0.05);
    assert.ok(ratio >= 4.5, `${mode} ${state}: contrast ${ratio}`);
    measurements.push({ mode, state, contrast: Number(ratio.toFixed(3)) });
  }
}
const bridge = fs.readFileSync(path.join(root, "src/styles/tailwind.css"), "utf8");
assert.match(bridge, /prefix\(tw\)/, "Tailwind variables must be isolated from theme variables");
assert.doesNotMatch(bridge, /--text-(?:xs|sm|base|lg|xl):/, "generic Tailwind typography must remain independent");
assert.match(bridge, /--color-primary: var\(--action-bg\)/);
assert.match(bridge, /--color-primary-foreground: var\(--action-on\)/);
const desktop = fs.readFileSync(path.join(root, "src/styles/design-system.css"), "utf8");
assert.doesNotMatch(desktop, /(?:animation|transition)-duration:1ms/);
assert.match(desktop, /--vlm-motion-fast: var\(--motion-fast\)/);
assert.match(desktop, /--vlm-motion-base: var\(--motion-base\)/);
const runtimeAssets = {
  "tokens.css": "a7ec0754df668f5f5069064a57c1b59979f96980961eda3e4b139d99aee4f264",
  "assets/controls.css": "4170f70118fa130f102fec52dae810390433ef7907304299d1fe717ad9e5f0cb",
  "assets/logo.svg": "c651e54b30035692632cf6d10f9ad68561bb3620b27fdc4dbaa376042b4ee446",
  "assets/logo-dark.svg": "8fdc37e9521c1aa1207acffc64014b0ad165e34f61568306244c5e37d5d28865",
  "assets/paper-grid-light.svg": "b22c320c241e99e7a793dab3a49c25667da04cc7e0314b78a19782dbbff55ca6",
  "assets/paper-grid-dark.svg": "f15cbc644677cc87254cfc90144b83920306770324d8366591dda64f7aa9e6b9"
};
for (const [file, expected] of Object.entries(runtimeAssets)) {
  const digest = createHash("sha256").update(fs.readFileSync(path.join(themeDir, file))).digest("hex");
  assert.equal(digest, expected, 'Unexpected theme change in ' + file);
}
console.log(JSON.stringify({ designContract: "passed", measurements, indexedFiles: Object.keys(runtimeAssets).length }));
