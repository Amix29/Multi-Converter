import type {
  MultiConverterApi,
  SizeEstimate,
  SizeRequest,
} from "../../lib/api/contracts";

type Client = Pick<
  MultiConverterApi,
  "estimateOutputSize" | "cancelConversion"
>;
export function createSizeEstimator(client: Client) {
  let pending: Promise<unknown> = Promise.resolve();
  const cache = new Map<string, SizeEstimate>();
  return {
    request(request: SizeRequest, sourceVersion: string) {
      let canceled = false,
        running = false;
      const { id, ...settings } = request;
      const key = JSON.stringify([settings, sourceVersion]);
      const promise = pending
        .catch(() => {})
        .then(async () => {
          if (canceled) return null;
          if (cache.has(key)) return cache.get(key)!;
          running = true;
          try {
            const result = await client.estimateOutputSize(request);
            if (canceled) return null;
            if (!Number.isFinite(result.outputBytes) || result.outputBytes <= 0)
              throw new Error("Invalid size");
            cache.set(key, result);
            if (cache.size > 64) cache.delete(cache.keys().next().value!);
            return result;
          } finally {
            running = false;
          }
        });
      pending = promise;
      return {
        promise,
        cancel() {
          canceled = true;
          if (running) void client.cancelConversion(id).catch(() => {});
        },
      };
    },
  };
}
