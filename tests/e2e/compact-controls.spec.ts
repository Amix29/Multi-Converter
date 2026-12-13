import { expect, test, type Locator } from "@playwright/test";

async function checkScrollArea(area: Locator) {
  const box = await area.evaluate((element) => {
    const thumb = getComputedStyle(element, "::-webkit-scrollbar-thumb");
    return {
      width: element.clientWidth, content: element.scrollWidth,
      thumb: thumb.backgroundColor, radius: thumb.borderRadius,
      arrows: getComputedStyle(element, "::-webkit-scrollbar-button").display,
    };
  });
  expect(box.content).toBeLessThanOrEqual(box.width + 1);
  expect(box.thumb).not.toBe("rgba(0, 0, 0, 0)");
  expect(box.radius).not.toBe("0px");
  expect(box.arrows).toBe("none");
}

test("settings scroll inside the panel and keep the close button in reach", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/");
  await page.getByRole("button", { name: "Paramètres", exact: true }).click();
  const grid = page.locator(".settings-grid");
  const header = page.locator(".settings-header");
  await expect(grid).toBeVisible();
  for (const [width, height] of [[1180, 760], [1024, 640], [768, 600], [375, 667], [1440, 900]]) {
    await page.setViewportSize({ width, height });
    await checkScrollArea(grid);
    await header.scrollIntoViewIfNeeded();
    const top = (await header.boundingBox())!.y;
    const scroll = await grid.evaluate((el) => {
      el.scrollTop = el.scrollHeight;
      return el.scrollTop;
    });
    if (height < 700) expect(scroll).toBeGreaterThan(0);
    await expect(header.getByRole("button", { name: "Fermer", exact: true })).toBeInViewport();
    expect((await header.boundingBox())!.y).toBeCloseTo(top, 0);
    await expect(grid.locator(".update-settings-card").last()).toBeInViewport();
  }
});

test("a long video explains its minimum, restores estimates and responds to track changes", async ({ page }) => {
  await page.goto("/?mockMediaFiles=1&mockLongVideo=1");
  await page.getByRole("button", { name: /^Compresser / }).click();
  await page.getByRole("button", { name: "Parcourir", exact: true }).click();
  const row = page.getByTestId("workspace-file").first();
  const limit = row.getByRole("spinbutton", { name: "Taille maximale" });
  const result = row.getByTestId("size-comparison");
  const run = page.getByRole("button", { name: "Compresser", exact: true });
  await expect(limit).toHaveAttribute("min", "5");
  await limit.fill("1");
  await expect(run).toBeDisabled();
  await expect(result).toContainText("Minimum : 5 Mo");
  await expect(result).not.toContainText("Connue après conversion");
  await result.getByRole("button", { name: "Utiliser le minimum" }).click();
  await expect(limit).toHaveValue("5");
  await expect(run).toBeEnabled();
  await expect(result).toContainText("≈");
  const minus = row.getByRole("button", { name: "Diminuer · Taille maximale" });
  const plus = row.getByRole("button", { name: "Augmenter · Taille maximale" });
  await expect(minus).toBeDisabled();
  expect((await plus.boundingBox())!.width).toBeGreaterThanOrEqual(30);
  await plus.click();
  await expect(limit).toHaveValue("6");
  await minus.click();
  await limit.press("ArrowDown");
  await expect(limit).toHaveValue("5");
  await row.getByRole("button", { name: "Réglages vidéo" }).click();
  const dialog = page.getByRole("dialog", { name: "Réglages vidéo" });
  await checkScrollArea(dialog.locator(".video-settings-scroll"));
  await dialog.getByRole("tab", { name: "Pistes" }).click();
  await dialog.getByRole("combobox", { name: "Audio", exact: true }).click();
  await page.getByRole("option", { name: "Sans audio" }).click();
  await dialog.getByRole("tab", { name: "Vidéo", exact: true }).click();
  const advanced = dialog.getByRole("spinbutton", { name: "Taille maximale" });
  await expect(advanced).toHaveAttribute("min", "2");
  await advanced.fill("1");
  const apply = dialog.getByRole("button", { name: "Appliquer", exact: true });
  await apply.click();
  await expect(dialog.getByRole("alert")).toContainText("entre 2 et 100000");
  await advanced.fill("2");
  await apply.click();
  await expect(limit).toHaveValue("2");
  await expect(limit).toHaveAttribute("min", "2");
  await expect(result).toContainText("≈");
});

test("update notes scroll without pushing the actions out of the dialog", async ({ page }) => {
  await page.route("https://**/*", (route) => route.abort());
  await page.goto("/?mockUpdate=1");
  await page.locator("[data-update-details-trigger]").click();
  const dialog = page.locator(".update-dialog");
  const notes = dialog.locator(".update-release-notes");
  await expect(notes).toContainText("Highlights");
  await notes.evaluate((element) => {
    const content = element.querySelector(".release-note-content")!;
    for (let i = 0; i < 10; i++) element.appendChild(content.cloneNode(true));
  });
  for (const [width, height] of [[1180, 760], [940, 640], [768, 600], [375, 667]]) {
    await page.setViewportSize({ width, height });
    await checkScrollArea(notes);
    expect(await notes.evaluate((el) => el.scrollHeight > el.clientHeight)).toBe(true);
    await expect(dialog.getByRole("button", { name: "Mettre à jour" })).toBeInViewport({ ratio: 1 });
    expect(await dialog.evaluate((el) => el.scrollHeight - el.clientHeight)).toBeLessThanOrEqual(1);
  }
  await dialog.getByRole("button", { name: "Annuler" }).click();
  await expect(page.getByTestId("update-reminder")).toBeVisible();
});

test("a narrow video batch keeps the full number and minimum action inside each row", async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 812 });
  await page.goto("/?mockLargeBatch=60&mockLargeVideoBatch=1&mockLongVideo=1");
  await page.getByRole("button", { name: /^Convertir / }).click();
  await page.getByRole("button", { name: "Parcourir", exact: true }).click();
  const list = page.getByTestId("workspace-table");
  const rows = list.getByTestId("workspace-file");
  const first = rows.first();
  const limit = first.getByRole("spinbutton", { name: "Taille maximale" });
  await limit.fill("1");
  const useMinimum = first.getByRole("button", { name: "Utiliser le minimum" });
  await expect(useMinimum).toBeInViewport({ ratio: 1 });
  for (const width of [375, 320, 481, 480, 375]) {
    await page.setViewportSize({ width, height: 812 });
    await expect.poll(() => rows.evaluateAll(items => {
      const row = items[0].getBoundingClientRect();
      const action = items[0].querySelector(".use-minimum")!.getBoundingClientRect();
      const next = items[1].getBoundingClientRect();
      return action.bottom <= row.bottom && action.right <= row.right && row.bottom <= next.top + 1;
    })).toBe(true);
  }
  await useMinimum.click();
  await expect(limit).toHaveValue("5");
  await limit.fill("100000");
  await expect.poll(() => limit.evaluate(el => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
  await list.evaluate(el => { el.scrollTop = el.scrollHeight; });
  await expect(rows.last()).toContainText("conversion-0060.mp4");
  await expect(rows.last().getByTestId("size-comparison")).toBeInViewport({ ratio: 1 });
});
