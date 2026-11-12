import { api } from "../lib/api";
let pending: Promise<unknown> = Promise.resolve();
export function loadPreview(
  path: string,
  page: number,
  isStale: () => boolean,
  thumbnail = false,
  selection?: string,
) {
  const next = pending
    .catch(() => {})
    .then(async () => {
      if (isStale()) return null;
      try {
        const preview = await api.previewOcrPage(
          path,
          page,
          thumbnail,
          selection,
        );
        return { ...preview, selectionAligned: true };
      } catch (error) {
        if (!selection) throw error;
        if (isStale()) return null;
        // A bounded native cache may evict a rectified frame. Keep the document
        // readable, but never put its old OCR coordinates on different pixels.
        const preview = await api.previewOcrPage(path, page, thumbnail);
        return { ...preview, selectionAligned: false };
      }
    });
  pending = next;
  return next;
}
