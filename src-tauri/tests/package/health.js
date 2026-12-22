export async function measureEngineChecks() {
  const invoke = (cmd, args = {}) => window.__TAURI_INTERNALS__.invoke(cmd, args);
  const samples = [];
  for (let i = 0; i < 3; i++) {
    const start = performance.now();
    const times = {};
    for (const scope of ["reader", "media", "documents"]) {
      const before = performance.now();
      const report = await invoke("repair_resources", { scope, installVisualCpp: false });
      times[scope] = Math.ceil(performance.now() - before);
      if (!report.selectiveRepair || report.downloadedBytes !== 0 ||
          report.repairedResources.length || report.damagedResources.length || report.needsVisualCpp) {
        throw Error("Unexpected changes during healthy " + scope + " check " + JSON.stringify(report));
      }
    }
    const before = performance.now();
    const { checks } = await invoke("bootstrap_dependencies");
    times.diagnostics = Math.ceil(performance.now() - before);
    times.total = Math.ceil(performance.now() - start);
    for (const id of ["ffmpeg", "ffprobe", "pdfium", "libreoffice", "pandoc", "libvips"]) {
      if (!checks.some(tool => tool.id === id && tool.available && tool.path)) {
        throw Error("Unavailable engine " + id);
      }
    }
    samples.push(times);
  }
  return samples;
}
