import { test, expect, type Page } from "@playwright/test";

async function open(page: Page, count: number) {
  await page.goto("/?mockLargeBatch=" + count);
  await page.getByRole("button", { name: /^Convertir / }).click();
  await page.getByRole("button", { name: "Parcourir", exact: true }).click();
  const first = page.getByTestId("workspace-file").first();
  await first.getByRole("combobox", { name: /^Format de sortie/ }).click();
  await page.getByRole("option", { name: "ICO", exact: true }).click();
  return first.getByTestId("icon-options");
}

test("ICO sizes and palette are directly editable and never empty", async ({
  page,
}) => {
  const panel = await open(page, 1);
  const size = (n: number) =>
    panel.getByRole("button", { name: n + " px", exact: true });
  await expect(size(256)).toHaveAttribute("aria-pressed", "true");
  await panel.getByRole("button", { name: /8 bits/ }).click();
  await expect(size(128)).toHaveAttribute("aria-pressed", "true");
  await expect(size(256)).toBeDisabled();
  await panel.getByRole("button", { name: /32 bits/ }).click();
  await expect(size(256)).toHaveAttribute("aria-pressed", "true");
  await panel.getByRole("button", { name: /8 bits/ }).click();
  await size(48).click();
  await size(64).click();
  await size(128).click();
  await panel.getByRole("button", { name: /32 bits/ }).click();
  await expect(size(256)).toBeEnabled();
  await expect(size(48)).toHaveAttribute("aria-pressed", "true");
  await expect(size(64)).toHaveAttribute("aria-pressed", "true");
  await size(64).click();
  await expect(size(48)).toHaveAttribute("aria-disabled", "true");
  await expect(panel.locator('[aria-pressed="true"]')).toHaveCount(2);
  if (process.env.MC_CAPTURE_ICONS)
    await page.screenshot({
      path: "output/win-auto/ico-" + page.viewportSize()?.width + ".png",
    });
});

test("ICO settings fit the virtual file row and remain per-file", async ({
  page,
}) => {
  const panel = await open(page, 20);
  await panel.getByRole("button", { name: /8 bits/ }).click();
  for (const width of [375, 768, 1024, 1440]) {
    await page.setViewportSize({ width, height: 840 });
    await expect
      .poll(() =>
        panel.evaluate((node) => {
          const row = node.closest("article")!.getBoundingClientRect();
          return Array.from(node.querySelectorAll("button,small")).every(
            (el) => {
              const box = el.getBoundingClientRect();
              return box.right <= row.right + 1 && box.bottom <= row.bottom + 1;
            },
          );
        }),
      )
      .toBe(true);
  }
  await expect(page.getByTestId("icon-options")).toHaveCount(1);
});
