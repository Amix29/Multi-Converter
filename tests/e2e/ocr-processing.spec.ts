import { expect, test, type Page } from "@playwright/test";

async function start(page: Page, query: string) {
  await page.goto(`/?${query}`);
  await page.getByRole("button", { name: "Extraire le texte Copier le texte de vos images et PDF." }).click();
  await page.getByRole("button", { name: "Parcourir", exact: true }).click();
  await page.getByRole("button", { name: "Extraire le texte", exact: true }).last().click();
}

test("image processing shows its source, hides premature actions and resumes after cancel", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", error => errors.push(error.message));
  await start(page, "mockOcrImage=1&mockOcrDelay=350");
  const reader = page.locator(".ocr-reader");
  const processing = page.getByTestId("ocr-processing");
  await expect(processing.locator("img")).toBeVisible();
  await expect(processing.getByText("Fichier 1/1", { exact: true })).toBeVisible();
  await expect(reader.locator(".reader-modes,.reader-copy-actions,.reader-file-nav,progress")).toHaveCount(0);
  await expect(processing.getByRole("progressbar")).toHaveAttribute("aria-valuemax", "100");
  await processing.getByRole("button", { name: "Annuler", exact: true }).click();
  await expect(processing.getByRole("heading", { name: "Extraction interrompue" })).toBeVisible();
  await expect(processing.locator("img")).toBeVisible();
  await expect(processing.getByRole("progressbar")).toHaveCount(0);
  await processing.getByRole("button", { name: "Reprendre l’extraction" }).click();
  await expect(processing).toHaveCount(0);
  await expect(reader.getByRole("button", { name: "Copier le texte", exact: true })).toBeEnabled();
  await expect(reader.getByRole("button", { name: "Fermer", exact: true })).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("button", { name: "Extraire le texte", exact: true }).last()).toBeFocused();
  expect(errors).toEqual([]);
});

test("a failed file keeps earlier results and retry only processes the remaining file", async ({ page }) => {
  await start(page, "mockOcrPdf=1&mockOcrDelay=200&mockOcrFailure=Notes.png");
  const processing = page.getByTestId("ocr-processing");
  await expect(processing.getByRole("heading", { name: "Extraction incomplète" })).toBeVisible();
  await expect(processing.getByText("1/2 fichier prêt", { exact: true })).toBeVisible();
  await processing.getByText("Détails de l’erreur", { exact: true }).click();
  await expect(processing.getByText("Impossible de lire ce fichier de test.")).toBeVisible();
  await processing.getByRole("button", { name: "Voir les résultats" }).click();
  const reader = page.locator(".ocr-reader");
  await expect(reader.locator("h2")).toHaveText("Carnet-des-serres.pdf");
  await reader.getByRole("button", { name: "Fichier suivant", exact: true }).click();
  await expect(processing.getByRole("heading", { name: "Extraction incomplète" })).toBeVisible();
  await processing.getByRole("button", { name: "Réessayer", exact: true }).click();
  await expect(processing.getByText("Fichier 2/2", { exact: true })).toBeVisible();
  await expect(processing.getByText("1/2 fichier prêt", { exact: true })).toBeVisible();
  await expect(processing).toHaveCount(0);
  await expect(reader.locator("h2")).toHaveText("Notes.png");
  await reader.getByRole("button", { name: "Texte extrait", exact: true }).click();
  await expect(reader.locator("pre")).toContainText("Texte reconnu localement");
});

test("a new extraction opens its first new result and keeps earlier files navigable", async ({ page }) => {
  await start(page, "mockOcrImage=1");
  const reader = page.locator(".ocr-reader");
  const firstTitle = reader.locator("h2");
  await expect(firstTitle).toContainText("Grand Theft Auto");
  await reader.getByRole("button", { name: "Fermer", exact: true }).click();
  await expect(reader).toHaveCount(0);

  await page.evaluate(() => {
    const data = new DataTransfer();
    for (const name of ["nouvelle-a.png", "nouvelle-b.png"]) {
      data.items.add(new File(["image fixture"], name, { type: "image/png" }));
    }
    window.dispatchEvent(new ClipboardEvent("paste", { clipboardData: data }));
  });
  await expect(page.getByText(/clipboard-2-nouvelle-b\.png/).first()).toBeVisible();
  await page.getByRole("button", { name: "Extraire le texte", exact: true }).last().click();

  await expect(firstTitle).toHaveText("clipboard-1-nouvelle-a.png");
  await reader.getByRole("button", { name: "Fichier précédent", exact: true }).click();
  await expect(firstTitle).toContainText("Grand Theft Auto");
  await reader.getByRole("button", { name: "Fichier suivant", exact: true }).click();
  await expect(firstTitle).toHaveText("clipboard-1-nouvelle-a.png");
  await reader.getByRole("button", { name: "Fichier suivant", exact: true }).click();
  await expect(firstTitle).toHaveText("clipboard-2-nouvelle-b.png");
});

test("PDF progress separates page and file counts and stays below completion until results arrive", async ({ page }) => {
  await page.clock.install();
  await start(page, "mockOcrPdf=1&mockOcrDelay=5000");
  await page.clock.pauseAt(new Date(await page.evaluate(() => Date.now()) + 1000));
  const processing = page.getByTestId("ocr-processing");
  await expect(processing.locator("img")).toBeVisible();
  await page.clock.runFor(15010);
  await expect(processing.getByText("Fichier 1/2", { exact: true })).toBeVisible();
  await expect(processing.getByText("Page 3/3", { exact: true })).toBeVisible();
  await expect(processing.getByRole("progressbar")).toHaveAttribute("aria-valuenow", "25");
  await page.clock.runFor(10010);
  await expect(processing.getByText("Fichier 2/2", { exact: true })).toBeVisible();
  await expect(processing.getByRole("progressbar")).toHaveAttribute("aria-valuenow", "50");
  await expect(processing.getByText("Page 3/3", { exact: true })).toHaveCount(0);
  await page.clock.runFor(25010);
  await expect(processing).toHaveCount(0);
  await expect(page.locator(".pdf-page-slot")).toHaveCount(3);
});

test("unavailable previews leave cancellation and extraction usable", async ({ page }) => {
  await start(page, "mockOcrImage=1&mockPreviewFailure=1&mockOcrDelay=300");
  const processing = page.getByTestId("ocr-processing");
  await expect(processing.getByText("Aperçu indisponible", { exact: true })).toBeVisible();
  await expect(processing.getByRole("button", { name: "Annuler", exact: true })).toBeEnabled();
  await expect(page.locator(".reader-copy")).toBeEnabled();
});

test("processing is readable at reference widths and respects reduced motion", async ({ page }, info) => {
  test.skip(info.project.name !== "desktop-chromium", "Reference captures run once.");
  test.setTimeout(90000);
  await page.clock.install();
  for (const theme of ["light", "dark"] as const) {
    await page.emulateMedia({ colorScheme: theme, reducedMotion: "reduce" });
    for (const width of [375, 768, 1024, 1440]) {
      await page.setViewportSize({ width, height: 900 });
      await start(page, `mockOcrPdf=1&mockOcrDelay=5000`);
      await page.clock.pauseAt(new Date(await page.evaluate(() => Date.now()) + 1000));
      await page.clock.runFor(15010);
      const processing = page.getByTestId("ocr-processing");
      await expect(processing.locator("img")).toBeVisible();
      await expect(processing.getByRole("button", { name: "Annuler", exact: true })).toBeInViewport();
      await expect(page.locator(".processing-header .icon-button")).toBeInViewport();
      expect(await processing.evaluate(node => node.scrollWidth <= node.clientWidth)).toBe(true);
      await expect(processing.locator(".ocr-working-icon").first()).toHaveCSS("animation-name", "none");
      await page.screenshot({ path: info.outputPath(`${theme}-${width}.png`) });
      await page.clock.resume();
    }
  }
});
