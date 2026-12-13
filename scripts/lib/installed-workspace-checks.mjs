import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { execFileSync } from "node:child_process";
import { readFile, readdir, stat } from "node:fs/promises";
import path from "node:path";

export async function selectObjective(page, name) {
  await page.getByRole("navigation").getByRole("button", { name: /^(Accueil|Home)$/ }).click();
  await page.getByRole("button", { name }).click();
}

export async function checkVideoProfile(page, executable, source, capture, tempRoot) {
  await page.reload();
  await page.getByRole("button", { name: /^(Convertir|Convert) / }).waitFor();
  await selectObjective(page, /^(Convertir|Convert) /);
  const checksum = createHash("sha256").update(await readFile(source)).digest("hex");
  await page.evaluate(source => window.__TAURI_INTERNALS__.invoke("plugin:event|emit", {
    event: "tauri://drag-drop", payload: { paths: [source] },
  }), source);
  await page.getByTestId("workspace-file").waitFor({ timeout: 120_000 });
  await page.getByTestId("workspace-file").getByRole("combobox", { name: /^(Format de sortie|Output format)/ }).click();
  await page.getByRole("option", { name: /^WebM$/i }).click();
  await page.getByRole("button", { name: /^(Réglages vidéo|Video settings)$/ }).click();
  const dialog = page.getByRole("dialog", { name: /^(Réglages vidéo|Video settings)$/ });
  await dialog.getByRole("combobox", { name: /^(Profil d’encodage|Encoding profile)$/ }).click();
  await dialog.getByRole("option", { name: /^Profile 2/ }).click();
  await capture("video-profile");
  await dialog.getByRole("button", { name: /^(Appliquer|Apply)$/ }).click();
  await dialog.waitFor({ state: "hidden", timeout: 30_000 });
  await page.getByText(/^VP9 · 2$/).waitFor();
  const maximumSize = /^(Taille maximale|Maximum size)(?: (?:Mo|MB))?$/;
  const sizeLimit = page.getByTestId("workspace-file").getByRole("spinbutton", { name: maximumSize });
  const start = page.getByRole("button", { name: /^(Convertir|Convert)$/ });
  await sizeLimit.fill("0");
  assert(await start.isDisabled(), "An invalid quick size limit must block conversion");
  await sizeLimit.fill("1");
  assert(await start.isEnabled(), "A valid quick size limit must re-enable conversion");
  assert.equal(await sizeLimit.inputValue(), "1");
  await page.getByRole("button", { name: /^(Réglages vidéo|Video settings)$/ }).click();
  await capture("video-size-advanced");
  assert.equal(await dialog.getByRole("spinbutton", { name: maximumSize }).inputValue({ timeout: 5000 }), "1");
  await dialog.getByRole("button", { name: /^(Appliquer|Apply)$/ }).click();
  await dialog.waitFor({ state: "hidden", timeout: 30_000 });
  assert.equal(await sizeLimit.inputValue(), "1");
  await capture("video-size-limit");
  const before = new Set(await readdir(tempRoot));
  await start.click();
  await page.getByRole("heading", { name: /^(Conversion terminée|Conversion finished)$/ }).waitFor({ timeout: 120_000 });
  const outputs = [];
  for (const entry of (await readdir(tempRoot)).filter(name => !before.has(name) && name.startsWith("multi-converter-"))) {
    const root = path.join(tempRoot, entry);
    for (const file of await readdir(root, { recursive: true })) {
      if (file.endsWith(".webm")) outputs.push(path.join(root, file));
    }
  }
  assert.equal(outputs.length, 1, "The installed app must produce one WebM output");
  const streams = JSON.parse(execFileSync(path.join(path.dirname(executable), "ffprobe.exe"), [
    "-v", "error", "-show_entries", "stream=codec_name,profile,pix_fmt", "-of", "json", outputs[0],
  ], { encoding: "utf8", windowsHide: true })).streams;
  assert(streams.some(track => track.codec_name === "vp9" && track.profile === "Profile 2" && track.pix_fmt === "yuv420p10le"));
  assert.equal(createHash("sha256").update(await readFile(source)).digest("hex"), checksum);
  const outputBytes = (await stat(outputs[0])).size;
  assert(outputBytes > 0 && outputBytes <= 1_000_000, `Video size ceiling exceeded: ${outputBytes}`);
  return { codec: "vp9", profile: 2, pixelFormat: "yuv420p10le", outputBytes, maxBytes: 1_000_000 };
}

export async function checkCompression(page, source, capture, tempRoot) {
  const original = createHash("sha256").update(await readFile(source)).digest("hex");
  await page.reload();
  await page.getByRole("button", { name: /^(Compresser|Compress) / }).waitFor();
  await selectObjective(page, /^(Compresser|Compress) /);
  await page.evaluate(source => window.__TAURI_INTERNALS__.invoke("plugin:event|emit", {
    event: "tauri://drag-drop", payload: { paths: [source] },
  }), source);
  await page.getByTestId("workspace-file").waitFor({ timeout: 120_000 });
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
