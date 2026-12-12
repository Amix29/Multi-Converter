import assert from "node:assert/strict";
import { readFile, readdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { selectObjective } from "./installed-workspace-checks.mjs";

export async function checkIcons(page, source, temp, evidence) {
  const results = [];
  for (const bitDepth of [32, 8]) {
    const sizes = [16, 32, 48, 64, 128];
    if (bitDepth === 32) sizes.push(256);
    await page.reload();
    await page.getByRole("button", { name: /^(Convertir|Convert) / }).waitFor();
    await selectObjective(page, /^(Convertir|Convert) /);
    await page.evaluate(
      (source) =>
        window.__TAURI_INTERNALS__.invoke("plugin:event|emit", {
          event: "tauri://drag-drop",
          payload: { paths: [source] },
        }),
      source,
    );
    // Reload also starts the full installed resource verification.
    await page.getByTestId("workspace-file").waitFor({ timeout: 120_000 });
    await page
      .getByTestId("workspace-file")
      .getByRole("combobox", { name: /^(Format de sortie|Output format)/ })
      .click();
    await page.getByRole("option", { name: "ICO", exact: true }).click();
    const options = page.getByTestId("icon-options");
    if (bitDepth === 8)
      await options.getByRole("button", { name: /8 bits/ }).click();
    const largest = options.getByRole("button", {
      name: "256 px",
      exact: true,
    });
    // A sole selection has aria-disabled to prevent deselecting the last size.
    assert.equal(
      await largest.evaluate((button) => button.disabled),
      bitDepth === 8,
    );
    for (const n of sizes) {
      const button = options.getByRole("button", {
        name: n + " px",
        exact: true,
      });
      if ((await button.getAttribute("aria-pressed")) !== "true")
        await button.click();
    }
    // Do not race the application's single native sizing slot with a second
    // estimate. Compute the directory, DIB, palette, pixels and padded mask.
    const expectedBytes = sizes.reduce(
      (bytes, n) =>
        bytes +
        16 +
        40 +
        (bitDepth === 8 ? 1024 : 0) +
        (n * n * bitDepth) / 8 +
        Math.ceil(n / 32) * 4 * n,
      6,
    );
    const display = page.getByTestId("size-comparison");
    const rounded = Math.round(expectedBytes / 1024);
    await display
      .locator("strong:not(.pending)")
      .filter({ hasText: new RegExp("^" + rounded + " (Ko|KB)$") })
      .waitFor({ timeout: 60_000 });
    await page.screenshot({
      path: path.join(evidence, "ico-" + bitDepth + ".png"),
    });
    const before = new Set(await readdir(temp));
    await page.getByRole("button", { name: /^(Convertir|Convert)$/ }).click();
    await page
      .getByRole("heading", {
        name: /^(Conversion terminée|Conversion finished)$/,
      })
      .waitFor({ timeout: 120_000 });
    const outputs = [];
    for (const dir of (await readdir(temp)).filter(
      (name) => !before.has(name) && name.startsWith("multi-converter-"),
    )) {
      const root = path.join(temp, dir);
      for (const file of await readdir(root, { recursive: true })) {
        if (file.endsWith(".ico")) outputs.push(path.join(root, file));
      }
    }
    assert.equal(outputs.length, 1);
    const data = await readFile(outputs[0]);
    assert.equal(data.length, expectedBytes);
    assert.equal(data.readUInt32LE(0), 65536);
    assert.equal(data.readUInt16LE(4), sizes.length);
    let offset = 6 + sizes.length * 16;
    for (const [i, n] of sizes.entries()) {
      const at = 6 + 16 * i;
      assert.equal(data[at] || 256, n);
      assert.equal(data[at + 1] || 256, n);
      assert.equal(data.readUInt16LE(at + 6), bitDepth);
      assert.equal(data.readUInt32LE(at + 12), offset);
      assert.equal(data.readUInt32LE(offset + 4), n);
      assert.equal(data.readUInt32LE(offset + 8), 2 * n);
      assert.equal(data.readUInt16LE(offset + 14), bitDepth);
      offset += data.readUInt32LE(at + 8);
    }
    assert.equal(offset, data.length);
    await writeFile(path.join(evidence, "sample-" + bitDepth + ".ico"), data);
    results.push({ sizes, bitDepth, bytes: data.length });
  }
  return results;
}

// Check every nonempty subset against files produced by installed Rust code.
export async function checkIconMatrix(invoke, outputDir) {
  const inputPath = path.resolve("tests/fixtures/formats/sample.png");
  const request = (icoSettings, targetFormat = "ico") => ({
    id: "size-" + crypto.randomUUID(),
    inputPath,
    targetFormat,
    operation: "convert",
    qualityProfile: "balanced",
    icoSettings,
  });
  const convert = (params) =>
    invoke("start_conversion", {
      job: { ...params, id: "icon-" + crypto.randomUUID(), outputDir },
    });
  let converted = 0;
  let rejected = 0;
  for (const bitDepth of [8, 32]) {
    const allowed = [16, 32, 48, 64, 128];
    if (bitDepth === 32) allowed.push(256);
    for (let mask = 1; mask < 1 << allowed.length; mask++) {
      const sizes = allowed.filter((_, n) => mask & (1 << n));
      const params = request({ sizes, bitDepth });
      const estimate = await invoke("estimate_output_size", {
        request: params,
      });
      assert.equal(estimate.estimated, false);
      const { outputPath } = await convert(params);
      const bytes = await readFile(outputPath);
      assert.equal(estimate.outputBytes, bytes.length);
      assert.equal(bytes.readUInt16LE(4), sizes.length);
      for (const [i, size] of sizes.entries()) {
        const offset = 6 + 16 * i;
        assert.equal(bytes[offset] || 256, size);
        assert.equal(bytes[offset + 1] || 256, size);
        assert.equal(bytes.readUInt16LE(offset + 6), bitDepth);
      }
      converted++;
    }
  }
  for (const params of [
    request({ sizes: [], bitDepth: 8 }),
    request({ sizes: [16, 16], bitDepth: 32 }),
    request({ sizes: [256], bitDepth: 8 }),
    request({ sizes: [17], bitDepth: 32 }),
    request({ sizes: [48], bitDepth: 24 }),
    request({ sizes: [48], bitDepth: 32 }, "jpg"),
  ]) {
    await assert.rejects(
      invoke("estimate_output_size", { request: params }),
      /ICO/,
    );
    await assert.rejects(convert(params), /ICO/);
    rejected++;
  }
  return { converted, rejected };
}
