import { describe, expect, it, vi } from "vitest";
import { createSizeEstimator } from "../../src/app/workspace/sizeEstimates";
import type { SizeRequest, SizeEstimate } from "../../src/lib/api/contracts";
const request = (
  id: string,
  qualityProfile: SizeRequest["qualityProfile"] = "balanced",
): SizeRequest => ({
  id,
  inputPath: "/photo.png",
  targetFormat: "jpg",
  qualityProfile,
  mediaMode: "convert",
});
const result = { inputBytes: 1000, outputBytes: 650, estimated: false };

describe("size calculations", () => {
  it("cancels obsolete work and never caches its late result", async () => {
    let finish!: (value: SizeEstimate) => void;
    const client = {
      estimateOutputSize: vi.fn(
        () =>
          new Promise<SizeEstimate>((resolve) => {
            finish = resolve;
          }),
      ),
      cancelConversion: vi.fn(async () => true),
    };
    const estimator = createSizeEstimator(client);
    const old = estimator.request(request("old"), "version1");
    await vi.waitFor(() =>
      expect(client.estimateOutputSize).toHaveBeenCalledTimes(1),
    );
    old.cancel();
    const next = estimator.request(request("next", "high"), "version1");
    finish(result);
    expect(await old.promise).toBeNull();
    await vi.waitFor(() =>
      expect(client.estimateOutputSize).toHaveBeenCalledTimes(2),
    );
    finish({ ...result, outputBytes: 850 });
    expect((await next.promise)?.outputBytes).toBe(850);
    expect(client.cancelConversion).toHaveBeenCalledWith("old");
  });

  it("reuses only the same source version and complete settings", async () => {
    const client = {
      estimateOutputSize: vi.fn(async () => result),
      cancelConversion: vi.fn(async () => true),
    };
    const estimator = createSizeEstimator(client);
    await estimator.request(request("1"), "version1").promise;
    await estimator.request(request("2"), "version1").promise;
    expect(client.estimateOutputSize).toHaveBeenCalledTimes(1);
    await estimator.request(request("3", "high"), "version1").promise;
    await estimator.request(request("4"), "version2").promise;
    await estimator.request(
      { ...request("5"), targetFormat: "png" },
      "version2",
    ).promise;
    expect(client.estimateOutputSize).toHaveBeenCalledTimes(4);
  });

  it("skips canceled queued work and recovers after an error", async () => {
    const client = {
      estimateOutputSize: vi
        .fn()
        .mockRejectedValueOnce(new Error("failed"))
        .mockResolvedValue(result),
      cancelConversion: vi.fn(async () => true),
    };
    const estimator = createSizeEstimator(client);
    const skipped = estimator.request(request("skip"), "v1");
    skipped.cancel();
    expect(await skipped.promise).toBeNull();
    await expect(
      estimator.request(request("failure"), "v1").promise,
    ).rejects.toThrow("failed");
    expect(await estimator.request(request("retry"), "v1").promise).toEqual(
      result,
    );
    expect(client.estimateOutputSize).toHaveBeenCalledTimes(2);
  });
});
