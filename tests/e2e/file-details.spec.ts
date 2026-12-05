import { expect, test, type Page } from "@playwright/test";

async function openImage(
  page: Page,
  goal = "Convertir Changer le format de vos fichiers.",
  query = "",
) {
  await page.goto(`/?mockOcrImage=1${query}`);
  await page.getByRole("button", { name: goal, exact: true }).click();
  await page.getByRole("button", { name: "Parcourir", exact: true }).click();
}

test("single-image workflows show a preview with removal in the card corner", async ({
  page,
}) => {
  for (const goal of [
    "Convertir Changer le format de vos fichiers.",
    "Compresser Réduire le poids des images, sons et vidéos.",
    "Extraire le texte Copier le texte de vos images et PDF.",
  ]) {
    await openImage(page, goal);
    const card = page.getByTestId("workspace-file");
    await expect(card.locator(".source-preview img")).toBeVisible();
    const bounds = (await card.boundingBox())!;
    const remove = card.getByRole("button", { name: /^Retirer/ });
    const removeBounds = (await remove.boundingBox())!;
    expect(removeBounds.y - bounds.y).toBeLessThan(20);
    expect(
      bounds.x + bounds.width - removeBounds.x - removeBounds.width,
    ).toBeLessThan(20);
    if (goal.startsWith("Extraire")) {
      await expect(
        card.getByRole("button", { name: "Extraire le texte", exact: true }),
      ).toHaveCount(0);
      await expect(
        page.getByRole("button", { name: "Extraire le texte", exact: true }),
      ).toHaveCount(1);
    }
    await remove.click();
    await expect(card).toHaveCount(0);
  }
});

test("format search handles aliases, no results, keyboard selection and dismissal", async ({
  page,
}) => {
  await openImage(page);
  await page
    .getByRole("button", { name: "Rechercher un format", exact: true })
    .click();
  const search = page.getByRole("combobox", {
    name: "Format de sortie",
    exact: true,
  });
  await expect(search).toBeFocused();
  await search.fill(".jPeG");
  await expect(page.getByRole("option")).toHaveCount(1);
  await expect(
    page.getByRole("option", { name: "JPEG", exact: true }),
  ).toBeVisible();
  await search.fill("inexistant");
  await expect(
    page.getByText("Aucun format trouvé", { exact: true }),
  ).toBeVisible();
  await search.press("Escape");
  await expect(search).toHaveValue("JPEG");
  await search.fill("webp");
  await search.press("ArrowDown");
  await search.press("Enter");
  await expect(search).toHaveValue("WebP");
  await expect(search).toBeFocused();
});

test("size updates follow the last quality and never keep a stale number", async ({
  page,
}) => {
  await openImage(page, undefined, "&mockSlowSize=1");
  const size = page.getByTestId("size-comparison");
  await expect(size).toContainText("Calculée");
  const balanced = await size.locator("strong").innerText();
  const quality = page.getByRole("combobox", { name: /^Qualité de sortie/ });
  await quality.click();
  await page.getByRole("option", { name: "Haute", exact: true }).click();
  await expect(size.locator("strong")).toHaveText("Calcul…");
  await quality.click();
  await page.getByRole("option", { name: "Compacte", exact: true }).click();
  await expect(size).toContainText("Calculée");
  expect(await size.locator("strong").innerText()).not.toBe(balanced);
  await expect(size.locator("strong")).toContainText("420");
});

test("failed preview and calculation leave conversion usable", async ({
  page,
}) => {
  await openImage(page, undefined, "&mockPreviewFailure=1&mockSizeFailure=1");
  await expect(
    page.getByText("Aperçu indisponible", { exact: true }),
  ).toBeVisible();
  await expect(page.getByTestId("size-comparison")).toContainText(
    "Connue après conversion",
  );
  await page.getByRole("button", { name: "Convertir", exact: true }).click();
  await expect(
    page.getByRole("heading", { name: "Conversion terminée", exact: true }),
  ).toBeVisible();
});

test("preview, settings and removal remain usable at reference widths", async ({
  page,
}, info) => {
  test.skip(
    info.project.name !== "desktop-chromium",
    "Reference captures run once.",
  );
  for (const theme of ["light", "dark"]) {
    await page.emulateMedia({
      colorScheme: theme as "light" | "dark",
      reducedMotion: "reduce",
    });
    for (const width of [375, 768, 1024, 1440]) {
      await page.setViewportSize({ width, height: 900 });
      await openImage(page);
      await expect(page.locator(".source-preview img")).toBeVisible();
      await expect(page.getByTestId("size-comparison")).toContainText(
        "Calculée",
      );
      expect(
        await page.evaluate(
          () => document.documentElement.scrollWidth <= innerWidth,
        ),
      ).toBe(true);
      await expect(
        page.getByRole("button", { name: "Convertir", exact: true }),
      ).toBeInViewport();
      await page.screenshot({
        path: `docs/audits/2026-11-11/file-details/${theme}-${width}.png`,
      });
    }
  }
});
