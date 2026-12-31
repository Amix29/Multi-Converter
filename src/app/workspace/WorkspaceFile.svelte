<script lang="ts">
  import { tick } from "svelte";
  import X from "@lucide/svelte/icons/x";
  import File from "@lucide/svelte/icons/file";
  import Image from "@lucide/svelte/icons/image";
  import Film from "@lucide/svelte/icons/film";
  import Music from "@lucide/svelte/icons/music";
  import FileText from "@lucide/svelte/icons/file-text";
  import SlidersHorizontal from "@lucide/svelte/icons/sliders-horizontal";
  import { codecLabels, videoCodecs } from "./videoSettings";
  import { exportSummary, presetTargets } from "./exportPresets";
  import type { ExportSettings } from "../../lib/api/exportSettings";
  import type { FileItem } from "../types";
  import type { QualityProfile, MediaMode } from "../../lib/api";
  import { t, type LanguageCode } from "../../i18n";
  import { formatBytes } from "../conversion/model";
  import { canSetVideoSizeLimit, currentVideoSizeLimit, minimumVideoMB } from "../conversion/videoSizeLimit";
  import { objectiveTargets, type Objective } from "./objectives";
  import FormatOptions from "../screens/FormatOptions.svelte";
  import FormatSelect from "../components/FormatSelect.svelte";
  import ImagePreview from "./ImagePreview.svelte";
  import SizeComparison from "./SizeComparison.svelte";
  import IconOptions from "./IconOptions.svelte";
  import VideoSizeLimit from "./VideoSizeLimit.svelte";
  let {
    file,
    language,
    goal,
    quality,
    onFormat,
    onQuality,
    onMediaMode,
    onRemove,
    onVideo,
    onIcon,
    onSizeLimit,
    invalidSizeLimit,
    onInvalidSizeLimit,
    onExport,
    sizeForm,
    direct = false,
  }: {
    file: FileItem;
    language: LanguageCode;
    goal: Objective;
    quality: QualityProfile;
    direct?: boolean;
    onFormat(id: string, format: string): void;
    onQuality(id: string, quality: QualityProfile): void;
    onMediaMode(id: string, mode: MediaMode): void;
    onRemove(id: string): void;
    onVideo?(id: string): void;
    onIcon?(id: string, settings: import("../../lib/api/contracts").IcoSettings): void;
    onSizeLimit?(id: string, size: number | null): void;
    invalidSizeLimit?: string;
    onInvalidSizeLimit?(file: FileItem, value: string | undefined): void;
    onExport?(kind: ExportSettings["kind"], ids: string[]): void;
    sizeForm?: string;
  } = $props();
  async function remove(button: HTMLButtonElement) {
    const row = button.closest(".workspace-file");
    const rows = Array.from(document.querySelectorAll(".workspace-file"));
    const index = row ? rows.indexOf(row) : -1;
    const adjacent = rows[index + 1] ?? rows[index - 1];
    onRemove(file.id);
    await tick();
    const next = adjacent?.isConnected ? adjacent : document.querySelector(".workspace-file");
    const target = next?.querySelector<HTMLButtonElement>(".workspace-remove button:last-child")
      ?? document.querySelector<HTMLButtonElement>(".drop-zone .primary-button");
    target?.focus();
  }
  let targets = $derived(objectiveTargets(file, goal));
  const showSizeLimit = $derived(goal !== "ocr" && canSetVideoSizeLimit(file, file.qualityProfile ?? quality));
  const sizeLimit = $derived(currentVideoSizeLimit(file));
  const minimum = $derived(showSizeLimit ? minimumVideoMB(file) : 1);
  const belowMinimum = $derived(showSizeLimit && (invalidSizeLimit !== undefined
    ? invalidSizeLimit !== "" && Number(invalidSizeLimit) < minimum
    : sizeLimit !== null && sizeLimit < minimum));
  const exportKind = $derived(file.categoryId === "images" ? "image" : file.sourceFormat === "pdf" ? "pdf" : "audio");
  const showExport = $derived(presetTargets(file, goal, exportKind).length > 0
    && (file.categoryId !== "video" || ["wav", "flac", "m4a", "mp3"].includes(file.selectedFormat ?? "")));
  const exportLabel = $derived(t(language, exportKind === "image" ? "preset.image" : exportKind === "pdf" ? "preset.pdf" : "preset.audio"));
  let Icon = $derived(
    file.categoryId === "images"
      ? Image
      : file.categoryId === "video"
        ? Film
        : file.categoryId === "audio"
          ? Music
          : file.categoryId === "documents"
            ? FileText
            : File,
  );
</script>

{#snippet profileOptions()}
  {#if file.selectedFormat}
    {#if file.selectedFormat === "ico"}
      <IconOptions {language} value={file.icoSettings} onChange={(value) => onIcon?.(file.id, value)} />
    {:else if file.exportSettings}
      <strong class="video-summary">{exportSummary(file.exportSettings, file.selectedFormat, language)}</strong>
    {:else if file.videoSettings}
      <strong class="video-summary">{codecLabels[file.videoSettings.codec]} · {file.videoSettings.profile}</strong>
    {:else}
      <FormatOptions
        allowCopy={goal !== "compress"}
        {file}
        {language}
        qualityProfile={file.qualityProfile ?? quality}
        onQualityProfile={(value) => onQuality(file.id, value)}
        {onMediaMode}
      />
    {/if}
  {/if}
{/snippet}

<article
  class:direct
  class:compression={goal === "compress"}
  class:ocr-single={goal === "ocr"}
  class="workspace-file"
  data-testid="workspace-file"
>
  <div
    class="workspace-source"
    class:has-preview={direct && file.categoryId === "images"}
  >
    {#if direct && file.categoryId === "images"}<ImagePreview
        {file}
        {language}
      />{/if}
    <div class="workspace-identity">
      {#if !direct || file.categoryId !== "images"}<span class="workspace-glyph"
          ><Icon size={direct ? 38 : 24} strokeWidth={1.5} /></span
        >{/if}
      <div>
        <strong dir="auto" title={file.name}>{file.name}</strong><small
          ><b>{file.extension.replace(/^\./, "").toUpperCase()}</b> · {formatBytes(
            file.size,
            language,
          )}</small
        >
      </div>
    </div>
  </div>
  {#if goal !== "ocr"}
    <div class="workspace-file-settings" class:icon-layout={file.selectedFormat === "ico"}>
      {#if goal !== "compress"}<FormatSelect
          {language}
          value={file.selectedFormat ?? ""}
          options={[
            ...targets.map((target) => ({
              value: target.format,
              label: target.label,
              keywords: target.extensions.join(" "),
            })),
          ]}
          onChange={(value) => onFormat(file.id, value)}
        />{/if}
      {#if !targets.length}<p role="status">
          {t(language, "workspace.unavailable")}
        </p>{/if}
      {#if showSizeLimit && sizeForm && onSizeLimit}
        {#key file.selectedFormat}
          <VideoSizeLimit {language} min={minimum} value={sizeLimit} invalidValue={invalidSizeLimit} form={sizeForm}
            onInvalid={(value) => onInvalidSizeLimit?.(file, value)} onChange={(size) => {
              if (size !== sizeLimit) onSizeLimit?.(file.id, size);
            }} />
        {/key}
      {/if}
      {#if belowMinimum && onSizeLimit}
        <div class="size-comparison" data-testid="size-comparison" role="status">
          <strong>{t(language, "video.minimum", { min: minimum })}</strong>
          {#if minimum <= 100000}
            <button type="button" class="use-minimum" onclick={() => {
              onInvalidSizeLimit?.(file, undefined);
              onSizeLimit?.(file.id, minimum);
            }}>{t(language, "video.useMinimum")}</button>
          {/if}
        </div>
      {/if}
      {@render profileOptions()}
      {#if !belowMinimum && invalidSizeLimit === undefined}
        <SizeComparison {file} {language} {quality} />
      {/if}
    </div>
  {/if}
  <div class="workspace-remove workspace-file-actions">
    {#if showExport && onExport && file.selectedFormat !== "ico"}
      <button type="button" class="icon-button video-settings-button" class:custom={!!file.exportSettings}
        title={exportLabel} aria-label={exportLabel} onclick={() => onExport?.(exportKind, [file.id])}>
        <SlidersHorizontal size={18} />
      </button>
    {:else if goal !== "ocr" && onVideo && file.videoInfo && targets.some((option) => videoCodecs(option.format).length)}
      <button type="button" class="icon-button video-settings-button" class:custom={!!file.videoSettings}
        title={t(language, "video.title")} aria-label={t(language, "video.title")}
        onclick={() => onVideo?.(file.id)}>
        <SlidersHorizontal size={18} />
      </button>
    {/if}
    <button
      type="button"
      class="icon-button"
      onclick={(event) => void remove(event.currentTarget)}
      aria-label={`${t(language, "upload.removeFile")} ${file.name}`}
      title={t(language, "upload.removeFile")}><X size={18} /></button
    >
  </div>
</article>

<style>
  .workspace-file .workspace-file-settings.icon-layout { grid-template-columns: minmax(0, 1fr); }
  .workspace-file-actions { display: flex; flex-direction: column-reverse; gap: 8px; }
  .video-settings-button.custom { background: var(--accent-soft); color: var(--accent-strong); }
  .video-summary { font-size: .85rem; overflow-wrap: anywhere; }
  .direct .workspace-file-actions { flex-direction: row; }
  @media (max-width: 767px) {
    .workspace-file-actions { flex-direction: row; justify-self: end; }
    .workspace-file:not(.direct) .workspace-source:has(+ .workspace-file-settings) { padding-inline-end: 48px; }
  }
</style>
