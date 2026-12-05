<script lang="ts">
  import X from "@lucide/svelte/icons/x";
  import File from "@lucide/svelte/icons/file";
  import Image from "@lucide/svelte/icons/image";
  import Film from "@lucide/svelte/icons/film";
  import Music from "@lucide/svelte/icons/music";
  import FileText from "@lucide/svelte/icons/file-text";
  import type { FileItem } from "../types";
  import type { QualityProfile, MediaMode } from "../../lib/api";
  import { t, type LanguageCode } from "../../i18n";
  import { formatBytes } from "../conversion/model";
  import { objectiveTargets, type Objective } from "./objectives";
  import FormatOptions from "../screens/FormatOptions.svelte";
  import FormatSelect from "../components/FormatSelect.svelte";
  import ImagePreview from "./ImagePreview.svelte";
  import SizeComparison from "./SizeComparison.svelte";
  let {
    file,
    language,
    goal,
    quality,
    onFormat,
    onQuality,
    onMediaMode,
    onRemove,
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
  } = $props();
  let targets = $derived(objectiveTargets(file, goal));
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
        <strong title={file.name}>{file.name}</strong><small
          ><b>{file.extension.replace(/^\./, "").toUpperCase()}</b> · {formatBytes(
            file.size,
            language,
          )}</small
        >
      </div>
    </div>
  </div>
  {#if goal !== "ocr"}
    <div class="workspace-file-settings">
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
      {#if file.selectedFormat}
        <FormatOptions
          allowCopy={goal !== "compress"}
          {file}
          {language}
          qualityProfile={file.qualityProfile ?? quality}
          onQualityProfile={(value) => onQuality(file.id, value)}
          {onMediaMode}
        />
      {/if}
      <SizeComparison {file} {language} {quality} />
    </div>
  {/if}
  <button
    class="icon-button workspace-remove"
    onclick={() => onRemove(file.id)}
    aria-label={`${t(language, "upload.removeFile")} ${file.name}`}
    title={t(language, "upload.removeFile")}><X size={18} /></button
  >
</article>
