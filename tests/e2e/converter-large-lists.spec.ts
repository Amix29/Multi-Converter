import { expect, test, type Page, type TestInfo } from "@playwright/test";

for (const [count, warning] of [
  [1, "Un fichier n’a pas pu être importé car son format n’est pas pris en charge."],
  [2, "2 fichiers n’ont pas pu être importés car leur format n’est pas pris en charge."],
] as const) {
  test(`imports only convertible files and reports ${count} unsupported`, async ({ page }, testInfo) => {
    skipUnlessDesktop(testInfo);
    await openPreview(page, `/?mockUnsupportedFiles=${count}`);
    await page.getByRole("button", { name: "Parcourir" }).click();
    await expect(page.locator(".file-ticket")).toHaveCount(2);
    await expect(page.getByText(warning, { exact: true })).toBeVisible();
    await page.getByRole("button", { name: "Préparer la conversion" }).click();
    await expect(page.locator(".rail-button")).toHaveCount(2);
    await expect(page.locator(".rail-button:disabled")).toHaveCount(0);
  });
}

test("truncates the whole filename while keeping the format and image actions visible", async ({ page }) => {
  await openPreview(page, "/?mockOcrImage=1");
  await page.getByRole("button", { name: "Parcourir" }).click();
  const card = page.locator(".file-ticket");
  const name = card.locator(".file-ticket-name");
  const fullName = await name.getAttribute("title");
  expect(fullName).toMatch(/\.png$/);
  await expect(name).toHaveText(fullName!);
  const format = card.locator(".file-ticket-format");
  await expect(format).toHaveText("PNG");
  const remove = card.getByRole("button", { name: `Retirer ${fullName}` });
  for (const width of [375, 768, 1024, 1440]) {
    await page.setViewportSize({ width, height: 900 });
    const bounds = (await card.boundingBox())!;
    if (width === 375) {
      await expect(name).toHaveCSS("overflow", "hidden");
      await expect(name).toHaveCSS("text-overflow", "ellipsis");
      const suffixOutsideTitle = await name.evaluate(title => {
        const range = document.createRange();
        range.selectNodeContents(title.lastChild!);
        return range.getBoundingClientRect().right > title.getBoundingClientRect().right;
      });
      expect(suffixOutsideTitle).toBe(true);
    }
    await expect(format).toBeInViewport({ ratio: 1 });
    expect(await format.evaluate(label => label.clientWidth >= label.scrollWidth)).toBe(true);
    const nameBounds = (await name.boundingBox())!;
    const removeBounds = (await remove.boundingBox())!;
    expect(nameBounds.x + nameBounds.width).toBeLessThanOrEqual(removeBounds.x);
    expect(removeBounds.width).toBeGreaterThanOrEqual(44);
    expect(removeBounds.height).toBeGreaterThanOrEqual(44);
    const ocr = (await card.getByRole("button", { name: "Extraire le texte" }).boundingBox())!;
    expect(ocr.x + ocr.width).toBeLessThanOrEqual(removeBounds.x);
    expect(ocr.y + ocr.height).toBeLessThanOrEqual(bounds.y + bounds.height);
  }
  await remove.focus();
  await page.keyboard.press("Enter");
  await expect(card).toHaveCount(0);

  await page.setViewportSize({ width: 375, height: 900 });
  await openPreview(page, "/?mockSingleFile=1");
  await page.getByRole("button", { name: "Parcourir" }).click();
  await expect(name).toHaveText("test.md");
  expect(await name.evaluate(title => title.scrollWidth <= title.clientWidth)).toBe(true);
});

test("virtualizes a large output list while keeping filters and cancellation available", async ({ page }, testInfo) => {
  skipUnlessDesktop(testInfo);
  await openPreview(page, "/?mockLargeBatch=120&mockSlowConversion=1");

  await page.getByRole("button", { name: "Parcourir" }).click();
  const lane = page.locator(".file-lane");
  await expect(lane).toHaveCSS("overflow-y", "auto");
  const firstCard = lane.locator(".file-ticket").first();
  await expect(firstCard).toBeVisible();
  const cardHeight = (await firstCard.boundingBox())!.height;
  const rowGap = await lane.locator(".virtual-file-grid-window").evaluate(
    grid => parseFloat(getComputedStyle(grid).rowGap),
  );
  expect(cardHeight).toBeLessThanOrEqual(88);
  const threeRows = 3 * cardHeight + 2 * rowGap;
  await expect(lane).toHaveCSS("max-height", `${threeRows}px`);
  expect((await lane.boundingBox())!.height).toBeLessThanOrEqual(threeRows + 1);
  await expect(page.getByTestId("virtual-file-grid")).toHaveAttribute("data-total-count", "120");
  expect(await page.locator(".file-ticket").count()).toBeLessThan(50);
  await lane.evaluate(element => { element.scrollTop = element.scrollHeight; });
  await expect(lane.getByTitle("conversion-0120.png")).toBeInViewport();
  await lane.evaluate(element => { element.scrollTop = 0; });

  await page.getByRole("button", { name: "Préparer la conversion" }).click();
  await expect(page.getByTestId("virtual-format-rail")).toHaveAttribute("data-total-count", "120");
  expect(await page.locator(".rail-button").count()).toBeLessThan(30);
  await page.locator(".format-card").first().click();
  await page.getByRole("button", { name: "Appliquer aux fichiers compatibles" }).click();
  await page.getByRole("button", { name: "Lancer la conversion" }).click();

  const virtualList = page.getByTestId("virtual-job-list");
  await expect(virtualList).toHaveAttribute("data-total-count", "120");
  await expect(page.getByRole("button", { name: /^Tous/ })).toBeVisible();
  await expect(page.getByRole("button", { name: /^En cours/ })).toBeVisible();
  await expect(page.getByRole("button", { name: "Annuler", exact: true })).toBeVisible();
  expect(await page.locator(".job-row").count()).toBeLessThan(25);

  await page.getByRole("button", { name: "Annuler", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Conversion annulée" })).toBeVisible();
});

test("keeps the 2,000-file Formats rail bounded on a narrow viewport", async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== "mobile-chromium", "Covered by mobile-chromium.");
  await openPreview(page, "/?mockLargeBatch=2000");

  await page.getByRole("button", { name: "Parcourir" }).click();
  await page.getByRole("button", { name: "Préparer la conversion" }).click();

  const rail = page.getByTestId("virtual-format-rail");
  await expect(rail).toHaveAttribute("data-total-count", "2000");
  const dimensions = await rail.evaluate((element) => ({
    clientHeight: element.clientHeight,
    scrollHeight: element.scrollHeight,
  }));
  expect(dimensions.clientHeight).toBeLessThanOrEqual(320);
  expect(dimensions.scrollHeight).toBeGreaterThan(dimensions.clientHeight * 100);
  expect(await page.locator(".rail-button").count()).toBeLessThan(30);
  await expect(page.locator(".format-picker")).toBeVisible();
});

async function openPreview(page: Page, url: string) {
  await page.emulateMedia({ reducedMotion: "reduce" });
  const response = await page.goto(url);
  expect(response?.ok()).toBe(true);
  await expect(page.getByRole("heading", { name: "Multi-Converter", exact: true })).toBeVisible();
}

function skipUnlessDesktop(testInfo: TestInfo) {
  test.skip(testInfo.project.name !== "desktop-chromium", "Covered by desktop-chromium.");
}
