<script lang="ts">
  import { MediaQuery } from "svelte/reactivity";
  import Plus from "@lucide/svelte/icons/plus";
  import ArrowRight from "@lucide/svelte/icons/arrow-right";
  import SlidersHorizontal from "@lucide/svelte/icons/sliders-horizontal";
  import { t, type LanguageCode } from "../../i18n";
  import type { FileItem } from "../types";
  import type { QualityProfile, MediaMode } from "../../lib/api";
  import { objectiveTargets, type Objective } from "./objectives";
  import { createVirtualWindow } from "../conversion/virtualWindow.svelte";
  import { canSetVideoSizeLimit, currentVideoSizeLimit, minimumVideoMB } from "../conversion/videoSizeLimit";
  import WorkspaceFile from "./WorkspaceFile.svelte";
  import VideoSettingsDialog from "./VideoSettingsDialog.svelte";
  import ExportPresetDialog from "./ExportPresetDialog.svelte";
  import { presetTargets } from "./exportPresets";
  import type { ExportSettings } from "../../lib/api/exportSettings";
  import { supportsVideoSize, videoCodecs } from "./videoSettings";
  import type { VideoSettings } from "../../lib/api/video";
  import FormatSelect from "../components/FormatSelect.svelte";
  import QualityProfileSelector from "../screens/QualityProfileSelector.svelte";
  import {
    commonQualityProfiles,
    isLosslessAudio,
  } from "../screens/qualitySupport";
  import ModalSurface from "../../components/ModalSurface.svelte";
  let props: {
    files: FileItem[];
    language: LanguageCode;
    goal: Objective;
    quality: QualityProfile;
    onAdd(): void;
    onStart(): void;
    onRemove(id: string): void;
    onFormat(id: string, format: string): void;
    onBatch(format: string, quality: QualityProfile): void;
    onQuality(id: string, quality: QualityProfile): void;
    onMediaMode(id: string, mode: MediaMode): void;
    onIcon(id: string, settings: import("../../lib/api/contracts").IcoSettings): void;
    onSizeLimit(id: string, size: number | null): void;
    onVideoSettings(ids: string[], target: string, settings?: VideoSettings): void;
    onExportSettings(ids: string[], target: string, settings?: ExportSettings): void;
  } = $props();
  const sizeForm = $props.id();
  let invalidSizeLimits = $state.raw(new Map<string, { target: string | null; limit: number | null; value: string }>());
  function invalidSizeLimit(file: FileItem) {
    const invalid = invalidSizeLimits.get(file.id);
    if (invalid && invalid.target === file.selectedFormat && invalid.limit === currentVideoSizeLimit(file)
      && canSetVideoSizeLimit(file, file.qualityProfile ?? props.quality)) return invalid.value;
  }
  function setInvalidSizeLimit(file: FileItem, value: string | undefined) {
    if (value === undefined && !invalidSizeLimits.has(file.id)) return;
    const next = new Map(invalidSizeLimits);
    if (value === undefined) next.delete(file.id);
    else next.set(file.id, { target: file.selectedFormat, limit: currentVideoSizeLimit(file), value });
    invalidSizeLimits = next;
  }
  const invalidFile = $derived(props.files.find((file) => {
    if (invalidSizeLimit(file) !== undefined) return true;
    const value = currentVideoSizeLimit(file);
    return value !== null && value < minimumVideoMB(file);
  }));
  function applyVideoSettings(ids: string[], target: string, settings?: VideoSettings) {
    if (ids.some((id) => invalidSizeLimits.has(id))) {
      const next = new Map(invalidSizeLimits);
      for (const id of ids) next.delete(id);
      invalidSizeLimits = next;
    }
    props.onVideoSettings(ids, target, settings);
  }
  $effect(() => {
    if (!invalidSizeLimits.size) return;
    const validEntries = props.files.filter((file) => invalidSizeLimit(file) !== undefined);
    if (validEntries.length !== invalidSizeLimits.size) {
      invalidSizeLimits = new Map(validEntries.map((file) => [file.id, invalidSizeLimits.get(file.id)!]));
    }
  });
  const hasSizeLimits = $derived(props.goal !== "ocr" && props.files.some((file) => file.categoryId === "video"
    && supportsVideoSize(file.selectedFormat)));
  let editingVideo = $state<string[]>([]);
  let editFiles = $derived(props.files.filter((file) => editingVideo.includes(file.id)));
  let videoFiles = $derived(props.files.filter((file) => file.videoInfo &&
    objectiveTargets(file, props.goal).some((item) => videoCodecs(item.format).length)));
  let batchVideo = $derived(props.goal !== "ocr" && videoFiles.length > 1 &&
    objectiveTargets(videoFiles[0], props.goal).some((target) => videoCodecs(target.format).length &&
      videoFiles.every((file) => objectiveTargets(file, props.goal).some((item) => item.format === target.format))));
  const openVideo = (id: string) => (editingVideo = [id]);
  const exportKinds = ["audio", "image", "pdf"] as const;
  let editingExport = $state<{ kind: ExportSettings["kind"]; ids: string[] }>();
  const exportFiles = $derived(props.files.filter((file) => editingExport?.ids.includes(file.id)));
  const exportGroups = $derived(exportKinds.map((kind) => ({
    kind, files: props.files.filter((file) => presetTargets(file, props.goal, kind).length),
  })).filter((group) => group.files.length > 1));
  function openExport(kind: ExportSettings["kind"], ids: string[]) {
    bulk = false;
    editingExport = { kind, ids };
  }
  const narrow = new MediaQuery("(max-width: 767px)");
  const stacked = new MediaQuery("(max-width: 480px)");
  let bulk = $state(false),
    bulkFormat = $state("");
  let bulkQuality = $state<QualityProfile>("balanced");
  let bulkFiles = $derived(
    props.files.filter(
      (file) =>
        !bulkFormat ||
        objectiveTargets(file, props.goal).some(
          (target) => target.format === bulkFormat,
        ),
    ),
  );
  let bulkProfiles = $derived(
    commonQualityProfiles(
      bulkFiles.map((file) => ({
        ...file,
        selectedFormat: bulkFormat || file.selectedFormat,
      })),
    ),
  );
  $effect(() => {
    if (bulkQuality === "lossless" && !bulkProfiles.includes("lossless"))
      bulkQuality = "high";
  });
  let targets = $derived([
    ...new Map(
      props.files
        .flatMap((f) => objectiveTargets(f, props.goal))
        .map((t) => [t.format, t]),
    ).values(),
  ]);
  let ready = $derived(
    props.files.length > 0 &&
      !invalidFile && props.files.every((f) =>
        objectiveTargets(f, props.goal).some(
          (t) => t.format === f.selectedFormat,
        ),
      ),
  );
  const detailed = $derived(hasSizeLimits || props.files.some((file) =>
    file.qualityProfile === "lossless" || (props.goal === "compress" && isLosslessAudio(file.selectedFormat))));
  const hasIcons = $derived(props.files.some((file) => file.selectedFormat === "ico"));
  // Reserve the extra line for the full-width size control in the virtual list.
  const rowHeight = $derived.by(() => {
    if (hasIcons) return narrow.current ? 440 : 356;
    // A translated minimum and its action can wrap to two lines.
    if (stacked.current && hasSizeLimits && props.goal === "convert") return 424;
    if (detailed) return narrow.current ? 352 : 264;
    return narrow.current ? 288 : 160;
  });
  const virtual = createVirtualWindow({
    get itemCount() {
      return props.files.length;
    },
    get rowHeight() {
      return rowHeight;
    },
    isActive: true,
    get resetKey() {
      return props.files[0]?.id ?? "";
    },
  });
  let windowState = $derived(virtual.windowState);
  let visibleFiles = $derived(
    props.files.slice(windowState.startIndex, windowState.endIndex),
  );
  function openBulk() {
    bulkFormat = "";
    bulkQuality = props.goal === "compress" ? "compact" : "balanced";
    bulk = true;
  }
  function applyBulk() {
    props.onBatch(bulkFormat, bulkQuality);
    bulk = false;
  }
</script>

<section class="goal-workspace" class:stacked-video={stacked.current} aria-labelledby="workspace-title">
  <header class="workspace-heading">
    <h2 id="workspace-title">{t(props.language, `goal.${props.goal}`)}</h2>
    <button class="ghost-button" onclick={props.onAdd}
      ><Plus size={18} />{t(props.language, "workspace.add")}</button
    >
  </header>
  {#if props.goal === "compress"}<p class="compression-detail">
      {t(props.language, "compression.detail")}
    </p>{/if}
  {#if props.files.length === 1}
    <WorkspaceFile file={props.files[0]} {...props} {sizeForm} invalidSizeLimit={invalidSizeLimit(props.files[0])}
      onInvalidSizeLimit={setInvalidSizeLimit} onVideo={openVideo} onExport={openExport} direct />
  {:else}
    <div class="workspace-batch-heading">
      <span
        >{t(props.language, "workspace.count", {
          count: props.files.length,
        })}</span
      >
      {#if batchVideo}
        <button class="ghost-button" onclick={() => (editingVideo = videoFiles.map((file) => file.id))}>
          {t(props.language, "video.batch")}
        </button>
      {/if}
      <button class="ghost-button" onclick={openBulk}
        ><SlidersHorizontal size={18} />{t(
          props.language,
          "workspace.batch",
        )}</button
      >
    </div>
    <div
      class="workspace-table"
      style:--workspace-row-height={rowHeight + "px"}
      bind:this={virtual.viewportRef.current}
      onscroll={virtual.onScroll}
      data-testid="workspace-table"
      data-total-count={props.files.length}
    >
      <div
        style:height={`${windowState.totalHeight}px`}
        style:position="relative"
      >
        <div
          style:position="absolute"
          style:inset="0 0 auto"
          style:transform={`translateY(${windowState.offsetTop}px)`}
        >
          {#each visibleFiles as file (file.id)}<WorkspaceFile
              {file}
              {...props}
              {sizeForm}
              invalidSizeLimit={invalidSizeLimit(file)}
              onInvalidSizeLimit={setInvalidSizeLimit}
              onVideo={openVideo}
              onExport={openExport}
            />{/each}
        </div>
      </div>
    </div>
  {/if}
  <form id={sizeForm} onsubmit={(event) => { event.preventDefault(); if (ready) props.onStart(); }}></form>
  <footer class="workspace-actions">
    {#if invalidFile}
      <p class="workspace-size-error" role="status">{#if Number(invalidSizeLimit(invalidFile) ?? currentVideoSizeLimit(invalidFile)) < minimumVideoMB(invalidFile)}
        {invalidFile.name} · {t(props.language, "video.minimum", { min: minimumVideoMB(invalidFile) })}
      {:else}{t(props.language, "video.invalidSizeLimit", { name: invalidFile.name })}{/if}</p>
    {/if}
    <button type="submit" form={sizeForm} class="primary-button" disabled={!ready}
      >{t(props.language, `goal.${props.goal}`)}<ArrowRight size={18} /></button
    >
  </footer>
</section>
<style>
  .workspace-batch-heading { flex-wrap: wrap; }
  .workspace-export-groups { display: flex; flex-wrap: wrap; gap: 8px; margin-block-end: 8px; }
  .workspace-size-error { margin: 0; min-width: 0; overflow-wrap: anywhere; color: var(--vlm-danger-text); font-size: .85rem; }
  form:empty { display: none; }
</style>
{#if editFiles.length}
  <VideoSettingsDialog files={editFiles} language={props.language} goal={props.goal}
    onClose={() => (editingVideo = [])} onApply={applyVideoSettings} />
{/if}
{#if editingExport && exportFiles.length}
  <ExportPresetDialog files={exportFiles} kind={editingExport.kind} language={props.language} goal={props.goal}
    onClose={() => (editingExport = undefined)} onApply={props.onExportSettings} />
{/if}
{#if bulk}
  <ModalSurface
    open
    class="workspace-bulk"
    overlayClass="ocr-backdrop"
    aria-labelledby="bulk-title"
    onEscape={() => (bulk = false)}
  >
    <h2 id="bulk-title">{t(props.language, "workspace.batch")}</h2>
    {#if exportGroups.length}
      <div class="workspace-export-groups">
        {#each exportGroups as group (group.kind)}
          <button type="button" class="ghost-button" onclick={() => openExport(group.kind, group.files.map((file) => file.id))}>
            {t(props.language, group.kind === "audio" ? "preset.audio" : group.kind === "image" ? "preset.image" : "preset.pdf")}
          </button>
        {/each}
      </div>
    {/if}
    {#if props.goal !== "compress"}<FormatSelect
        language={props.language}
        value={bulkFormat}
        options={[
          { value: "", label: t(props.language, "workspace.keepFormats") },
          ...targets.map((t) => ({ value: t.format, label: t.label, keywords: t.extensions.join(" ") })),
        ]}
        onChange={(v) => (bulkFormat = v)}
      />{/if}
    {#if bulkProfiles.length > 1}<QualityProfileSelector
        language={props.language}
        value={bulkQuality}
        compression={props.goal === "compress"}
        effortOnly={props.goal === "compress" &&
          bulkFiles.length > 0 &&
          bulkFiles.every((file) => isLosslessAudio(file.selectedFormat))}
        profiles={bulkProfiles}
        onChange={(v) => (bulkQuality = v)}
      />{/if}
    <div class="workspace-actions">
      <button class="ghost-button" onclick={() => (bulk = false)}
        >{t(props.language, "common.cancel")}</button
      ><button class="primary-button" onclick={applyBulk}
        >{t(props.language, "workspace.apply")}</button
      >
    </div>
  </ModalSurface>
{/if}
