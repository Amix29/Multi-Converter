<script lang="ts">
  import ArrowRight from "@lucide/svelte/icons/arrow-right";
  import { type QualityProfile, type SizeEstimate } from "../../lib/api";
  import { t, type LanguageCode } from "../../i18n";
  import { formatBytes } from "../conversion/model";
  import type { FileItem } from "../types";
  import { estimator } from "./workspaceServices";
  let {
    file,
    quality,
    language,
  }: { file: FileItem; quality: QualityProfile; language: LanguageCode } =
    $props();
  let estimate = $state<SizeEstimate | null>(null),
    loading = $state(false);
  let measured = $derived(
    file.result?.outputBytes
      ? {
          inputBytes: file.result.inputBytes ?? file.size,
          outputBytes: file.result.outputBytes,
          estimated: false,
        }
      : estimate,
  );
  $effect(() => {
    const request = {
      id: `size-${crypto.randomUUID()}`,
      inputPath: file.path,
      targetFormat: file.selectedFormat ?? "",
      qualityProfile: file.qualityProfile ?? quality,
      mediaMode: file.mediaMode ?? ("convert" as const),
      operation: file.operation ?? ("convert" as const),
      icoSettings: file.selectedFormat === "ico" ? file.icoSettings : undefined,
      videoSettings: file.videoSettings,
      exportSettings: file.exportSettings,
    };
    const version = `${file.modifiedAt}:${file.size}`;
    const completed = file.result?.outputBytes;
    estimate = null;
    const shouldLoad = !completed && !!request.targetFormat && request.exportSettings?.kind !== "pdf"
      && !(request.exportSettings?.kind === "audio" && request.exportSettings.loudness !== null);
    loading = shouldLoad;
    if (!shouldLoad) return;
    let stale = false;
    let task: ReturnType<typeof estimator.request> | undefined;
    const timer = setTimeout(() => {
      task = estimator.request(request, version);
      void task.promise
        .then((value) => {
          if (!stale) estimate = value;
        })
        .catch(() => {})
        .finally(() => {
          if (!stale) loading = false;
        });
    }, 350);
    return () => {
      stale = true;
      clearTimeout(timer);
      task?.cancel();
    };
  });
</script>

<div
  class="size-comparison"
  aria-live="polite"
  aria-busy={loading}
  data-testid="size-comparison"
  title={measured?.estimated ? t(language, "size.estimateDetail") : undefined}
>
  <span>{formatBytes(measured?.inputBytes ?? file.size, language)}</span>
  <ArrowRight size={15} aria-hidden="true" />
  <strong class:pending={loading}>
    {#if measured}{measured.estimated ? "≈ " : ""}{formatBytes(
        measured.outputBytes,
        language,
      )}
    {:else}{t(language, loading ? "size.calculating" : "size.unavailable")}{/if}
  </strong>
  {#if measured}<small
      >{t(
        language,
        measured.estimated
          ? "size.estimated"
          : file.operation === "compress" &&
              measured.outputBytes >= measured.inputBytes
            ? "compression.noGainShort"
            : "size.calculated",
      )}</small
    >{/if}
</div>
