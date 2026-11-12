<script lang="ts">
  import { onMount } from "svelte";
  import Plus from "@lucide/svelte/icons/plus";
  import ArrowRight from "@lucide/svelte/icons/arrow-right";
  import SlidersHorizontal from "@lucide/svelte/icons/sliders-horizontal";
  import { t, type LanguageCode } from "../../i18n";
  import type { FileItem } from "../types";
  import type { QualityProfile, MediaMode } from "../../lib/api";
  import { objectiveTargets, type Objective } from "./objectives";
  import { createVirtualWindow } from "../conversion/virtualWindow.svelte";
  import WorkspaceFile from "./WorkspaceFile.svelte";
  import FormatSelect from "../components/FormatSelect.svelte";
  import QualityProfileSelector from "../screens/QualityProfileSelector.svelte";
  import {
    commonQualityProfiles,
    compatibleQuality,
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
    onQuality(id: string, quality: QualityProfile): void;
    onMediaMode(id: string, mode: MediaMode): void;
  } = $props();
  let narrow = $state(false);
  onMount(() => {
    const media = matchMedia("(max-width:767px)");
    const update = () => (narrow = media.matches);
    update();
    media.addEventListener("change", update);
    return () => media.removeEventListener("change", update);
  });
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
      props.files.every((f) =>
        objectiveTargets(f, props.goal).some(
          (t) => t.format === f.selectedFormat,
        ),
      ),
  );
  const virtual = createVirtualWindow({
    get itemCount() {
      return props.files.length;
    },
    get rowHeight() {
      return narrow ? 320 : 160;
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
  function applyBulk() {
    for (const file of props.files) {
      if (
        bulkFormat &&
        !objectiveTargets(file, props.goal).some((t) => t.format === bulkFormat)
      )
        continue;
      if (bulkFormat) props.onFormat(file.id, bulkFormat);
      props.onQuality(
        file.id,
        compatibleQuality(
          bulkQuality,
          bulkFormat || file.selectedFormat,
          file.sourceFormat,
          file.operation,
        ),
      );
    }
    bulk = false;
  }
</script>

<section class="goal-workspace" aria-labelledby="workspace-title">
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
    <WorkspaceFile file={props.files[0]} {...props} direct />
  {:else}
    <div class="workspace-batch-heading">
      <span
        >{t(props.language, "workspace.count", {
          count: props.files.length,
        })}</span
      ><button class="ghost-button" onclick={() => (bulk = true)}
        ><SlidersHorizontal size={18} />{t(
          props.language,
          "workspace.batch",
        )}</button
      >
    </div>
    <div
      class="workspace-table"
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
            />{/each}
        </div>
      </div>
    </div>
  {/if}
  <footer class="workspace-actions">
    <button class="primary-button" disabled={!ready} onclick={props.onStart}
      >{t(props.language, `goal.${props.goal}`)}<ArrowRight size={18} /></button
    >
  </footer>
</section>
{#if bulk}
  <ModalSurface
    open
    class="workspace-bulk"
    overlayClass="ocr-backdrop"
    aria-labelledby="bulk-title"
    onEscape={() => (bulk = false)}
  >
    <h2 id="bulk-title">{t(props.language, "workspace.batch")}</h2>
    {#if props.goal !== "compress"}<FormatSelect
        language={props.language}
        value={bulkFormat}
        options={[
          { value: "", label: t(props.language, "workspace.keepFormats") },
          ...targets.map((t) => ({ value: t.format, label: t.label })),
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
