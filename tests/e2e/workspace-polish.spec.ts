import { expect, test, type Page } from "@playwright/test";

test("the app header and drop area use the platform artwork in both themes", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: /^Convertir / }).click();
  const marks = page.locator(".brand-mark img, .sketch-orbit img");
  await expect(marks).toHaveCount(2);
  for (const theme of ["light", "dark"]) {
    await page.evaluate(value => { document.documentElement.dataset.theme = value; }, theme);
    for (const mark of await marks.all()) {
      await mark.evaluate((img: HTMLImageElement) => img.decode());
      if (process.platform === "darwin") {
        await expect(mark).toHaveJSProperty("naturalWidth", 512);
        await expect(mark).toHaveCSS("content", "normal");
        await expect(mark).toHaveAttribute("src", (await page.locator('link[rel="icon"]').getAttribute("href"))!);
      } else {
        await expect(mark).toHaveClass("standard-mark");
        if (theme === "dark") await expect(mark).toHaveCSS("content", /url\(/);
      }
    }
  }
});

async function open(page: Page, query = "mockMediaFiles=1") {
  await page.goto(`/?${query}`);
  await page.getByRole("button", { name: /^Convertir / }).click();
  await page.getByRole("button", { name: "Parcourir", exact: true }).click();
  await expect(page.getByTestId("workspace-file").first()).toBeVisible();
}

test("video settings, size and actions fit their own virtual row at every breakpoint", async ({ page }) => {
  await open(page);
  const rows = page.getByTestId("workspace-file");
  await expect(rows.first().locator(".size-comparison small")).toBeVisible();
  for (const width of [375, 480, 481, 767, 768, 1024, 1440]) {
    await page.setViewportSize({ width, height: 850 });
    await expect.poll(() => rows.evaluateAll(items => items.every(row => {
      const box = row.getBoundingClientRect();
      return Array.from(row.querySelectorAll("button,input,.size-comparison,.choice-label")).every(child => {
        const rect = child.getBoundingClientRect();
        return rect.bottom <= box.bottom + 1 && rect.top >= box.top - 1
          && rect.left >= box.left && rect.right <= box.right + 1;
      });
    })), { message: String(width) }).toBe(true);
    await page.screenshot({ path: test.info().outputPath("video-" + width + ".png") });
  }
});

test("video controls fit in dark mode across all ten languages", async ({ page }) => {
  test.slow();
  await page.emulateMedia({ colorScheme: "dark", reducedMotion: "reduce" });
  await page.goto("/?mockMediaFiles=1");
  for (const language of ["de", "en", "es", "fr", "it", "pt", "ar", "ru", "zh-CN", "ja"]) {
    await page.evaluate(lang => localStorage.setItem("multi-converter-language", lang), language);
    await page.reload();
    await expect(page.locator("html")).toHaveAttribute("lang", language);
    await page.locator(".goal-card").first().click();
    await page.locator(".drop-zone .primary-button").click();
    await expect(page.locator(".size-comparison small").first()).toBeVisible();
    for (const width of [375, 480, 481, 767, 768, 1024, 1440]) {
      await page.setViewportSize({ width, height: 812 });
      const controls = page.locator(".workspace-heading,.workspace-batch-heading,.workspace-file,.choice-select,.workspace-file-settings");
      await expect.poll(() => controls.evaluateAll(elements =>
        elements.filter(el => el.scrollWidth > el.clientWidth + 2 ||
          el.scrollHeight > el.clientHeight + 3 || el.getBoundingClientRect().left < -1 ||
          el.getBoundingClientRect().right > innerWidth + 1)
          .map(el => el.className),
      ), { message: language + " / " + width }).toEqual([]);
    }
  }
});

test("single image previews fit with their filename at laptop height", async ({ page }) => {
  await page.setViewportSize({ width: 1024, height: 768 });
  for (const goal of ["Convertir", "Compresser", "Extraire le texte"]) {
    await page.goto("/?mockOcrImage=1");
    await page.locator(".goal-card").filter({ hasText: goal }).click();
    await page.getByRole("button", { name: "Parcourir", exact: true }).click();
    const card = page.getByTestId("workspace-file");
    await expect(card.locator(".source-preview")).toBeVisible();
    await expect.poll(() => card.evaluate(el => el.scrollHeight - el.clientHeight)).toBeLessThanOrEqual(1);
  }
});

test("cancelled bulk settings do not reappear and short dialogs scroll", async ({ page }) => {
  await open(page);
  const trigger = page.getByRole("button", { name: "Réglages groupés", exact: true });
  const modal = page.getByRole("dialog", { name: "Réglages groupés" });
  const format = modal.getByRole("combobox", { name: /^Format de sortie/ });
  await trigger.click();
  await format.fill("webm");
  await page.getByRole("option", { name: "WebM", exact: true }).click();
  await expect(format).toHaveValue("WebM");
  await page.keyboard.press("Escape");
  await expect(trigger).toBeFocused();
  await trigger.click();
  await expect(format).toHaveValue("Conserver les formats");
  await page.setViewportSize({ width: 375, height: 350 });
  await expect(modal).toBeInViewport({ ratio: 0.99 });
  const apply = modal.getByRole("button", { name: /Appliquer/ });
  await apply.focus();
  await expect(apply).toBeInViewport({ ratio: 0.95 });
});

test("batch quality does not discard the searchable PDF preset", async ({ page }) => {
  await open(page, "mockOcrPdf=1");
  await page.getByRole("button", { name: "Réglages PDF" }).click();
  await page.getByRole("button", { name: "Appliquer", exact: true }).click();
  const pdf = page.getByTestId("workspace-file").first();
  await expect(pdf.getByText(/^PDF interrogeable/)).toBeVisible();
  await page.getByRole("button", { name: "Réglages groupés", exact: true }).click();
  await page.getByRole("button", { name: "Appliquer aux fichiers compatibles" }).click();
  await expect(pdf.getByText(/^PDF interrogeable/)).toBeVisible();
  await expect(page.getByRole("button", { name: "Convertir", exact: true })).toBeEnabled();
});

test("removing files from the keyboard keeps focus on a useful control", async ({ page }) => {
  await open(page, "mockLargeBatch=3");
  const remove = page.getByRole("button", { name: /^Retirer/ });
  await remove.nth(1).press("Enter");
  await expect(remove).toHaveCount(2);
  await expect(remove.last()).toBeFocused();
  await remove.last().press("Enter");
  await expect(remove).toHaveCount(1);
  await expect(remove).toBeFocused();
  await remove.press("Enter");
  await expect(page.getByRole("button", { name: "Parcourir", exact: true })).toBeFocused();
});

test("reduced motion disables decorative movement, including keyboard feedback", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/?mockOcrImage=1");
  const goal = page.locator(".goal-card").first();
  await goal.focus();
  await expect(goal.locator(":scope > svg")).toHaveCSS("transform", "none");
  await goal.press("Enter");
  await page.getByRole("button", { name: "Parcourir", exact: true }).click();
  const file = page.getByTestId("workspace-file");
  await expect(file).toHaveCSS("animation-name", "none");
  await expect(file.locator(".size-comparison strong")).toHaveCSS("animation-name", "none");
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await expect(file).toHaveCSS("animation-name", "workspace-arrive");
});

test("extension searches tolerate pasted whitespace in both menus", async ({ page }) => {
  await open(page, "mockLargeBatch=2");
  const bulk = page.getByRole("button", { name: "Réglages groupés", exact: true });
  for (const container of [page.getByTestId("workspace-file").first(), page.locator(".workspace-bulk")]) {
    if (!(await container.isVisible())) await bulk.click();
    const search = container.getByRole("combobox", { name: /^Format de sortie/ });
    await search.fill("  .JpEg  ");
    await expect(page.getByRole("option", { name: "JPEG", exact: true })).toBeVisible();
    await expect.poll(() => page.getByRole("listbox").evaluate(menu => {
      const bounds = menu.getBoundingClientRect();
      const width = document.documentElement.clientWidth;
      return bounds.left >= 0 && bounds.right <= width + 1 &&
        document.documentElement.scrollWidth <= width + 1;
    })).toBe(true);
    await page.keyboard.press("Escape");
    await expect(page.getByRole("listbox")).toHaveCount(0);
  }
});

test("returning to results never leaves a stale empty filter", async ({ page }) => {
  await open(page, "mockOcrImage=1");
  const button = (name: string) => page.getByRole("button", { name, exact: true });
  await button("Convertir").click();
  await expect(button("Exporter vers Téléchargements")).toBeVisible();
  await page.getByRole("button", { name: /^Erreurs/ }).click();
  await expect(page.locator(".job-row")).toHaveCount(0);
  await button("Préparer").click();
  await button("Résultats").click();
  await expect(page.locator(".job-row")).toHaveCount(1);
});

test("resetting a same-format PNG preset restores a usable conversion target", async ({ page }) => {
  await open(page, "mockOcrImage=1");
  const preset = page.getByRole("button", { name: "Réglages image", exact: true });
  const dialog = page.getByRole("dialog", { name: "Réglages image" });
  await preset.click();
  await dialog.getByRole("combobox", { name: "Format de sortie", exact: true }).click();
  await dialog.getByRole("option", { name: "PNG", exact: true }).click();
  await dialog.getByRole("button", { name: "Appliquer", exact: true }).click();
  const format = page.getByTestId("workspace-file").getByRole("combobox", { name: /^Format de sortie/ });
  await expect(format).toHaveValue("PNG");
  await preset.click();
  await dialog.getByRole("button", { name: "Revenir aux réglages simples" }).click();
  await expect(format).toHaveValue("JPEG");
  await expect(page.getByRole("button", { name: "Convertir", exact: true })).toBeEnabled();
});
