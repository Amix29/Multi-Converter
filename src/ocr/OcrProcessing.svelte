<script lang="ts">
  import ScanText from "@lucide/svelte/icons/scan-text";
  import Check from "@lucide/svelte/icons/check";
  import Circle from "@lucide/svelte/icons/circle";
  import CircleAlert from "@lucide/svelte/icons/circle-alert";
  import Pause from "@lucide/svelte/icons/pause";
  import LoaderCircle from "@lucide/svelte/icons/loader-circle";
  import ArrowRight from "@lucide/svelte/icons/arrow-right";
  import RotateCcw from "@lucide/svelte/icons/rotate-ccw";
  import { t, pluralKey, type LanguageCode, type TranslationKey } from "../i18n";
  import type { FileItem } from "../app/types";
  import type { OcrDocumentResultV1, OcrProgressV1 } from "../lib/api";
  import ProcessingPreview from "./ProcessingPreview.svelte";
  import { batchPercentage, processingPhase, processingStage } from "./processing";
  let { file, files, language, results, errors, progress, running, cancelling, onCancel, onRetry, onResults }: {
    file: FileItem; files: FileItem[]; language: LanguageCode;
    results: Record<string, OcrDocumentResultV1>; errors: Record<string, string>;
    progress: OcrProgressV1 | null; running: boolean; cancelling: boolean;
    onCancel(): void; onRetry(): void; onResults(): void;
  } = $props();
  let index = $derived(Math.max(0, files.findIndex(item => item.path === file.path)));
  let ready = $derived(files.filter(item => results[item.path]).length);
  let failed = $derived(files.filter(item => errors[item.path]).length);
  let percent = $derived(batchPercentage(files.length, ready + failed, progress?.progress));
  let page = $derived(Math.max(1, progress?.pageNumber ?? 1));
  let pageCount = $derived(progress?.pageCount ?? 0);
  let stage = $derived(processingStage(progress?.phase));
  let error = $derived(errors[file.path] ?? Object.values(errors)[0]);
  let queueStart = $derived(Math.max(0, Math.min(index - 1, files.length - 4)));
  let queue = $derived(files.slice(queueStart, queueStart + 4));
  const stages: TranslationKey[] = ["ocr.wait.prepare", "ocr.wait.read", "ocr.wait.finish"];
  let title: TranslationKey = $derived(cancelling ? "ocr.cancelling" : running ? "ocr.wait.title" : failed ? "ocr.wait.failed" : "ocr.wait.stopped");
</script>

<section class="ocr-processing" aria-labelledby="ocr-processing-title" data-testid="ocr-processing">
  <div class="ocr-processing-layout">
    <figure class="ocr-processing-document">
      <div class="ocr-processing-document-meta">
        <span>{t(language, "ocr.wait.file", { current: index + 1, total: files.length })}</span>
        {#if /\.pdf$/i.test(file.path) && pageCount > 0 && running}<span>{t(language, "reader.page")} {page}/{pageCount}</span>{/if}
      </div>
      <ProcessingPreview {file} {page} {language} />
      <figcaption title={file.name}>{file.name}</figcaption>
    </figure>

    <div class="ocr-processing-panel">
      <div class="ocr-processing-symbol" class:failed={!running && !!failed} aria-hidden="true">
        {#if running}<ScanText size={28} strokeWidth={1.6} />{:else if failed}<CircleAlert size={28} />{:else}<Pause size={28} />{/if}
      </div>
      <div class="ocr-processing-heading" role="status" aria-atomic="true">
        <h3 id="ocr-processing-title">{t(language, title)}</h3>
        <p>{running ? t(language, cancelling ? "ocr.wait.stopping" : processingPhase(progress?.phase)) : t(language, "ocr.wait.saved")}</p>
      </div>

      {#if running}
        <div class="ocr-processing-meter-heading"><span>{t(language, "ocr.wait.progress")}</span><strong>{percent}<small>%</small></strong></div>
        <div class="ocr-processing-meter" role="progressbar" aria-label={t(language, "ocr.wait.progress")}
          aria-valuemin="0" aria-valuemax="100" aria-valuenow={percent}>
          <span style:width={`${percent}%`}></span>
        </div>
        <ol class="ocr-processing-steps" aria-label={t(language, "ocr.wait.steps")}>
          {#each stages as label, step}<li class:complete={step < stage} class:active={step === stage} aria-current={step === stage ? "step" : undefined}>
            {#if step < stage}<Check size={15} />{:else if step === stage}<LoaderCircle class="ocr-working-icon" size={15} />{:else}<Circle size={15} />{/if}
            {t(language, label)}
          </li>{/each}
        </ol>
      {/if}

      {#if files.length > 1}
        <div class="ocr-processing-queue">
          <p>{t(language, pluralKey("ocr.wait.ready", ready), { count: ready, total: files.length })}</p>
          <ol start={queueStart + 1}>
            {#each queue as item (item.path)}
              {@const done = !!results[item.path]}
              {@const failedItem = !!errors[item.path]}
              {@const active = running && item.path === file.path}
              <li class:active class:failed={failedItem}>
                {#if done}<Check size={17} />{:else if failedItem}<CircleAlert size={17} />{:else if active}<LoaderCircle class="ocr-working-icon" size={17} />{:else}<Circle size={17} />{/if}
                <span title={item.name}>{item.name}</span>
                <small>{t(language, done ? "ocr.wait.done" : failedItem ? "ocr.wait.error" : active ? "ocr.wait.active" : "phase.waiting")}</small>
              </li>
            {/each}
          </ol>
          {#if files.length > queue.length}<small>{t(language, "ocr.wait.queueRange", { start: queueStart + 1, end: queueStart + queue.length, total: files.length })}</small>{/if}
        </div>
      {/if}

      {#if !running && error}
        <details class="ocr-processing-error"><summary>{t(language, "ocr.wait.details")}</summary><p>{error}</p></details>
      {/if}
      <div class="ocr-processing-actions">
        {#if running}
          <button class="ghost-button" disabled={cancelling} onclick={onCancel}>{t(language, cancelling ? "ocr.cancelling" : "common.cancel")}</button>
        {:else}
          <button class="primary-button" onclick={onRetry}><RotateCcw size={17} />{t(language, failed ? "ocr.retry" : "ocr.wait.resume")}</button>
          {#if ready > 0}<button class="ghost-button" onclick={onResults}>{t(language, "ocr.wait.results")}<ArrowRight size={17} /></button>{/if}
        {/if}
      </div>
    </div>
  </div>
</section>
