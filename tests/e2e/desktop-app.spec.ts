import { expect, test, type Page } from "@playwright/test";
async function open(page: Page, url = "/", ocr = false) {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto(url);
  await page
    .getByRole("button", {
      name: ocr
        ? "Extraire le texte Copier le texte de vos images et PDF."
        : "Convertir Changer le format de vos fichiers.",
    })
    .click();
  await page.getByRole("button", { name: "Parcourir", exact: true }).click();
}
const extract = (page: Page) =>
  page.getByRole("button", { name: "Extraire le texte", exact: true }).last();
async function noOverflow(page: Page) {
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth + 1,
    ),
  ).toBe(true);
}

test("opens the approved goals even when an older version saved editor mode", async ({
  page,
}) => {
  await page.addInitScript(() =>
    localStorage.setItem("multi-converter-app-mode", "editor"),
  );
  await page.goto("/");
  await expect(page.locator(".goal-card strong")).toHaveText([
    "Convertir",
    "Compresser",
    "Extraire le texte",
  ]);
  await expect(
    page.locator(".document-editor-shell,.pdf-editor-shell"),
  ).toHaveCount(0);
});
test("single file opens direct settings and mobile action receives touch", async ({
  page,
}, info) => {
  await open(page, "/?mockSingleFile=1");
  await expect(page.locator(".workspace-file.direct")).toHaveCount(1);
  const start = page.getByRole("button", { name: "Convertir", exact: true });
  await expect(start).toBeEnabled();
  if (info.project.name === "mobile-chromium") await start.tap();
  else await start.click();
  await expect(
    page.getByRole("heading", { name: "Conversion terminée", exact: true }),
  ).toBeVisible();
  await noOverflow(page);
});
test("cancellation, failure retry and export retain the real workflow", async ({
  page,
}) => {
  await open(
    page,
    "/?mockSingleFile=1&mockSlowConversion=1&mockConversionFailure=once",
  );
  await page.getByRole("button", { name: "Convertir", exact: true }).click();
  await page.getByRole("button", { name: "Annuler", exact: true }).click();
  await expect(
    page.getByRole("heading", { name: "Conversion annulée" }),
  ).toBeVisible();
  await page.getByRole("button", { name: "Continuer", exact: true }).click();
  await expect(
    page.getByRole("heading", { name: "Conversion terminée avec erreur" }),
  ).toBeVisible();
  await page.getByRole("button", { name: "Réessayer les échecs" }).click();
  await expect(
    page.getByRole("heading", { name: "Conversion terminée", exact: true }),
  ).toBeVisible();
  await page
    .getByRole("button", { name: "Exporter vers Téléchargements" })
    .click();
  await expect(
    page.getByRole("heading", { name: "Fichiers enregistrés" }),
  ).toBeVisible();
});
test("OCR cancellation, retry, text copy and close restore focus", async ({
  page,
}) => {
  await open(page, "/?mockOcrImage=1&mockSlowOcr=1", true);
  await extract(page).click();
  const reader = page.locator(".ocr-reader");
  await expect(reader).toBeVisible();
  await reader.getByRole("button", { name: "Annuler", exact: true }).click();
  await expect(
    reader.getByRole("heading", { name: "Extraction interrompue" }),
  ).toBeVisible();
  await reader.getByRole("button", { name: "Reprendre l’extraction", exact: true }).click();
  const copy = reader.getByRole("button", {
    name: "Copier le texte",
    exact: true,
  });
  await expect(copy).toBeEnabled();
  await reader
    .getByRole("button", { name: "Texte extrait", exact: true })
    .click();
  await expect(reader.locator("pre")).toContainText("Texte reconnu localement");
  await page.context().grantPermissions(["clipboard-read", "clipboard-write"]);
  await copy.click();
  await expect
    .poll(() => page.evaluate(() => navigator.clipboard.readText()))
    .toBe("Texte reconnu localement dans l’image de démonstration.");
  await page.keyboard.press("Escape");
  await expect(reader).toHaveCount(0);
  await expect(extract(page)).toBeFocused();
  await extract(page).click();
  await expect(
    reader.getByRole("button", { name: "Copier le texte", exact: true }),
  ).toBeEnabled();
});
test("empty OCR keeps copy disabled and explains the empty result", async ({
  page,
}) => {
  await open(page, "/?mockOcrImage=1&mockEmptyOcr=1", true);
  await extract(page).click();
  const reader = page.locator(".ocr-reader");
  await reader
    .getByRole("button", { name: "Texte extrait", exact: true })
    .click();
  await expect(
    reader.getByText("Aucun texte n’a été détecté dans cette image."),
  ).toBeVisible();
  await expect(
    reader.getByRole("button", { name: "Copier le texte", exact: true }),
  ).toBeDisabled();
});
test("settings and feedback keep keyboard focus and persistence", async ({
  page,
}) => {
  await page.addInitScript(() =>
    localStorage.setItem(
      "multi-converter-feedback-public-warning-seen",
      "true",
    ),
  );
  await page.goto("/");
  const settings = page.getByRole("button", {
    name: "Paramètres",
    exact: true,
  });
  await settings.click();
  const dialog = page.getByRole("dialog", { name: "Paramètres", exact: true });
  await expect(
    dialog.getByRole("button", { name: "Fermer", exact: true }),
  ).toBeFocused();
  await dialog
    .getByRole("checkbox", {
      name: "Notifications de fin de conversion",
      exact: true,
    })
    .uncheck();
  await page.keyboard.press("Escape");
  await expect(settings).toBeFocused();
  const feedback = page.getByRole("button", {
    name: "Signaler un bug ou proposer une fonctionnalité",
  });
  await feedback.click();
  await expect(
    page.getByRole("dialog", { name: "Signaler ou proposer" }),
  ).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(feedback).toBeFocused();
});
for (const width of [375, 768, 1024, 1440, 720])
  test(`responsive workspace and reader at ${width}`, async ({ page }) => {
    await page.setViewportSize({ width, height: width === 720 ? 450 : 900 });
    await open(page, "/?mockSingleFile=1");
    await noOverflow(page);
    await expect(
      page.getByRole("button", { name: "Convertir", exact: true }),
    ).toBeInViewport();
    await open(page, "/?mockOcrImage=1", true);
    await extract(page).click();
    await expect(page.locator(".reader-paper")).toBeVisible();
    await noOverflow(page);
    const box = await page.locator(".ocr-reader").boundingBox();
    expect(box!.width).toBeLessThanOrEqual(width + 1);
    await expect(page.locator(".reader-copy")).toBeInViewport();
    await page.keyboard.press("Escape");
  });
