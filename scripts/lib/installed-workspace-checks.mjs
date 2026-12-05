import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFile, stat } from "node:fs/promises";

export async function selectObjective(page, name) {
  await page.getByRole("navigation").getByRole("button", { name: /^(Accueil|Home)$/ }).click();
  await page.getByRole("button", { name }).click();
}

export async function checkCompression(page, source, capture) {
  const original = createHash("sha256").update(await readFile(source)).digest("hex");
  await page.reload();
  await page.getByRole("button", { name: /^(Compresser|Compress) / }).waitFor();
  // Observe genuine IPC responses; neither requests nor encoder results are mocked.
  await page.evaluate(() => {
    const invoke = window.__TAURI_INTERNALS__.invoke.bind(window.__TAURI_INTERNALS__);
    window.__MC_INSTALLED_EVIDENCE__ = [];
    window.__TAURI_INTERNALS__.invoke = async (command, args, ...rest) => {
      const result = await invoke(command, args, ...rest);
      if (command === "estimate_output_size" || command === "start_conversion") {
        window.__MC_INSTALLED_EVIDENCE__.push({ command, args, result });
      }
      return result;
    };
  });
  await selectObjective(page, /^(Compresser|Compress) /);
  await page.evaluate(source => window.__TAURI_INTERNALS__.invoke("plugin:event|emit", {
    event: "tauri://drag-drop", payload: { paths: [source] },
  }), source);
  await page.getByTestId("workspace-file").waitFor();
  const profile = page.getByRole("combobox", { name: /^(Profil de compression|Compression profile)/ });
  const size = page.getByTestId("size-comparison");
  const labels = [
    ["compact", /^(Compacte|Compact)$/],
    ["balanced", /^(Moyenne|Balanced)$/],
    ["high", /^(Haute|High)$/],
    ["lossless", /^(Sans perte|Lossless)$/],
  ];
  const profiles = [];
  for (const [quality, label] of labels) {
    await profile.click();
    assert.equal(await page.getByRole("option").count(), 4);
    await page.getByRole("option", { name: label }).click();
    await page.waitForFunction(quality => window.__MC_INSTALLED_EVIDENCE__.some(item =>
      item.command === "estimate_output_size" && item.args.request.qualityProfile === quality), quality,
    { timeout: 120_000 });
    await size.locator('strong:not(.pending)').waitFor();
    const measured = await page.evaluate(quality => window.__MC_INSTALLED_EVIDENCE__.find(item =>
      item.command === "estimate_output_size" && item.args.request.qualityProfile === quality), quality);
    assert.equal(measured.args.request.operation, "compress");
    assert.equal(measured.result.estimated, false);
    assert(measured.result.outputBytes <= measured.result.inputBytes);
    profiles.push({ quality, ...measured.result, displayed: await size.innerText() });
  }
  await capture("compression-profiles");
  await page.getByRole("button", { name: /^(Compresser|Compress)$/ }).click();
  await page.getByRole("heading", { name: /^(Compression terminée|Compression complete)$/ }).waitFor({ timeout: 120_000 });
  const conversion = await page.evaluate(() => window.__MC_INSTALLED_EVIDENCE__.find(item => item.command === "start_conversion"));
  assert(conversion, "The UI must launch the real compression command");
  assert.equal(conversion.args.job.operation, "compress");
  assert.equal(conversion.args.job.qualityProfile, "lossless");
  assert.equal(conversion.result.outputBytes, profiles.at(-1).outputBytes);
  assert.equal((await stat(conversion.result.outputPath)).size, conversion.result.outputBytes);
  assert.equal(createHash("sha256").update(await readFile(source)).digest("hex"), original);
  await capture("compression-result");
  return { profiles, inputBytes: conversion.result.inputBytes, outputBytes: conversion.result.outputBytes, originalUnchanged: true };
}
