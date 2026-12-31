import { expect, test, type Page } from "@playwright/test";

const locales = [
  ["ar", "العربية", "ماذا تريد أن تفعل؟"],
  ["ru", "Русский", "Что вы хотите сделать?"],
  ["zh-CN", "简体中文", "你想做什么？"],
  ["ja", "日本語", "何をしますか？"],
] as const;

test.beforeEach(async ({ page }, info) => {
  test.skip(info.project.name !== "desktop-chromium", "Runs across desktop and narrow viewport widths.");
  await page.emulateMedia({ reducedMotion: "reduce" });
});

async function checkWidths(page: Page, selector: string, label: string) {
  const controls = page.locator(selector);
  expect(await controls.count()).toBeGreaterThan(0);
  await expect.poll(() => controls.evaluateAll(items => items.filter(el =>
    el.scrollWidth > el.clientWidth + 2 || el.getBoundingClientRect().left < -1 ||
    el.getBoundingClientRect().right > innerWidth + 1
  ).map(el => el.className)), { message: label }).toEqual([]);
}

for (const [language, nativeName, heading] of locales) {
  test(`${language} remains readable after switching and reloading`, async ({ page }) => {
    await page.goto("/");
    await page.getByRole("button", { name: "Paramètres" }).click();
    const radio = page.locator(`[data-language-option="${language}"]`);
    await expect(radio.locator("span")).toHaveText(nativeName);
    await radio.click();
    await expect(radio).toHaveAttribute("aria-checked", "true");
    const dir = language === "ar" ? "rtl" : "ltr";
    await expect(page.locator("html")).toHaveAttribute("dir", dir);
    const widths = [375, 768, 1024, 1440];
    for (const width of widths) {
      await page.setViewportSize({ width, height: 812 });
      await checkWidths(page, ".settings-grid,.language-choice,.theme-choices,.setting-toggle,.settings-side", language + width);
      if (width === 375) await page.screenshot({ path: test.info().outputPath("settings.png") });
    }
    await page.keyboard.press("Escape");
    await page.reload();
    await expect(page.locator("html")).toHaveAttribute("lang", language);
    await expect(page.locator("html")).toHaveAttribute("dir", dir);
    await expect(page.locator("#goal-title")).toHaveText(heading);
    for (const width of widths) {
      await page.setViewportSize({ width, height: 812 });
      await checkWidths(page, ".topbar,.journey-nav,.goal-home,.goal-card", language + width);
      if (width === 375 || width === 1440) {
        await page.screenshot({ path: test.info().outputPath("home-" + width + ".png") });
      }
    }
  });
}

test("Arabic direction follows keyboard selection and leaves the document intact", async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 812 });
  await page.goto("/?mockOcrImage=1");
  await page.getByRole("button", { name: "Paramètres" }).click();
  const arabic = page.locator('[data-language-option="ar"]');
  await arabic.click();
  await arabic.press("ArrowLeft");
  await expect(page.locator('[data-language-option="ru"]')).toBeFocused();
  await expect(page.locator("html")).toHaveAttribute("dir", "ltr");
  await page.keyboard.press("ArrowLeft");
  await expect(arabic).toBeFocused();
  await expect(page.locator("html")).toHaveAttribute("dir", "rtl");
  await page.keyboard.press("Escape");
  await expect(page.locator(".goal-card > svg").first()).toHaveCSS("scale", "-1 1");
  await page.getByRole("button", { name: /^استخراج النص / }).click();
  await page.getByRole("button", { name: "استعراض" }).click();
  await page.getByRole("button", { name: "استخراج النص", exact: true }).click();
  const reader = page.locator(".ocr-reader");
  await reader.getByRole("button", { name: "النص المستخرج" }).click();
  await expect(reader.locator("pre")).toContainText("Texte reconnu localement");
  await expect(reader.locator("pre")).toHaveCSS("direction", "ltr");
  await checkWidths(page, ".reader-header,.reader-modes,.reader-copy-actions,.reader-text", "Arabic OCR");
  await page.screenshot({ path: test.info().outputPath("reader.png") });
  await page.keyboard.press("Escape");
  await expect(reader).toHaveCount(0);
});
