import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { readFile, readdir, stat } from "node:fs/promises";
import path from "node:path";

export async function selectObjective(page, name) {
  await page.getByRole("navigation").getByRole("button", { name: /^(Accueil|Home)$/ }).click();
  await page.getByRole("button", { name }).click();
}

export async function checkCompression(page, source, capture, tempRoot) {
  const original = createHash("sha256").update(await readFile(source)).digest("hex");
  await page.reload();
  await page.getByRole("button", { name: /^(Compresser|Compress) / }).waitFor();
  await selectObjective(page, /^(Compresser|Compress) /);
  await page.evaluate(source => window.__TAURI_INTERNALS__.invoke("plugin:event|emit", {
    event: "tauri://drag-drop", payload: { paths: [source] },
  }), source);
  await page.getByTestId("workspace-file").waitFor();
  const profile = page.getByRole("combobox", { name: /^(Profil de compression|Compression profile)/ });
  const size = page.getByTestId("size-comparison");
  const labels = [
    ["compact", /^(Compacte|Compact)$/],
    ["balanced", /^(Moyenne|Balanced \(recommended\))$/],
    ["high", /^(Haute|High quality)$/],
    ["lossless", /^(Sans perte|Lossless)$/],
  ];
  const profiles = [];
  for (const [quality, label] of labels) {
    await profile.click();
    assert.equal(await page.getByRole("option").count(), 4);
    await page.getByRole("option", { name: label }).click();
    await size.locator("small").filter({ hasText: /^(Calculée|Calculated|Aucun gain avec ce profil|No reduction with this profile)$/i })
      .waitFor({ timeout: 45_000 }).catch(async error => {
        await capture(`compression-${quality}-failed`);
        throw new Error(`Compression ${quality}: ${await size.innerText()}`, { cause: error });
      });
    const measured = await page.evaluate(request =>
      window.__TAURI_INTERNALS__.invoke("estimate_output_size", { request }),
    { id: `size-${randomUUID()}`, inputPath: source, targetFormat: "png",
      qualityProfile: quality, mediaMode: "convert", operation: "compress" });
    assert.equal(measured.estimated, false);
    assert.equal(measured.inputBytes, (await stat(source)).size);
    assert(measured.outputBytes <= measured.inputBytes);
    const kib = measured.outputBytes / 1024;
    const displayed = kib >= 1 ? kib.toFixed(kib >= 10 ? 0 : 1) : String(measured.outputBytes);
    const expectedSize = new RegExp(`^${displayed.replace(".", "\\.")} (?:Ko|KB|o|B)$`, "i");
    await size.locator("strong:not(.pending)").filter({ hasText: expectedSize }).waitFor({ timeout: 15_000 }).catch(async error => {
      await capture(`compression-${quality}-mismatch`);
      throw new Error(`Compression ${quality}: expected ${measured.outputBytes} bytes, displayed "${await size.innerText()}"`, { cause: error });
    });
    profiles.push({ quality, ...measured, displayed: await size.innerText() });
  }
  await capture("compression-profiles");
  const before = new Set(await readdir(tempRoot));
  await page.getByRole("button", { name: /^(Compresser|Compress)$/ }).click();
  await page.getByRole("heading", { name: /^(Compression terminée|Compression complete)$/ }).waitFor({ timeout: 120_000 });
  const folders = (await readdir(tempRoot)).filter(name => !before.has(name) && name.startsWith("multi-converter-"));
  const candidates = [];
  for (const folder of folders) {
    const root = path.join(tempRoot, folder);
    for (const file of await readdir(root, { recursive: true })) {
      if (path.basename(file) === path.basename(source)) candidates.push(path.join(root, file));
    }
  }
  assert.equal(candidates.length, 1, "The app must produce one compressed PNG");
  const outputBytes = (await stat(candidates[0])).size;
  assert.equal(outputBytes, profiles.at(-1).outputBytes);
  assert.equal(createHash("sha256").update(await readFile(source)).digest("hex"), original);
  await capture("compression-result");
  return { profiles, inputBytes: profiles.at(-1).inputBytes, outputBytes, originalUnchanged: true };
}
