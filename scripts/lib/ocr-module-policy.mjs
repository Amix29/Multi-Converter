// Pillow's ImageMath extension is not needed by the OCR worker.
// Refuse it in the actual package even when collecting transitive dependencies.
export function assertOcrModules(files) {
  if (!files.length) throw Error("Missing OCR file inventory");
  for (const file of files) {
    if (typeof file !== "string" || /(?:^|[\\/.])(?:_imagingmath|ImageMath)(?:[.\\/]|$)/i.test(file)) {
      throw Error("Unexpected OCR module: " + file);
    }
  }
}

export function excludedImageMath(dependency, advisory) {
  const ids = new Set([advisory.id, ...(advisory.aliases ?? [])]);
  return dependency.name === "pillow" && dependency.version === "13.0.0" &&
    ids.has("CVE-2026-137940") && ids.has("GHSA-rr9w-vmjp-9cg9") &&
    advisory.fix_versions?.length === 0;
}
