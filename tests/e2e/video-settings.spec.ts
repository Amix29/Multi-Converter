
import { expect, test, type Locator, type Page } from "@playwright/test";
import { defaultVideo } from "../../src/app/workspace/videoSettings";

async function choose(dialog: Locator, field: string, option: RegExp) {
  await dialog.getByRole("combobox", { name: field, exact: true }).click();
  await dialog.getByRole("option", { name: option }).click();
}

async function open(page: Page) {
  await page.goto("/?mockMediaFiles=1");
  await page.getByRole("button", { name: "Convertir Changer le format de vos fichiers." }).click();
  await page.getByRole("button", { name: "Parcourir", exact: true }).click();
}

test("keeps the previous quality after applying a ceiling from advanced settings", async ({ page }) => {
  await open(page);
  const row = page.getByTestId("workspace-file").first();
  const profile = row.getByRole("combobox", { name: /^Qualité de sortie/ });
  await profile.click();
  await page.getByRole("option", { name: "Haute", exact: true }).click();
  const limit = row.getByRole("spinbutton", { name: "Taille maximale" });
  await limit.fill("12");
  await row.getByRole("button", { name: "Réglages vidéo" }).click();
  const advanced = page.getByRole("dialog", { name: "Réglages vidéo" });
  await advanced.getByRole("spinbutton", { name: "Taille maximale" }).fill("8");
  await advanced.getByRole("button", { name: "Appliquer", exact: true }).click();
  await expect(limit).toHaveValue("8");
  await limit.clear();
  await expect(profile).toHaveText("Haute");
});

test("a batch quality change and a compatible container keep the existing ceilings", async ({ page }) => {
  await open(page);
  const first = page.getByTestId("workspace-file").first();
  const limit = first.getByRole("spinbutton", { name: "Taille maximale" });
  await limit.fill("12");
  await page.getByRole("button", { name: "Réglages groupés", exact: true }).click();
  const bulk = page.getByRole("dialog", { name: "Réglages groupés" });
  await bulk.getByRole("combobox", { name: /^Qualité de sortie/ }).click();
  await page.getByRole("option", { name: "Haute", exact: true }).click();
  await bulk.getByRole("button", { name: "Appliquer aux fichiers compatibles" }).click();
  await expect(limit).toHaveValue("12");
  await first.getByRole("combobox", { name: /^Format de sortie/ }).click();
  await page.getByRole("option", { name: /^WebM/i }).click();
  await expect(limit).toHaveValue("12");
  await first.getByRole("button", { name: "Réglages vidéo" }).click();
  const advanced = page.getByRole("dialog", { name: "Réglages vidéo" });
  await choose(advanced, "Format de sortie", /^MKV$/i);
  await choose(advanced, "Codec vidéo", /^H\.264/);
  await expect(advanced.getByRole("spinbutton", { name: "Taille maximale" })).toHaveValue("12");
  await advanced.getByRole("button", { name: "Fermer", exact: true }).click();
  await limit.clear();
  await expect(first.getByRole("combobox", { name: /^Qualité de sortie/ })).toHaveText("Haute");
});

test("an invalid ceiling remains visible and blocks a virtualized batch", async ({ page }) => {
  await page.goto("/?mockLargeBatch=60&mockLargeVideoBatch=1");
  await page.getByRole("button", { name: /^Convertir / }).click();
  await page.getByRole("button", { name: "Parcourir", exact: true }).click();
  const list = page.getByTestId("workspace-table");
  const first = list.getByTestId("workspace-file").filter({ hasText: "conversion-0001.mp4" });
  const limit = first.getByRole("spinbutton", { name: "Taille maximale" });
  await limit.fill("0");
  await list.evaluate((element) => { element.scrollTop = element.scrollHeight; });
  await expect(first).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Convertir", exact: true })).toBeDisabled();
  await list.evaluate((element) => { element.scrollTop = 0; });
  await expect(limit).toHaveValue("0");
  await limit.fill("6");
  await expect(page.getByRole("button", { name: "Convertir", exact: true })).toBeEnabled();
});

for (const goal of ["Convertir", "Compresser"] as const) {
  test(`maximum video size is shared with advanced settings for ${goal}`, async ({ page }) => {
    await page.goto("/?mockMediaFiles=1");
    await page.getByRole("button", { name: new RegExp(`^${goal} `) }).click();
    await page.getByRole("button", { name: "Parcourir", exact: true }).click();
    const row = page.getByTestId("workspace-file").first();
    const limit = row.getByRole("spinbutton", { name: "Taille maximale" });
    const quality = row.getByRole("combobox", { name: /^(Profil de compression|Qualité de sortie)/ });
    await expect(limit).toHaveValue("");
    expect((await limit.boundingBox())!.y).toBeLessThan((await quality.boundingBox())!.y);
    await limit.fill("0");
    expect(await limit.evaluate((el: HTMLInputElement) => el.validity.rangeUnderflow)).toBe(true);
    await expect(page.getByRole("button", { name: goal, exact: true })).toBeDisabled();
    await limit.fill("12");
    await limit.fill("100001");
    const advanced = row.getByRole("button", { name: "Réglages vidéo", exact: true });
    await advanced.click();
    const dialog = page.getByRole("dialog", { name: "Réglages vidéo" });
    await expect(dialog.getByRole("combobox", { name: "Contrôle du débit" })).toHaveText("Taille maximale");
    const advancedLimit = dialog.getByRole("spinbutton", { name: "Taille maximale" });
    await expect(advancedLimit).toHaveValue("12");
    await dialog.getByRole("button", { name: "Appliquer" }).click();
    await expect(dialog).toHaveCount(0);
    await expect(limit).toHaveValue("12");
    await expect(page.getByRole("button", { name: goal, exact: true })).toBeEnabled();
    await advanced.click();
    await advancedLimit.fill("8");
    await dialog.getByRole("button", { name: "Appliquer" }).click();
    await expect(dialog).toHaveCount(0);
    await expect(limit).toHaveValue("8");
    await limit.clear();
    await expect(quality).toBeVisible();
    await expect(page.getByTestId("workspace-file").nth(1).getByRole("spinbutton", { name: "Taille maximale" })).toHaveValue("");
  });
}

test("saved presets can be renamed and deleted without changing their video settings", async ({ page }) => {
  const settings = { ...defaultVideo("webm"), profile: "2", value: 31 };
  await page.addInitScript((settings) => {
    const key = "multi-converter-video-presets-v1";
    if (localStorage.getItem(key) === null) {
      localStorage.setItem(key, JSON.stringify([
        { name: "Essai vidéo", target: "webm", settings },
        { name: "Autre profil", target: "webm", settings: { ...settings, value: 19 } },
      ]));
    }
  }, settings);
  const opener = page.getByTestId("workspace-file").first().getByRole("button", { name: "Réglages vidéo", exact: true });
  const dialog = page.getByRole("dialog", { name: "Réglages vidéo", exact: true });
  const more = dialog.getByRole("button", { name: "Actions du préréglage" });
  await open(page);
  await opener.click();
  await expect(more).toHaveCount(0);
  await choose(dialog, "Préréglages", /^Essai vidéo$/);
  await more.press("ArrowDown");
  await dialog.getByRole("menuitem", { name: "Renommer" }).press("Enter");
  const name = dialog.getByRole("textbox", { name: "Nom du préréglage" });
  await expect(name).toBeFocused();
  await expect(name).toHaveValue("Essai vidéo");
  await name.fill("Autre profil");
  await name.press("Enter");
  await expect(name).toHaveAttribute("aria-invalid", "true");
  await expect(dialog.getByRole("combobox", { name: "Préréglages" })).toHaveText("Essai vidéo");
  await name.fill("  Livraison Web  ");
  await name.press("Enter");
  await expect(more).toBeFocused();
  await expect(dialog.getByRole("combobox", { name: "Préréglages" })).toHaveText("Livraison Web");

  await open(page);
  await opener.click();
  await choose(dialog, "Préréglages", /^Livraison Web$/);
  await expect(dialog.getByRole("combobox", { name: "Profil d’encodage" })).toHaveText(/Profile 2/);
  await expect(dialog.getByRole("spinbutton", { name: "CRF" })).toHaveValue("31");
  await more.click();
  await dialog.getByRole("menuitem", { name: "Supprimer" }).click();
  await expect(dialog.getByText("Supprimer « Livraison Web » ?")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(more).toBeFocused();
  await more.click();
  await dialog.getByRole("menuitem", { name: "Supprimer" }).click();
  await dialog.getByRole("button", { name: "Supprimer", exact: true }).click();
  await expect(dialog.getByRole("spinbutton", { name: "CRF" })).toHaveValue("31");
  await dialog.getByRole("combobox", { name: "Préréglages" }).click();
  await expect(dialog.getByRole("option", { name: /^Livraison Web$/ })).toHaveCount(0);
  await expect(dialog.getByRole("option", { name: /^Autre profil$/ })).toBeVisible();
});

test("unavailable VP9 depth is hidden while WebM retains AV1 Main 10", async ({ page }) => {
  await page.goto("/?mockMediaFiles=1&mockVp9EightBit=1");
  await page.getByRole("button", { name: /^Convertir / }).click();
  await page.getByRole("button", { name: "Parcourir", exact: true }).click();
  await page.getByTestId("workspace-file").first().getByRole("button", { name: "Réglages vidéo" }).click();
  const dialog = page.getByRole("dialog", { name: "Réglages vidéo" });
  await choose(dialog, "Format de sortie", /^WebM$/i);
  await expect(dialog.getByRole("combobox", { name: "Codec vidéo" })).toHaveText("VP9");
  await expect(dialog.getByRole("combobox", { name: "Profil d’encodage" })).toHaveCount(0);
  await choose(dialog, "Codec vidéo", /^AV1/);
  await choose(dialog, "Profil d’encodage", /^Main · 10-bit/);
  await expect(dialog.getByRole("combobox", { name: "Profil d’encodage" })).toContainText("10-bit");
});

test("video presets can be edited, saved, applied and reset without changing simple settings", async ({ page }) => {
  await open(page);
  const row = page.getByTestId("workspace-file").first();
  await expect(row.getByRole("combobox", { name: /^Qualité de sortie/ })).toBeVisible();
  const opener = row.getByRole("button", { name: "Réglages vidéo", exact: true });
  await opener.click();
  const dialog = page.getByRole("dialog", { name: "Réglages vidéo", exact: true });
  await expect(dialog).toBeVisible();
  await choose(dialog, "Format de sortie", /^WebM$/i);
  await expect(dialog.getByRole("combobox", { name: "Codec vidéo" })).toHaveText("VP9");
  await choose(dialog, "Profil d’encodage", /^Profile 2/);
  await choose(dialog, "Contrôle du débit", /^Taille maximale$/);
  await dialog.getByRole("spinbutton", { name: "Taille maximale" }).fill("8");
  await dialog.getByRole("tab", { name: "Pistes", exact: true }).click();
  await dialog.getByRole("combobox", { name: "Audio", exact: true }).click();
  await expect(dialog.getByRole("option", { name: "Copier les pistes" })).toHaveCount(0);
  await page.keyboard.press("Escape");
  await choose(dialog, "Langue audio (code ISO)", /^FRA$/);
  await dialog.getByRole("tab", { name: "Métadonnées", exact: true }).click();
  await dialog.getByLabel("Conserver les métadonnées").uncheck();
  await dialog.getByRole("button", { name: "Enregistrer le préréglage", exact: true }).click();
  const presetName = dialog.getByLabel("Nom du préréglage");
  await expect(presetName).toBeFocused();
  await presetName.fill("Livraison 8 Mo");
  await presetName.press("Enter");
  await expect(dialog.getByRole("button", { name: "Enregistrer le préréglage" })).toBeFocused();
  await dialog.getByRole("button", { name: "Appliquer", exact: true }).click();
  await expect(dialog).toHaveCount(0);
  await expect(row.getByText("VP9 · 2")).toBeVisible();
  await expect(row.getByRole("combobox", { name: /^Qualité de sortie/ })).toHaveCount(0);
  await opener.click();
  await expect(dialog.getByRole("combobox", { name: "Contrôle du débit" })).toHaveText("Taille maximale");
  await dialog.getByRole("button", { name: "Revenir aux réglages simples", exact: true }).click();
  await expect(row.getByRole("combobox", { name: /^Qualité de sortie/ })).toBeVisible();
  await opener.click();
  await choose(dialog, "Préréglages", /^Livraison 8 Mo/);
  await expect(dialog.getByRole("spinbutton", { name: "Taille maximale" })).toHaveValue("8");
  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);
  await expect(opener).toBeFocused();
});

for (const count of [1, 24]) {
  test(`saving at ${count} existing presets preserves every saved preset`, async ({ page }) => {
    const key = "multi-converter-video-presets-v1";
    const stored = JSON.stringify(Array.from({ length: count }, (_, index) => ({
      name: `Profil ${index + 1}`, target: "webm", settings: defaultVideo("webm"),
    })));
    await page.addInitScript(({ key, stored }) => localStorage.setItem(key, stored), { key, stored });
    await open(page);
    await page.getByTestId("workspace-file").first().getByRole("button", { name: "Réglages vidéo", exact: true }).click();
    const dialog = page.getByRole("dialog", { name: "Réglages vidéo", exact: true });
    await dialog.getByRole("button", { name: "Enregistrer le préréglage", exact: true }).click();
    const name = dialog.getByRole("textbox", { name: "Nom du préréglage" });
    await name.fill(count === 1 ? "  Profil 1  " : "Un profil de plus");
    await name.press("Enter");
    await expect(dialog.getByRole("status")).toHaveText(count === 1
      ? "Ce nom est déjà utilisé."
      : "Limite de 24 préréglages. Supprimez-en un pour libérer une place.");
    await expect.poll(() => page.evaluate((storageKey) => localStorage.getItem(storageKey), key)).toBe(stored);
    if (count === 1) {
      await name.fill("Profil distinct");
      await name.press("Enter");
      await expect(dialog.getByRole("combobox", { name: "Préréglages" })).toHaveText("Profil distinct");
      const current = await page.evaluate((storageKey) => JSON.parse(localStorage.getItem(storageKey) ?? "[]"), key);
      expect(current).toHaveLength(2);
      expect(current[1]).toEqual(JSON.parse(stored)[0]);
    }
  });
}

test("video dialog fits a narrow window and failed preflight preserves the file settings", async ({ page }, info) => {
  test.skip(info.project.name !== "desktop-chromium", "Explicit responsive widths cover this flow.");
  await page.emulateMedia({ colorScheme: "dark", reducedMotion: "reduce" });
  for (const width of [375, 768, 1024, 1440]) {
    const height = width === 375 ? 640 : 760;
    await page.setViewportSize({ width, height });
    await page.goto("/?mockMediaFiles=1&mockSizeFailure=1");
    await page.getByRole("button", { name: "Convertir Changer le format de vos fichiers." }).click();
    await page.getByRole("button", { name: "Parcourir", exact: true }).click();
    const row = page.getByTestId("workspace-file").first();
    await row.getByRole("button", { name: "Réglages vidéo", exact: true }).click();
    const dialog = page.getByRole("dialog", { name: "Réglages vidéo", exact: true });
    const bounds = await dialog.boundingBox();
    expect(bounds?.width).toBeLessThan(width);
    expect(bounds?.height).toBeLessThan(height);
    const codec = dialog.getByRole("combobox", { name: "Codec vidéo" });
    await codec.click();
    const menu = dialog.getByRole("listbox");
    await expect(menu.getByText("Compatibilité étendue")).toBeVisible();
    const menuBounds = await menu.boundingBox();
    expect(menuBounds?.x).toBeGreaterThanOrEqual(0);
    expect(menuBounds && menuBounds.x + menuBounds.width).toBeLessThanOrEqual(width);
    expect(menuBounds && menuBounds.y + menuBounds.height).toBeLessThanOrEqual(height);
    if (width === 1024) await page.screenshot({ path: info.outputPath("video-settings-dark.png") });
    await page.keyboard.press("Escape");
    await expect(codec).toBeFocused();
    await dialog.getByRole("button", { name: "Appliquer", exact: true }).click();
    await expect(dialog.getByRole("alert")).toContainText("Réglages incompatibles");
    await dialog.getByRole("button", { name: "Annuler", exact: true }).click();
    await expect(row.getByRole("combobox", { name: /^Qualité de sortie/ })).toBeVisible();
  }
});

test("keyboard reaches every tab and a cleared CRF cannot be applied from another tab", async ({ page }, info) => {
  await page.emulateMedia({ colorScheme: "light", reducedMotion: "reduce" });
  await open(page);
  const row = page.getByTestId("workspace-file").first();
  await row.getByRole("button", { name: "Réglages vidéo", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "Réglages vidéo", exact: true });
  const codec = dialog.getByRole("combobox", { name: "Codec vidéo" });
  await codec.focus();
  await page.keyboard.press("ArrowDown");
  await expect(dialog.getByRole("listbox")).toBeVisible();
  if (info.project.name === "desktop-chromium") {
    await page.screenshot({ path: info.outputPath("video-settings-light.png") });
  }
  await page.keyboard.press("Escape");
  await expect(codec).toBeFocused();
  await dialog.getByText("Image et cadence", { exact: true }).click();
  await choose(dialog, "Niveau H.264", /^3\.1$/);
  await choose(dialog, "Niveau H.264", /^Automatique$/);
  await expect(dialog.getByRole("combobox", { name: "Niveau H.264" })).toHaveText("Automatique");
  const cadence = dialog.getByRole("combobox", { name: "Cadence", exact: true });
  await cadence.focus();
  await page.keyboard.press("ArrowDown");
  await expect(dialog.getByRole("listbox")).toBeVisible();
  await page.keyboard.press("End");
  await page.keyboard.press("Enter");
  await expect(cadence).toHaveText("60 fps");
  await choose(dialog, "Cadence", /^Cadence d’origine$/);
  const value = dialog.getByRole("spinbutton", { name: "CRF" });
  await value.clear();
  await dialog.getByRole("tab", { name: "Vidéo", exact: true }).focus();
  await page.keyboard.press("ArrowRight");
  await expect(dialog.getByRole("tab", { name: "Pistes" })).toHaveAttribute("aria-selected", "true");
  await dialog.getByRole("button", { name: "Appliquer", exact: true }).click();
  await expect(dialog.getByRole("alert")).toContainText("Choisissez une valeur entre 1 et 51");
  await expect(value).toHaveAttribute("aria-invalid", "true");
  await value.fill("22");
  await dialog.getByRole("button", { name: "Appliquer", exact: true }).click();
  await expect(dialog).toHaveCount(0);
});

test("batch presets apply a common format and keep per-file editing independent", async ({ page }) => {
  await open(page);
  await page.getByRole("button", { name: "Réglages vidéo du lot", exact: true }).click();
  const batch = page.getByRole("dialog", { name: "Réglages vidéo du lot" });
  const format = batch.getByRole("combobox", { name: "Format de sortie" });
  await format.click();
  for (const container of ["MP4", "MOV", "MKV", "WEBM"]) {
    await expect(batch.getByRole("option", { name: new RegExp(`^${container}$`, "i") })).toBeVisible();
  }
  await page.keyboard.press("Escape");
  await choose(batch, "Préréglages", /^Web · WebM$/);
  await expect(format).toHaveText(/WebM/i);
  await batch.getByRole("button", { name: "Appliquer", exact: true }).click();
  await expect(batch).toHaveCount(0);
  const rows = page.getByTestId("workspace-file");
  await expect(rows.getByText("VP9 · 0")).toHaveCount(2);
  await rows.first().getByRole("button", { name: "Réglages vidéo", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "Réglages vidéo", exact: true });
  await choose(dialog, "Profil d’encodage", /^Profile 2/);
  await dialog.getByRole("button", { name: "Appliquer", exact: true }).click();
  await expect(rows.first().getByText("VP9 · 2")).toBeVisible();
  await expect(rows.last().getByText("VP9 · 0")).toBeVisible();
});
