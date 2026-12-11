import { expect, test, type Page } from "@playwright/test";

async function open(
  page: Page,
  goal: "convert" | "compress",
  query = "mockMediaFiles=1",
) {
  await page.goto(`/?${query}`);
  await page
    .getByRole("button", {
      name:
        goal === "convert"
          ? "Convertir Changer le format de vos fichiers."
          : "Compresser Réduire le poids des images, sons et vidéos.",
    })
    .click();
  await page.getByRole("button", { name: "Parcourir", exact: true }).click();
}

test("lossless is a real additional choice only for compatible selectors", async ({
  page,
}) => {
  await open(page, "convert");
  const row = page.getByTestId("workspace-file").first();
  const quality = row.getByRole("combobox", { name: /^Qualité de sortie/ });
  await quality.click();
  await expect(page.getByRole("option")).toHaveCount(4);
  await page.getByRole("option", { name: "Sans perte", exact: true }).click();
  await expect(quality).toContainText("Sans perte");
  await expect(row.getByText(/sans perte supplémentaire/)).toBeVisible();
  await row.getByRole("combobox", { name: "Format de sortie", exact: true }).fill("webm");
  await page.getByRole("option", { name: "WebM", exact: true }).click();
  await expect(quality).toContainText("Haute");
  await quality.click();
  await expect(page.getByRole("option")).toHaveCount(3);
  await expect(page.getByRole("option", { name: "Sans perte", exact: true })).toHaveCount(0);
  await open(page, "convert", "mockOcrImage=1");
  await page.getByRole("combobox", { name: /^Qualité de sortie/ }).click();
  await expect(page.getByRole("option")).toHaveCount(3);
  await expect(
    page.getByRole("option", { name: "Sans perte", exact: true }),
  ).toHaveCount(0);
  await page.keyboard.press("Escape");
  await page
    .getByRole("combobox", { name: "Format de sortie", exact: true })
    .fill("webp");
  await page.getByRole("option", { name: "WebP", exact: true }).click();
  await expect(
    page.getByRole("combobox", { name: /^Qualité de sortie/ }),
  ).toHaveCount(0);
});

test("compression keeps source formats, caps its estimate and works on narrow windows", async ({
  page,
}, info) => {
  test.skip(
    info.project.name !== "desktop-chromium",
    "Explicit responsive widths cover this flow.",
  );
  await page.emulateMedia({ colorScheme: "dark", reducedMotion: "reduce" });
  for (const width of [375, 768, 1024, 1440]) {
    await page.setViewportSize({ width, height: 900 });
    await open(page, "compress");
    await expect(
      page.getByRole("combobox", { name: "Format de sortie", exact: true }),
    ).toHaveCount(0);
    const row = page.getByTestId("workspace-file").first();
    const quality = row.getByRole("combobox", {
      name: /^Profil de compression/,
    });
    await quality.click();
    await page.getByRole("option", { name: "Sans perte", exact: true }).click();
    const size = row.getByTestId("size-comparison");
    await expect(size).toContainText("Estimation");
    expect((await size.locator("strong").innerText()).replace("≈ ", "")).toBe(
      await size.locator("span").first().innerText(),
    );
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth),
    ).toBeLessThanOrEqual(width);
    await page.screenshot({
      path: info.outputPath(`compression-${width}.png`),
    });
  }
  await open(page, "compress", "mockOcrImage=1");
  await expect(page.getByTestId("workspace-file")).toContainText("PNG");
  await expect(
    page.getByRole("combobox", { name: /^Profil de compression/ }),
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Compresser", exact: true }),
  ).toBeEnabled();
  await page.getByRole("button", { name: "Compresser", exact: true }).click();
  await expect(
    page.getByRole("heading", { name: "Compression terminée", exact: true }),
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Nouvelle compression", exact: true }),
  ).toBeVisible();
});

for (const format of ["png", "webp", "tiff"]) {
  test(`${format} compression exposes four working profiles and updates the size`, async ({ page }) => {
    await open(
      page,
      "compress",
      `mockCompressionFormats=${format}&mockSlowSize=1`,
    );
    const profile = page.getByRole("combobox", {
      name: /^Profil de compression/,
    });
    const size = page.getByTestId("size-comparison");
    const values = new Set<string>();
    for (const label of ["Compacte", "Moyenne", "Haute", "Sans perte"]) {
      await profile.click();
      await expect(page.getByRole("option")).toHaveCount(4);
      await page.getByRole("option", { name: label, exact: true }).click();
      await expect(size).toHaveAttribute("aria-busy", "false");
      values.add(await size.locator("strong").innerText());
    }
    expect(values.size).toBe(4);
    await expect(size).toContainText("Aucun gain avec ce profil");
    await page
      .getByRole("navigation", { name: "Navigation", exact: true })
      .getByRole("button", { name: "Accueil", exact: true })
      .click();
    await page
      .getByRole("button", {
        name: "Compresser Réduire le poids des images, sons et vidéos.",
      })
      .click();
    await expect(profile).toContainText("Sans perte");
    await expect(size).toHaveAttribute("aria-busy", "false");
    await expect(size).toContainText("Aucun gain avec ce profil");
  });
}

test("image compression applies a batch profile to all compatible files", async ({ page }) => {
  await open(page, "compress", "mockCompressionFormats=png,webp,tiff");
  await page
    .getByRole("button", { name: "Réglages groupés", exact: true })
    .click();
  const bulk = page.locator(".workspace-bulk");
  await bulk.getByRole("combobox", { name: /^Profil de compression/ }).click();
  await page.getByRole("option", { name: "Haute", exact: true }).click();
  await bulk.getByRole("button", { name: "Appliquer aux fichiers compatibles", exact: true }).click();
  const profiles = page
    .getByTestId("workspace-file")
    .getByRole("combobox", { name: /^Profil de compression/ });
  await expect(profiles.first()).toContainText("Haute");
  await expect(profiles.last()).toContainText("Haute");
});

test("lossless audio exposes effort choices with unchanged-quality guidance", async ({ page }) => {
  await open(page, "compress", "mockCompressionFormats=flac");
  await expect(page.getByText("Le son reste identique ; seul l’effort de compression change.")).toBeVisible();
  const profile = page.getByRole("combobox", { name: /^Profil de compression/ });
  await profile.click();
  await expect(page.getByRole("option")).toHaveText(["Maximale", "Équilibrée", "Rapide"]);
  await page.getByRole("option", { name: "Rapide", exact: true }).click();
  await expect(profile).toContainText("Rapide");
  await expect(page.getByTestId("size-comparison")).toContainText("Estimation");
});

test("the batch report is secondary and its menu restores keyboard focus", async ({
  page,
}, info) => {
  await open(page, "convert", "mockSingleFile=1");
  await page.getByRole("button", { name: "Convertir", exact: true }).click();
  await expect(
    page.getByRole("heading", { name: "Conversion terminée", exact: true }),
  ).toBeVisible();
  await expect(
    page.getByText("Exporter le bilan du lot", { exact: true }),
  ).toHaveCount(0);
  const more = page.getByRole("button", {
    name: "Autres actions",
    exact: true,
  });
  await more.click();
  await expect(
    page.getByRole("menuitem", { name: "Exporter le bilan du lot" }),
  ).toBeVisible();
  await page.screenshot({
    path: info.outputPath("results-menu.png"),
  });
  await page.keyboard.press("Escape");
  await expect(more).toBeFocused();
  await expect(
    page.getByRole("button", { name: "Exporter vers Téléchargements" }),
  ).toBeVisible();
});
