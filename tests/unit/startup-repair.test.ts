import { expect, test, vi } from "vitest";
import { createTauriApi } from "../../src/lib/api/tauriAdapter";

const invoke = vi.hoisted(() => vi.fn());
vi.mock("@tauri-apps/api/core", () => ({ invoke }));

function deferred() {
  let done!: () => void;
  const pending = new Promise<void>(resolve => { done = resolve; });
  return { done, pending };
}

test("image imports, OCR cancellation and media analysis do not wait for Office", async () => {
  const reader = deferred();
  const media = deferred();
  const documents = deferred();
  const stages = { reader, media, documents };
  const imported: string[] = [];
  invoke.mockImplementation(async (name: string, args) => {
    if (name === "repair_resources") {
      const scope = args.scope as keyof typeof stages;
      await stages[scope].pending;
      return { selectiveRepair: true, repairedResources: [scope], downloadedBytes: 2 };
    }
    if (name === "describe_paths") {
      imported.push(args.paths[0]);
      return { files: [] };
    }
    if (name === "start_conversion") return { outputPath: "out/scan.ico" };
    if (name === "bootstrap_dependencies") return { checks: [] };
    throw new Error("Unexpected native operation " + name);
  });
  const api = createTauriApi();
  const checking = api.bootstrapDependencies();
  const folder = api.describePaths(["videos"]);
  await api.describePaths(["scan.PNG"]);
  expect(imported).toEqual(["scan.PNG"]);
  const job = api.recognizeImage("scan.PNG", "cancel-me");
  const canceled = expect(job).rejects.toThrow("Canceled");
  expect(await api.cancelOcr("cancel-me")).toBe(true);
  await canceled;
  reader.done();
  await Promise.resolve();
  expect(imported).toEqual(["scan.PNG"]);
  media.done();
  await folder;
  expect(imported).toEqual(["scan.PNG", "videos"]);
  await expect(api.convert({
    id: "icon", inputPath: "scan.PNG", targetFormat: "ico", outputDir: "out",
  })).resolves.toMatchObject({ outputPath: "out/scan.ico" });
  const doc = api.convert({ id: "office", inputPath: "note.docx", targetFormat: "pdf", outputDir: "out" });
  const abort = expect(doc).rejects.toThrow("Canceled");
  expect(await api.cancelConversion("office")).toBe(true);
  await abort;
  documents.done();
  expect(await checking).toMatchObject({
    repairedResources: ["documents", "media", "reader"],
    downloadedBytes: 6,
  });
  expect(invoke).not.toHaveBeenCalledWith("recognize_image", expect.anything());
});

test("a slow OCR download never blocks video analysis, conversion or concurrent checks", async () => {
  const slow = deferred();
  const called: string[] = [];
  invoke.mockClear();
  invoke.mockImplementation(async (name: string, args) => {
    if (name === "repair_resources") {
      called.push(args.scope);
      if (args.scope === "reader") await slow.pending;
      return { selectiveRepair: true, downloadedBytes: args.scope === "reader" ? 11 : 0 };
    }
    if (name === "bootstrap_dependencies") return { checks: [] };
    if (name === "describe_paths") return { files: ["video"] };
    if (name === "start_conversion") return { outputPath: "out/movie.mp4" };
    throw new Error("Unexpected native operation " + name);
  });
  const api = createTauriApi();
  const checks = [api.bootstrapDependencies(), api.bootstrapDependencies()];
  try {
    expect(called.sort()).toEqual(["documents","media","reader"]);
    await expect(api.describePaths(["movie.mov"])).resolves.toMatchObject({ files: ["video"] });
    await expect(api.convert({
      id: "movie", inputPath: "movie.mov", targetFormat: "mp4", outputDir: "out",
    })).resolves.toMatchObject({ outputPath: "out/movie.mp4" });
    expect(invoke).not.toHaveBeenCalledWith("bootstrap_dependencies");
  } finally {
    slow.done();
  }
  for (const result of await Promise.all(checks)) expect(result.downloadedBytes).toBe(11);
});

test("a failed document check cannot clear the OCR barrier before it settles", async () => {
  const slow = deferred();
  invoke.mockClear();
  invoke.mockImplementation(async (name: string, args) => {
    if (name !== "repair_resources") throw Error("Unexpected " + name);
    if (args.scope === "documents") throw Error("Office");
    if (args.scope === "reader") await slow.pending;
    return { selectiveRepair: true };
  });
  const api = createTauriApi();
  const checked = expect(api.bootstrapDependencies()).rejects.toThrow("Office");
  await new Promise(resolve => setTimeout(resolve, 0));
  const job = expect(api.recognizeImage("image.png", "one")).rejects.toThrow("Canceled");
  try {
    expect(await api.cancelOcr("one")).toBe(true);
    await job;
    expect(invoke).not.toHaveBeenCalledWith("recognize_image", expect.anything());
  } finally {
    slow.done();
  }
  await checked;
});
