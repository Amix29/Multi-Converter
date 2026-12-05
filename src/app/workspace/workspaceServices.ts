import { api } from "../../lib/api";
import { createSizeEstimator } from "./sizeEstimates";
export const estimator = createSizeEstimator(api);
let previewQueue: Promise<unknown> = Promise.resolve();
export function loadSourcePreview(path: string, stale: () => boolean) {
  const task = previewQueue
    .catch(() => {})
    .then(() => (stale() ? null : api.previewSourceImage(path)));
  previewQueue = task;
  return task;
}
