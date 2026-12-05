import { beforeEach, expect, it, vi } from "vitest";
const render = vi.hoisted(() => vi.fn());
vi.mock("../../src/lib/api", () => ({ api: { previewOcrPage: render } }));
import { loadPreview } from "../../src/ocr/previewQueue";
beforeEach(() => render.mockReset());
it("falls back to readable source pixels without claiming old OCR alignment", async () => {
  render.mockRejectedValueOnce(new Error("OCR_PREVIEW_EXPIRED"));
  render.mockResolvedValueOnce({ image: "original", width: 600, height: 800 });
  const preview = await loadPreview(
    "document.pdf",
    2,
    () => false,
    false,
    "expired-token",
  );
  expect(preview).toMatchObject({ image: "original", selectionAligned: false });
  expect(render.mock.calls).toEqual([
    ["document.pdf", 2, false, "expired-token"],
    ["document.pdf", 2, false],
  ]);
});
it("serializes native previews and skips pages that leave the viewport while queued", async () => {
  let finish!: (value: unknown) => void;
  render.mockReturnValueOnce(new Promise((resolve) => (finish = resolve)));
  const first = loadPreview("document.pdf", 1, () => false);
  let stale = false;
  const next = loadPreview("document.pdf", 2, () => stale);
  await vi.waitFor(() => expect(render).toHaveBeenCalledTimes(1));
  stale = true;
  finish({ image: "page-one", width: 600, height: 800 });
  await expect(first).resolves.toMatchObject({ selectionAligned: true });
  await expect(next).resolves.toBeNull();
  expect(render).toHaveBeenCalledTimes(1);
});
