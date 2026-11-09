<script lang="ts">
  import File from "@lucide/svelte/icons/file";
  import FileImage from "@lucide/svelte/icons/file-image";
  import FileMusic from "@lucide/svelte/icons/file-music";
  import FileText from "@lucide/svelte/icons/file-text";
  import FileVideoCamera from "@lucide/svelte/icons/file-video-camera";
  import ScanText from "@lucide/svelte/icons/scan-text";
  import X from "@lucide/svelte/icons/x";
  import { t, type LanguageCode } from "../../i18n";
  import { displayFileName, fileGroupId, fileWarningText, formatBytes, hasAvailableTargets } from "../conversion/model";
  import type { FileItem } from "../types";

  const icons = { documents: FileText, images: FileImage, audio: FileMusic, video: FileVideoCamera, other: File };
  const ocrExtensions = new Set(["png", "jpg", "jpeg", "webp", "tif", "tiff", "bmp"]);

  let props: {
    file: FileItem;
    language: LanguageCode;
    onExtractText(file: FileItem): void;
    onRemove(fileId: string): void;
  } = $props();
  let { file, language } = $derived(props);
  let group = $derived(fileGroupId(file));
  let Icon = $derived(icons[group]);
  let stem = $derived(displayFileName(file));
  let suffix = $derived(file.name.slice(stem.length));
  let formatLabel = $derived((file.extension || file.sourceFormat || "").replace(/^\./, "").toUpperCase());
  let canExtract = $derived(ocrExtensions.has(file.extension.toLowerCase().replace(/^\./, "")));
  let details = $derived([
    formatBytes(file.size, language),
    ...(file.warnings ?? []).map(warning => fileWarningText(warning.code, language)),
    ...(!hasAvailableTargets(file) ? [t(language, "upload.unsupported")] : []),
  ].join(" · "));
</script>

<article class="file-ticket" data-family={group}>
  <span class="file-glyph" aria-hidden="true"><Icon size={26} strokeWidth={1.6} /></span>
  <div class="file-ticket-body">
    <strong class="file-ticket-name" title={file.name}><span>{stem}</span>{suffix}</strong>
    <div class="file-ticket-details">
      {#if formatLabel}
        <span class="file-ticket-format">{formatLabel}</span>
      {/if}
      <span title={details}>{details}</span>
      {#if canExtract}
        <button class="file-ticket-ocr" type="button" onclick={() => props.onExtractText(file)}>
          <ScanText size={15} aria-hidden="true" />{t(language, "ocr.extract")}
        </button>
      {/if}
    </div>
  </div>
  <button
    class="remove-file-button"
    type="button"
    aria-label={`${t(language, "upload.removeFile")} ${file.name}`}
    title={t(language, "upload.removeFile")}
    onclick={() => props.onRemove(file.id)}
  ><X size={16} aria-hidden="true" /></button>
</article>
