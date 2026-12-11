import { expect, test } from "@playwright/test";
test("PDF reader keeps 9:16 pages, thumbnails, manual controls and separate file navigation", async ({
  page,
}) => {
  await page.goto("/?mockOcrPdf=1");
  await page
    .getByRole("button", {
      name: "Extraire le texte Copier le texte de vos images et PDF.",
    })
    .click();
  await page.getByRole("button", { name: "Parcourir", exact: true }).click();
  await page
    .getByRole("button", { name: "Extraire le texte", exact: true })
    .last()
    .click();
  const reader = page.locator(".ocr-reader");
  const fileSwitcher = reader.getByRole("group", { name: "Fichier 1/2" });
  await expect(fileSwitcher).toHaveText("1/2");
  const controls = await fileSwitcher.boundingBox();
  const viewport = await reader.locator(".reader-viewport").boundingBox();
  expect(controls!.y + controls!.height).toBeLessThan(viewport!.y);
  await expect(reader.locator(".pdf-page-slot")).toHaveCount(3);
  await expect(
    reader.locator(".reader-thumbnail image").first(),
  ).toBeAttached();
  const paper = reader.locator(".reader-paper").first();
  await expect(paper.locator("image")).toBeAttached();
  const bounds = await paper.boundingBox();
  expect(bounds!.width / bounds!.height).toBeCloseTo(9 / 16, 2);
  await paper.locator(".reader-text-overlay").dblclick();
  await expect
    .poll(() => page.evaluate(() => window.getSelection()?.toString()))
    .not.toBe("");
  await page.screenshot({
    path: `docs/audits/2026-11-11/redesign/pdf-reader-${test.info().project.name}.png`,
  });
  const number = reader.getByRole("spinbutton", { name: "Page", exact: true });
  await number.fill("3");
  await number.press("Enter");
  await expect(number).toHaveValue("3");
  await expect(reader.locator('[data-page="3"]')).toBeInViewport();
  await reader
    .getByRole("spinbutton", { name: "Zoom en pourcentage", exact: true })
    .fill("100");
  await reader
    .getByRole("spinbutton", { name: "Zoom en pourcentage", exact: true })
    .press("Enter");
  await expect(
    reader.getByRole("spinbutton", {
      name: "Zoom en pourcentage",
      exact: true,
    }),
  ).toHaveValue("100");
  await reader.getByRole("button", { name: /Tourner/ }).click();
  const rotated = await paper.boundingBox();
  expect(rotated!.width / rotated!.height).toBeCloseTo(16 / 9, 2);
  await reader
    .getByRole("button", { name: "Texte extrait", exact: true })
    .click();
  await expect(reader.locator("pre").last()).toContainText("Page 3");
  await expect(number).toHaveValue("3");
  await reader.getByRole("button", { name: "Document", exact: true }).click();
  await expect(number).toHaveValue("3");
  await expect(reader.locator('[data-page="3"]')).toBeInViewport();
  await expect(reader.locator(".reader-prev")).toBeDisabled();
  const alignmentNotes = await page.evaluateHandle(() => {
    const messages: string[] = [];
    const observer = new MutationObserver(records => {
      for (const record of records) {
        for (const node of record.addedNodes) {
          if (!(node instanceof Element)) continue;
          const note = node.matches(".reader-geometry-note") ? node : node.querySelector(".reader-geometry-note");
          if (note?.textContent) messages.push(note.textContent);
        }
      }
    });
    observer.observe(document.querySelector(".ocr-reader")!, { childList: true, subtree: true });
    return messages;
  });
  await reader.locator(".reader-next").click();
  await expect(reader.locator("h2")).toHaveText("Notes.png");
  await expect(reader.locator(".reader-text-overlay")).toBeVisible();
  expect(await alignmentNotes.jsonValue()).toEqual([]);
  await alignmentNotes.dispose();
  await expect(reader.locator(".reader-pages")).toHaveCount(0);
  await expect(reader.locator(".reader-next")).toBeDisabled();
});

test("image canvas pans freely, anchors zoom and retains selectable text", async ({
  page,
}, info) => {
  test.skip(
    info.project.name !== "desktop-chromium",
    "Pointer geometry checked once on desktop.",
  );
  await page.goto("/?mockOcrImage=1");
  await page
    .getByRole("button", {
      name: "Extraire le texte Copier le texte de vos images et PDF.",
    })
    .click();
  await page.getByRole("button", { name: "Parcourir", exact: true }).click();
  await page
    .getByRole("button", { name: "Extraire le texte", exact: true })
    .last()
    .click();
  const paper = page.locator(".reader-paper");
  await expect(paper).toBeVisible();
  const viewport = page.locator(".reader-viewport");
  await viewport.hover();
  const before = await paper.boundingBox();
  await page.mouse.wheel(120, 170);
  await expect
    .poll(async () => Math.round((await paper.boundingBox())!.x))
    .toBe(Math.round(before!.x - 120));
  await page.keyboard.down("Control");
  await page.mouse.wheel(0, -120);
  await page.keyboard.up("Control");
  await expect
    .poll(async () => (await paper.boundingBox())!.width)
    .toBeGreaterThan(before!.width);
  await expect(paper.locator(".reader-text-overlay")).toHaveCount(1);
  await page.screenshot({
    path: "docs/audits/2026-11-11/redesign/image-reader.png",
  });
});
