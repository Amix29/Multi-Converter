import { expect, test, type Locator, type Page } from "@playwright/test";

async function open(page: Page, query: string) {
  await page.goto(`/?${query}`);
  await page.getByRole("button", { name: "Convertir Changer le format de vos fichiers." }).click();
  await page.getByRole("button", { name: "Parcourir", exact: true }).click();
}

async function choose(dialog: Locator, field: string, value: string) {
  await dialog.getByRole("combobox", { name: field, exact: true }).click();
  await dialog.getByRole("option", { name: value, exact: true }).click();
}

test("audio settings save, reload, rename and apply across the selected files", async ({ page }, info) => {
  await open(page, "mockPresetAudio=1");
  const rows = page.getByTestId("workspace-file");
  await rows.first().getByRole("button", { name: "Réglages audio" }).click();
  const audio = page.getByRole("dialog", { name: "Réglages audio" });
  const presets = audio.getByRole("combobox", { name: "Préréglages" });
  await presets.press("ArrowDown");
  await audio.getByRole("group", { name: "Préréglages intégrés" }).getByRole("option", { name: "Montage · WAV" }).click();
  await choose(audio, "Profondeur", "32 bits flottants");
  await audio.getByRole("button", { name: "Enregistrer le préréglage" }).click();
  const name = audio.getByRole("textbox", { name: "Nom du préréglage" });
  await name.fill("Studio 32");
  await name.press("Enter");
  await expect(audio.getByRole("combobox", { name: "Préréglages" })).toHaveText("Studio 32");
  await page.screenshot({ path: info.outputPath("audio-preset.png") });
  await open(page, "mockPresetAudio=1");
  await page.getByRole("button", { name: "Réglages groupés", exact: true }).click();
  await page.getByRole("dialog", { name: "Réglages groupés" }).getByRole("button", { name: "Réglages audio" }).click();
  await choose(audio, "Préréglages", "Studio 32");
  await audio.getByRole("button", { name: "Actions du préréglage" }).click();
  await audio.getByRole("menuitem", { name: "Renommer" }).click();
  await name.fill("Studio final");
  await name.press("Enter");
  const actions = audio.getByRole("button", { name: "Actions du préréglage" });
  await expect(actions).toBeFocused();
  await actions.press("ArrowDown");
  await audio.getByRole("menuitem", { name: "Supprimer" }).click();
  await expect(audio.getByText("Supprimer « Studio final » ?")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(actions).toBeFocused();
  await presets.click();
  await expect(audio.getByRole("group", { name: "Mes préréglages" }).getByRole("option", { name: "Studio final" })).toBeVisible();
  await page.keyboard.press("Escape");
  await audio.getByRole("button", { name: "Appliquer" }).click();
  await expect(audio).toHaveCount(0);
  for (const row of await rows.all()) await expect(row.getByText("WAV · 48 kHz · 32 bits flottants", { exact: true })).toBeVisible();
});

test("an incompatible file prevents applying the audio settings to the entire batch", async ({ page }) => {
  await open(page, "mockPresetAudio=1&mockPresetRejection=1");
  await page.getByRole("button", { name: "Réglages groupés", exact: true }).click();
  await page.getByRole("dialog", { name: "Réglages groupés" }).getByRole("button", { name: "Réglages audio" }).click();
  const audio = page.getByRole("dialog", { name: "Réglages audio" });
  await choose(audio, "Préréglages", "Montage · WAV");
  await audio.getByRole("button", { name: "Appliquer" }).click();
  await expect(audio.getByRole("alert")).toContainText("Voix.mp3");
  await audio.getByRole("button", { name: "Annuler" }).click();
  await expect(page.getByText("WAV · 48 kHz · 24 bits", { exact: true })).toHaveCount(0);
});

test("image presets fit the screen and return to simple quality when reset", async ({ page }, info) => {
  await open(page, "mockOcrImage=1");
  const row = page.getByTestId("workspace-file");
  await row.getByRole("button", { name: "Réglages image" }).click();
  const image = page.getByRole("dialog", { name: "Réglages image" });
  await choose(image, "Préréglages", "Web · WebP");
  await image.getByRole("spinbutton", { name: "Largeur maximale" }).fill("1280");
  await expect(image.getByRole("combobox", { name: "Préréglages" })).toHaveText("Personnalisé");
  const width = await image.evaluate((element) => element.getBoundingClientRect().right <= innerWidth);
  expect(width).toBe(true);
  await page.screenshot({ path: info.outputPath("image-preset.png") });
  await image.getByRole("button", { name: "Appliquer" }).click();
  await expect(row.getByText(/WEBP · 1280 × 1920 px/)).toBeVisible();
  await row.getByRole("button", { name: "Réglages image" }).click();
  await image.getByRole("button", { name: "Revenir aux réglages simples" }).click();
  await expect(row.getByText(/WEBP · 1280 × 1920 px/)).toHaveCount(0);
  await row.getByRole("combobox", { name: /^Format de sortie/ }).click();
  await page.getByRole("option", { name: /^JPEG/ }).click();
  await expect(row.getByRole("combobox", { name: /^Qualité de sortie/ })).toBeVisible();
});

test("a searchable PDF is selectable as PDF output and reset restores a regular target", async ({ page }) => {
  await open(page, "mockOcrPdf=1");
  const button = page.getByRole("button", { name: "Réglages PDF" });
  await button.click();
  const pdf = page.getByRole("dialog", { name: "Réglages PDF" });
  await choose(pdf, "Préréglages", "PDF interrogeable");
  await choose(pdf, "Confiance minimale", "75 %");
  await pdf.getByRole("button", { name: "Appliquer" }).click();
  await expect(page.getByTestId("workspace-file").first().getByText("PDF interrogeable · 75 %", { exact: true })).toBeVisible();
  await button.click();
  await pdf.getByRole("button", { name: "Revenir aux réglages simples" }).click();
  await expect(page.getByText("PDF interrogeable", { exact: true })).toHaveCount(0);
});
