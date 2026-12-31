<script lang="ts">
  import { onMount, untrack, tick } from "svelte";
  import { writeText } from "@tauri-apps/plugin-clipboard-manager";
  import { api } from "../lib/api";
  import Download from "@lucide/svelte/icons/download";
  import X from "@lucide/svelte/icons/x";
  import Copy from "@lucide/svelte/icons/copy";
  import Image from "@lucide/svelte/icons/image";
  import TextAlignStart from "@lucide/svelte/icons/text-align-start";
  import ChevronLeft from "@lucide/svelte/icons/chevron-left";
  import ChevronRight from "@lucide/svelte/icons/chevron-right";
  import ScanText from "@lucide/svelte/icons/scan-text";
  import ModalSurface from "../components/ModalSurface.svelte";
  import { t, type LanguageCode } from "../i18n";
  import type { FileItem } from "../app/types";
  import { createOcrBatch } from "./batch.svelte";
  import ReaderCanvas from "./ReaderCanvas.svelte";
  import PdfReader from "./PdfReader.svelte";
  import OcrProcessing from "./OcrProcessing.svelte";
  let props: {
    isOpen: boolean;
    language: LanguageCode;
    files: FileItem[];
    fileName: string;
    path: string;
    initialResults?: Record<string, import("../lib/api").OcrDocumentResultV1>;
    onResult?(
      path: string,
      result: import("../lib/api").OcrDocumentResultV1,
    ): void;
    onClose(): void;
    onNotice(tone: "info" | "success" | "error", message: string): void;
    onTask?(task: {
      jobId: string;
      completion: Promise<void>;
      cancel?: () => Promise<void>;
    }): void;
  } = $props();
  let index = $state(untrack(() => Math.max(0, props.files.findIndex(file => file.path === props.path))));
  let mode = $state<"original" | "text">("original");
  let exporting = $state(false);
  let notice = $state<{ tone: "success" | "error"; text: string } | null>(null);
  function notify(tone: "success" | "error", text: string) {
    notice = { tone, text };
  }
  async function exportText() {
    if (!result?.text || exporting) return;
    const text = result.text;
    exporting = true;
    try {
      const folder = await api.pickOutputFolder();
      if (folder) {
        await api.exportOcrText(text, folder);
        notify("success", t(props.language, "reader.exported"));
      }
    } catch (e) {
      notify("error", String(e));
    } finally {
      exporting = false;
    }
  }
  let copied = $state(false),
    copyTimer: ReturnType<typeof setTimeout>;
  const batch = createOcrBatch({
    initialResults: untrack(() => props.initialResults),
    onResult: (path, result) => props.onResult?.(path, result),
    onTask: (task) => props.onTask?.(task),
  });
  let file = $derived(props.files[index]);
  let result = $derived(file ? batch.results[file.path] : undefined);
  let showProcessing = $state(untrack(() => !props.files.every(file => props.initialResults?.[file.path])));
  let waiting = $derived(showProcessing || !result);
  let processingFile = $derived(
    showProcessing
      ? props.files.find(item => item.path === batch.activePath && !batch.results[item.path])
        ?? props.files.find(item => !batch.results[item.path]) ?? file
      : file,
  );
  let closeButton = $state<HTMLButtonElement>();
  async function showResults() {
    const newIndex = props.files.findIndex(item => item.path === batch.firstNewResultPath);
    const readyIndex = props.files.findIndex(item => batch.results[item.path]);
    index = Math.max(0, newIndex === -1 ? readyIndex : newIndex);
    showProcessing = false;
    mode = "original";
    await tick();
    closeButton?.focus();
  }
  async function runBatch() {
    showProcessing = true;
    await batch.run(props.files);
    if (props.files.every(item => batch.results[item.path])) await showResults();
  }
  onMount(() => {
    if (showProcessing) void runBatch();
    return () => {
      clearTimeout(copyTimer);
      void batch.cancel().catch(() => {});
    };
  });
  async function cancel() {
    try {
      await batch.cancel();
    } catch (error) {
      notify("error", String(error));
    }
  }
  async function close() {
    try {
      await batch.cancel();
      props.onClose();
    } catch (error) {
      notify("error", String(error));
    }
  }
  async function copy() {
    if (!result?.text) return;
    try {
      if ("__TAURI_INTERNALS__" in window) await writeText(result.text);
      else await navigator.clipboard.writeText(result.text);
      copied = true;
      clearTimeout(copyTimer);
      copyTimer = setTimeout(() => (copied = false), 1500);
    } catch (e) {
      notify("error", String(e));
    }
  }
</script>

{#if props.isOpen}
  <ModalSurface
    open
    class="ocr-reader"
    overlayClass="reader-backdrop"
    aria-labelledby="ocr-title"
    onEscape={() => void close()}
  >
    <header class="reader-header" class:processing-header={waiting}>
      <div class="reader-file-heading">
        {#if !waiting && props.files.length > 1}
          <div
            class="reader-file-switcher"
            role="group"
            aria-label={t(props.language, "ocr.wait.file", { current: index + 1, total: props.files.length })}
          >
            <button
              class="reader-file-nav reader-prev"
              type="button"
              aria-label={t(props.language, "reader.previous")}
              title={t(props.language, "reader.previous")}
              disabled={index === 0}
              onclick={() => index--}
            ><ChevronLeft size={18} aria-hidden="true" /></button>
            <span class="reader-file-position" aria-hidden="true">{index + 1}/{props.files.length}</span>
            <button
              class="reader-file-nav reader-next"
              type="button"
              aria-label={t(props.language, "reader.next")}
              title={t(props.language, "reader.next")}
              disabled={index === props.files.length - 1}
              onclick={() => index++}
            ><ChevronRight size={18} aria-hidden="true" /></button>
          </div>
        {/if}
        <h2 id="ocr-title" dir="auto" title={file?.name ?? props.fileName}>
          {#if waiting}<ScanText size={21} aria-hidden="true" />{t(props.language, "goal.ocr")}{:else}{file?.name ?? props.fileName}{/if}
        </h2>
      </div>
      {#if !waiting}
      <div
        class="reader-modes"
        role="group"
        aria-label={t(props.language, "ocr.result")}
      >
        <button
          aria-pressed={mode === "original"}
          onclick={() => (mode = "original")}
          ><Image size={18} />{t(props.language, "reader.original")}</button
        >
        <button aria-pressed={mode === "text"} onclick={() => (mode = "text")}
          ><TextAlignStart size={18} />{t(
            props.language,
            "reader.text",
          )}</button
        >
      </div>
      <div class="reader-copy-actions">
        <button
          class="icon-button"
          disabled={!result?.text || exporting}
          aria-label={t(props.language, "reader.export")}
          title={t(props.language, "reader.export")}
          onclick={() => void exportText()}><Download size={18} /></button
        >
        <button
          class="primary-button reader-copy"
          disabled={!result?.text}
          onclick={() => void copy()}
          ><Copy size={18} />{t(
            props.language,
            copied ? "reader.copied" : "ocr.copy",
          )}</button
        >
      </div>
      {/if}
      <button
        bind:this={closeButton}
        class="icon-button"
        disabled={batch.cancelling}
        onclick={() => void close()}
        aria-label={t(props.language, "common.close")}><X size={20} /></button
      >
    </header>
    {#if notice}
      <div
        class="reader-notice"
        class:error={notice.tone === "error"}
        role={notice.tone === "error" ? "alert" : "status"}
      >
        <span>{notice.text}</span>
        <button
          aria-label={t(props.language, "common.close")}
          onclick={() => (notice = null)}><X size={16} /></button
        >
      </div>
    {/if}
    {#if waiting && processingFile}
      <OcrProcessing
        file={processingFile}
        files={props.files}
        language={props.language}
        results={batch.results}
        errors={batch.errors}
        progress={batch.progress}
        running={batch.running}
        cancelling={batch.cancelling}
        onCancel={() => void cancel()}
        onRetry={() => void runBatch()}
        onResults={() => void showResults()}
      />
    {:else if result && file}
      {#key file.path}{#if /\.pdf$/i.test(file.path)}<PdfReader
            {result}
            path={file.path}
            {mode}
            language={props.language}
          />{:else}<ReaderCanvas
            {result}
            path={file.path}
            {mode}
            language={props.language}
          />{/if}{/key}
    {/if}
  </ModalSurface>
{/if}
