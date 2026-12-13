import { expect, test } from "@playwright/test";

test.beforeEach(async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
});

test("navigation preserves settings and results, and locks preparation during conversion", async ({
  page,
}) => {
  await page.goto("/?mockOcrImage=1&mockSlowConversion=1");
  const nav = page.getByRole("navigation", { name: "Navigation", exact: true });
  const home = nav.getByRole("button", { name: "Accueil", exact: true });
  const prepare = nav.getByRole("button", { name: "Préparer", exact: true });
  const results = nav.getByRole("button", { name: "Résultats", exact: true });
  await expect(home).toHaveAttribute("aria-current", "page");
  await expect(prepare).toBeDisabled();
  await expect(results).toBeDisabled();
  await page
    .getByRole("button", {
      name: "Convertir Changer le format de vos fichiers.",
    })
    .click();
  await expect(prepare).toHaveAttribute("aria-current", "step");
  await page.getByRole("button", { name: "Parcourir", exact: true }).click();
  const format = page
    .getByTestId("workspace-file")
    .getByRole("combobox", { name: /^Format de sortie/ });
  await format.click();
  await expect(
    page.getByRole("option", { name: "Choisir un format", exact: true }),
  ).toHaveCount(0);
  await page.screenshot({
    path: test.info().outputPath(`format-menu-${test.info().project.name}.png`),
  });
  await page.getByRole("option", { name: "WebP", exact: true }).click();
  await expect(format).toHaveValue("WebP");
  await format.click();
  await page.getByRole("option", { name: "JPEG", exact: true }).click();
  const quality = page
    .getByTestId("workspace-file")
    .getByRole("combobox", { name: /^Qualité de sortie/ });
  await quality.click();
  await page.getByRole("option", { name: "Haute", exact: true }).click();
  await home.click();
  await expect(page.locator(".goal-card")).toHaveCount(3);
  await page
    .getByRole("button", {
      name: "Convertir Changer le format de vos fichiers.",
    })
    .click();
  await expect(format).toHaveValue("JPEG");
  await expect(quality).toContainText("Haute");
  await expect(results).toBeDisabled();
  await page.getByRole("button", { name: "Convertir", exact: true }).click();
  await expect(home).toBeDisabled();
  await expect(prepare).toBeDisabled();
  await expect(results).toHaveAttribute("aria-current", "step");
  await expect(
    page.getByRole("heading", { name: "Conversion terminée", exact: true }),
  ).toBeVisible();
  await prepare.focus();
  await prepare.press("Enter");
  await expect(prepare).toBeFocused();
  await expect(format).toHaveValue("JPEG");
  await expect(quality).toContainText("Haute");
  await results.click();
  await expect(
    page.getByRole("heading", { name: "Conversion terminée", exact: true }),
  ).toBeVisible();
  await expect(page.locator(".job-row")).toHaveCount(1);
  await page
    .getByRole("button", { name: "Exporter vers Téléchargements" })
    .click();
  await expect(
    page.getByRole("heading", { name: "Fichiers enregistrés" }),
  ).toBeVisible();
  await prepare.click();
  await quality.click();
  await page.getByRole("option", { name: "Compacte", exact: true }).click();
  await expect(results).toBeDisabled();
});

test("OCR navigation reopens the completed reader and restores focus", async ({
  page,
}) => {
  await page.goto("/?mockOcrImage=1");
  await page
    .getByRole("button", {
      name: "Extraire le texte Copier le texte de vos images et PDF.",
    })
    .click();
  const nav = page.getByRole("navigation", { name: "Navigation", exact: true });
  await expect(
    nav.getByRole("button", { name: "Fichiers", exact: true }),
  ).toHaveAttribute("aria-current", "step");
  const text = nav.getByRole("button", { name: "Texte extrait", exact: true });
  await expect(text).toBeDisabled();
  await page.getByRole("button", { name: "Parcourir", exact: true }).click();
  await page
    .getByRole("button", { name: "Extraire le texte", exact: true })
    .last()
    .click();
  const reader = page.locator(".ocr-reader");
  await expect(
    reader.getByRole("button", { name: "Copier le texte", exact: true }),
  ).toBeEnabled();
  await page.keyboard.press("Escape");
  await expect(text).toBeEnabled();
  await text.click();
  await expect(
    reader.getByRole("button", { name: "Copier le texte", exact: true }),
  ).toBeEnabled();
  await expect(
    reader.getByRole("navigation", { name: "Navigation", exact: true }),
  ).toHaveCount(0);
  await page.keyboard.press("Escape");
  await expect(text).toBeFocused();
});

test("bulk quality can change without replacing individual formats", async ({
  page,
}) => {
  await page.goto("/?mockMediaFiles=1");
  await page
    .getByRole("button", {
      name: "Convertir Changer le format de vos fichiers.",
    })
    .click();
  await page.getByRole("button", { name: "Parcourir", exact: true }).click();
  const formats = page
    .getByTestId("workspace-file")
    .getByRole("combobox", { name: /^Format de sortie/ });
  await formats.first().click();
  await page.getByRole("option", { name: "WebM", exact: true }).click();
  const before = await formats.evaluateAll((nodes) =>
    nodes.map((node) => (node as HTMLInputElement).value),
  );
  await page.getByRole("button", { name: "Réglages groupés", exact: true }).click();
  const bulk = page.locator(".workspace-bulk");
  await expect(
    bulk.getByRole("combobox", { name: /^Format de sortie/ }),
  ).toHaveValue("Conserver les formats");
  await bulk.getByRole("combobox", { name: /^Qualité de sortie/ }).click();
  await page.getByRole("option", { name: "Haute", exact: true }).click();
  await bulk
    .getByRole("button", {
      name: "Appliquer aux fichiers compatibles",
      exact: true,
    })
    .click();
  for (let i = 0; i < before.length; i++)
    await expect(formats.nth(i)).toHaveValue(before[i]);
  const qualities = page
    .getByTestId("workspace-file")
    .getByRole("combobox", { name: /^Qualité de sortie/ });
  await expect(qualities).toHaveText(["Haute", "Haute"]);
});
