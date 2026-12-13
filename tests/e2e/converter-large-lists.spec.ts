import { expect, test, type Page } from "@playwright/test";
async function open(page: Page, url: string) {
  await page.goto(url);
  await page
    .getByRole("button", {
      name: "Convertir Changer le format de vos fichiers.",
    })
    .click();
  await page.getByRole("button", { name: "Parcourir", exact: true }).click();
}
for (const count of [1, 2])
  test(`unsupported import warning counts ${count}`, async ({ page }) => {
    await open(page, `/?mockUnsupportedFiles=${count}`);
    await expect(page.getByTestId("workspace-table")).toHaveAttribute(
      "data-total-count",
      "2",
    );
    await expect(
      page
        .getByRole("status")
        .filter({
          hasText:
            count === 1
              ? "Un fichier n’a pas pu être importé"
              : "2 fichiers n’ont pas pu être importés",
        }),
    ).toBeVisible();
  });
test("long names ellipsize without hiding their format or remove control", async ({
  page,
}) => {
  await open(page, "/?mockOcrImage=1");
  const row = page.getByTestId("workspace-file");
  const name = row.locator(".workspace-identity strong");
  const full = await name.getAttribute("title");
  for (const width of [375, 768, 1024, 1440]) {
    await page.setViewportSize({ width, height: 900 });
    await expect(name).toHaveText(full!);
    await expect(name).toHaveCSS("text-overflow", "ellipsis");
    await expect(row.locator("small b")).toHaveText("PNG");
    await expect(row.locator(".workspace-remove")).toBeInViewport();
  }
  await row.getByRole("button", { name: /^Retirer/ }).click();
  await expect(row).toHaveCount(0);
});
for (const count of [120, 2000])
  test(`virtualizes ${count} settings and keeps the last file reachable`, async ({
    page,
  }) => {
    await page.setViewportSize({
      width: count === 2000 ? 390 : 1280,
      height: 900,
    });
    await open(page, `/?mockLargeBatch=${count}&mockSlowConversion=1`);
    const table = page.getByTestId("workspace-table");
    await expect(table).toHaveAttribute("data-total-count", String(count));
    expect(await page.getByTestId("workspace-file").count()).toBeLessThan(40);
    await table.evaluate((e) => (e.scrollTop = e.scrollHeight));
    await expect(
      table.getByTitle(`conversion-${String(count).padStart(4, "0")}.png`),
    ).toBeVisible();
    if (count === 120) {
      await page
        .getByRole("button", { name: "Convertir", exact: true })
        .click();
      await expect(page.getByTestId("virtual-job-list")).toHaveAttribute(
        "data-total-count",
        "120",
      );
      expect(await page.locator(".job-row").count()).toBeLessThan(25);
      await page.getByRole("button", { name: "Annuler", exact: true }).click();
      await expect(
        page.getByRole("heading", { name: "Conversion annulée" }),
      ).toBeVisible();
    }
  });
