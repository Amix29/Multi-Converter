import type { FileItem } from "../types";

export function conversionConcurrency(jobs: FileItem[]) {
  const total = jobs.length;
  if (total <= 1) return total;
  const cores = Math.max(1, Math.floor(navigator.hardwareConcurrency || 2));
  const totalBytes = jobs.reduce(
    (sum, file) => sum + Math.max(0, file.size || 0),
    0,
  );
  const largestBytes = jobs.reduce(
    (max, file) => Math.max(max, file.size || 0),
    0,
  );
  const videoJobs = jobs.filter((file) => file.categoryId === "video").length;
  const heavyBatch =
    totalBytes > 1.4 * 1024 * 1024 * 1024 || largestBytes > 850 * 1024 * 1024;
  const coreLimit = cores <= 2 ? 1 : cores <= 4 ? 2 : cores <= 8 ? 3 : 4;
  const videoLimit =
    videoJobs > 0
      ? Math.max(1, Math.min(coreLimit, Math.floor(cores / 3) || 1))
      : coreLimit;
  const heavyLimit = heavyBatch
    ? Math.min(videoJobs > 0 ? 1 : 2, videoLimit)
    : videoLimit;
  return Math.max(1, Math.min(total, heavyLimit));
}

export async function runWithConcurrency<T>(
  items: T[],
  limit: number,
  worker: (item: T) => Promise<void>,
) {
  let cursor = 0;
  const workers = Array.from(
    { length: Math.min(limit, items.length) },
    async () => {
      while (cursor < items.length) {
        const item = items[cursor];
        cursor += 1;
        await worker(item);
      }
    },
  );
  await Promise.all(workers);
}
