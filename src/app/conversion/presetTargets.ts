import type { TargetFormat } from "../../lib/api";
import type { FileItem } from "../types";

export function eligibleSourceTarget(
  file: Pick<FileItem, "sourceFormat" | "exportSettings">,
  targets: TargetFormat[],
): TargetFormat | undefined {
  if (targets.some((target) => target.format === file.sourceFormat)) return;
  if (file.sourceFormat === "pdf" && file.exportSettings?.kind === "pdf") {
    const pdfium = targets.find((target) => target.engine === "pdfium");
    if (pdfium) return { ...pdfium, format: "pdf", label: "PDF", extension: "pdf", extensions: ["pdf"],
      categoryId: "documents", category: "Documents" };
  }
  if (file.sourceFormat === "wav" && file.exportSettings?.kind === "audio") {
    const audio = targets.find((target) => target.engine === "ffmpeg" && target.categoryId === "audio");
    if (audio) return { ...audio, format: "wav", label: "WAV", extension: "wav", extensions: ["wav"] };
  }
}
