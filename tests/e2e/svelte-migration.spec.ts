import { expect, test } from "@playwright/test";
import manifest from "../../package.json" with { type: "json" };

test.beforeEach(async ({ page }, info) => {
  test.skip(
    info.project.name !== "desktop-chromium",
    "Shared migration coverage runs once on desktop.",
  );
  await page.emulateMedia({ reducedMotion: "reduce" });
});

test("Bits select supports keyboard, typeahead, dismissal and stream-copy state", async ({
  page,
}) => {
  await page.setViewportSize({ width: 375, height: 900 });
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.goto("/?mockMediaFiles=1");
  await page
    .getByRole("button", {
      name: /^(Convertir Changer|Extraire le texte Copier)/,
    })
    .nth((await page.url()).includes("mockOcr") ? 1 : 0)
    .click();
  await page.getByRole("button", { name: "Parcourir" }).click();
  const row = page.getByTestId("workspace-file").first();
  const mode = row.getByRole("combobox", { name: /Traitement/ });
  await mode.focus();
  await page.keyboard.press("Space");
  await expect(page.getByRole("listbox")).toBeVisible();
  const menuBounds = await page.getByRole("listbox").boundingBox();
  expect(menuBounds!.x).toBeGreaterThanOrEqual(0);
  expect(menuBounds!.x + menuBounds!.width).toBeLessThanOrEqual(375);
  await page.keyboard.press("End");
  await page.keyboard.press("Enter");
  await expect(mode).toContainText("Copier");
  await expect(mode).toBeFocused();
  await expect(row.getByRole("combobox")).toHaveCount(2);
  await mode.click();
  await page.keyboard.press("Home");
  await page.keyboard.press("Enter");
  await expect(mode).toContainText("Réencoder");
  await mode.click();
  await page.keyboard.type("Cop");
  await page.keyboard.press("Enter");
  await expect(mode).toContainText("Copier");
  await mode.click();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("listbox")).toHaveCount(0);
  await expect(mode).toBeFocused();
  expect(errors).toEqual([]);
});

test("all ten language preferences persist and both themes follow their owner", async ({
  page,
}) => {
  await page.emulateMedia({ colorScheme: "dark" });
  await page.goto("/");
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
  await page.getByRole("button", { name: "Paramètres" }).click();
  const settings = page.locator(".settings-panel");
  await expect(settings).toContainText(manifest.version);
  await expect(settings.getByRole("radio")).toHaveCount(10);
  for (const language of ["en", "es", "de", "pt", "it", "ar", "ru", "zh-CN", "ja", "fr"]) {
    await settings.locator(`[data-language-option="${language}"]`).click();
    await expect(page.locator("html")).toHaveAttribute("lang", language);
    await expect(page.locator("html")).toHaveAttribute("dir", language === "ar" ? "rtl" : "ltr");
    await expect(
      settings.locator(`[data-language-option="${language}"]`),
    ).toHaveAttribute("aria-checked", "true");
    expect(
      await page.evaluate(() =>
        localStorage.getItem("multi-converter-language"),
      ),
    ).toBe(language);
  }
  await settings.locator(".theme-choices button").nth(1).click();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "light");
  await page.keyboard.press("Escape");
  await page.reload();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "light");
  await expect(page.locator("html")).toHaveAttribute("lang", "fr");
});

test("twenty overlay cycles release focus traps, DOM and owned global listeners", async ({
  page,
}) => {
  await page.addInitScript(() => {
    const listeners = new Map<
      EventTarget,
      Map<string, Set<EventListenerOrEventListenerObject>>
    >();
    const add = EventTarget.prototype.addEventListener;
    const remove = EventTarget.prototype.removeEventListener;
    EventTarget.prototype.addEventListener = function (
      type,
      listener,
      options,
    ) {
      if (
        (this === window || this === document) &&
        listener &&
        !(typeof options === "object" && options.once)
      ) {
        const byType = listeners.get(this) ?? new Map();
        const capture =
          typeof options === "boolean" ? options : Boolean(options?.capture);
        const key = `${type}:${capture}`;
        const set = byType.get(key) ?? new Set();
        set.add(listener);
        byType.set(key, set);
        listeners.set(this, byType);
      }
      return add.call(this, type, listener, options);
    };
    EventTarget.prototype.removeEventListener = function (
      type,
      listener,
      options,
    ) {
      const capture =
        typeof options === "boolean" ? options : Boolean(options?.capture);
      if (listener)
        listeners.get(this)?.get(`${type}:${capture}`)?.delete(listener);
      return remove.call(this, type, listener, options);
    };
    Object.defineProperty(window, "migrationListenerCount", {
      value: () =>
        [...listeners.values()].reduce(
          (sum, map) =>
            sum + [...map.values()].reduce((total, set) => total + set.size, 0),
          0,
        ),
    });
  });
  const count = () =>
    page.evaluate(() =>
      (
        window as unknown as { migrationListenerCount(): number }
      ).migrationListenerCount(),
    );
  await page.goto("/?mockOcrImage=1&mockSlowOcr=1");
  await page
    .getByRole("button", {
      name: /^(Convertir Changer|Extraire le texte Copier)/,
    })
    .nth((await page.url()).includes("mockOcr") ? 1 : 0)
    .click();
  await page.getByRole("button", { name: "Parcourir" }).click();
  const trigger = page.getByRole("button", { name: "Paramètres" });
  for (let cycle = 0; cycle < 2; cycle++) {
    await trigger.click();
    await expect(page.locator(".settings-panel")).toBeVisible();
    await page.keyboard.press("Escape");
  }
  await expect(page.locator("[data-mc-modal]")).toHaveCount(0);
  // Svelte installs delegated event types once on the first lazy reader mount.
  // Warm that boundary before measuring repeated mounts for leaks.
  const warmup = page
    .getByRole("button", { name: "Extraire le texte", exact: true })
    .last();
  await warmup.click();
  await expect(page.locator(".ocr-reader")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(warmup).toBeFocused();
  const before = await count();
  for (let cycle = 0; cycle < 20; cycle++) {
    await trigger.click();
    await expect(page.locator(".settings-panel")).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(trigger).toBeFocused();
  }
  await expect(page.locator("[data-mc-modal]")).toHaveCount(0);
  await expect(page.locator("body")).not.toHaveClass(/has-open-modal/);
  expect(await count()).toBe(before);
  const extract = page
    .getByRole("button", { name: "Extraire le texte", exact: true })
    .last();
  for (let cycle = 0; cycle < 20; cycle++) {
    await extract.click();
    await expect(page.locator(".ocr-reader")).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(extract).toBeFocused();
  }
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(page.locator("body")).not.toHaveClass(/has-open-modal/);
  expect(await count()).toBe(before);
});

test("dark and light product captures preserve actions at reference widths", async ({
  page,
}) => {
  // Eight page loads and geometry checks run in a single scenario.
  test.slow();
  for (const theme of ["light", "dark"]) {
    await page.goto("/");
    await page.evaluate(
      (value) => localStorage.setItem("multi-converter.theme", value),
      theme,
    );
    for (const width of [375, 768, 1024, 1440]) {
      await page.setViewportSize({ width, height: 900 });
      await page.goto("/?mockMediaFiles=1");
      await page
        .getByRole("button", {
          name: /^(Convertir Changer|Extraire le texte Copier)/,
        })
        .nth((await page.url()).includes("mockOcr") ? 1 : 0)
        .click();
      await page.getByRole("button", { name: "Parcourir" }).click();
      await expect(page.locator("html")).toHaveAttribute("data-theme", theme);
      expect(
        await page.evaluate(
          () => document.documentElement.scrollWidth - window.innerWidth,
        ),
      ).toBeLessThanOrEqual(1);
      await expect(
        page.getByRole("button", { name: "Convertir", exact: true }),
      ).toBeVisible();
      for (const row of await page.getByTestId("workspace-file").all()) {
        const bounds = (await row.boundingBox())!;
        for (const control of await row.getByRole("combobox").all()) {
          const controlBounds = (await control.boundingBox())!;
          expect(controlBounds.y + controlBounds.height).toBeLessThanOrEqual(
            bounds.y + bounds.height,
          );
        }
      }
      await page.screenshot({
        path: test.info().outputPath(`svelte-${theme}-${width}.png`),
        fullPage: true,
      });
    }
  }
});
