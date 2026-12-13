import { expect, test } from "@playwright/test";

test("the Microsoft prerequisite is offered only when needed", async ({ page }) => {
  await page.goto("/?mockMissingVisualCpp");
  await page.getByRole("button", { name: "Paramètres", exact: true }).click();
  const panel = page.locator(".engine-diagnostics");
  const setup = panel.getByRole("button", { name: "Installer Visual C++" });
  await expect(setup).toBeEnabled();
  await expect(panel.getByRole("alert")).toContainText("Microsoft");
  await setup.focus();
  await page.keyboard.press("Enter");
  await expect(panel.getByRole("alert")).toHaveCount(0);
  await expect(panel.getByRole("button", { name: "Vérifier les moteurs" })).toBeEnabled();
  await expect(setup).toHaveCount(0);
});
