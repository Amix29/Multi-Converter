<script lang="ts">
  import { Button } from "../../components/ui/button/index.js";
  import { formatBytes } from "../conversion/formatBytes";
  import CircleCheck from "@lucide/svelte/icons/circle-check";
  import RefreshCw from "@lucide/svelte/icons/refresh-cw";

  import { t, type LanguageCode } from "../../i18n";
  import {
    api,
    type DependencyBootstrap,
    type OcrRuntimeInfoV1,
  } from "../../lib/api";

  let props: {
    language: LanguageCode;
    initial: DependencyBootstrap | null;
    checkingDependencies: boolean;
    onDiagnostics(report: DependencyBootstrap): void;
  } = $props();
  let ocr = $state.raw<OcrRuntimeInfoV1 | null>(null);
  let refreshing = $state(false);
  const busy = $derived(refreshing || props.checkingDependencies);
  let failed = $state(false);
  const diagnostics = $derived(props.initial);
  const unavailable = (id: string) => diagnostics?.damagedResources?.includes(id) ?? false;
  const engineName = (id: string, label = id) => {
    if (id === "rust-image") return t(props.language, "diagnostics.imageEngine");
    if (id === "rust-text") return t(props.language, "diagnostics.textEngine");
    return label;
  };
  const repaired = $derived(diagnostics?.repairedResources?.map((id) =>
    id === "ocr" ? "OCR" : engineName(id, diagnostics?.checks.find((check) => check.id === id)?.label)).join(", "));
  $effect(() => {
    if (!diagnostics) return;
    let active = true;
    void api.getOcrRuntimeInfo().then((info) => { if (active) ocr = info; })
      .catch(() => { if (active) { ocr = null; failed = true; } });
    return () => { active = false; };
  });
  async function refresh() {
    if (busy) return;
    refreshing = true;
    failed = false;
    try {
      props.onDiagnostics(await api.refreshEngineDiagnostics(diagnostics?.needsVisualCpp === true));
    } catch {
      failed = true;
    } finally {
      refreshing = false;
    }
  }
</script>

<section
  class="update-settings-card engine-diagnostics"
  aria-labelledby="engine-diagnostics-title"
  aria-busy={busy}
>
  <strong id="engine-diagnostics-title"
    >{t(props.language, "diagnostics.title")}</strong
  >
  {#if !busy}<p>{t(props.language, diagnostics?.selectiveRepair ? "diagnostics.auto" : "diagnostics.help")}</p>{/if}
  <dl>
    {#each diagnostics?.checks as check (check.id)}<div>
        <dt>{engineName(check.id, check.label)}</dt>
        <dd>
          {t(
            props.language,
            !unavailable(check.id) && check.available ? "diagnostics.ready" : "diagnostics.unavailable",
          )}
          {!unavailable(check.id) && check.available && check.detectedVersion
            ? ` · ${check.detectedVersion}`
            : ""}
        </dd>
      </div>{/each}
    {#if ocr}<div>
        <dt>OCR · {ocr.model}</dt>
        <dd>
          {t(
            props.language,
            !unavailable("ocr") && ocr.available ? "diagnostics.ready" : "diagnostics.unavailable",
          )}
        </dd>
      </div>{/if}
  </dl>
  {#if repaired && !busy}
    <p class="repair-result" role="status">
      <CircleCheck size={17} />
      <span>{t(props.language, "diagnostics.restored")} {repaired}
        {#if diagnostics?.downloadedBytes}
          · {formatBytes(diagnostics.downloadedBytes, props.language)}
        {/if}
      </span>
    </p>
  {/if}
  {#if !busy && diagnostics?.damagedResources?.length}
    <p role="alert">{t(props.language, "diagnostics.repair")}</p>
  {/if}
  {#if diagnostics?.needsVisualCpp}
    <p role="alert">{t(props.language, "diagnostics.microsoft")}</p>
  {/if}
  {#if failed}<p role="alert">{t(props.language, "diagnostics.failed")}</p>{/if}
  <Button
    variant="unstyled"
    size="inherit"
    class="secondary-button"
    type="button"
    disabled={busy}
    onclick={() => void refresh()}
  >
    {#if busy}<RefreshCw size={16} class="repair-spinner" />{/if}
    {t(props.language, busy ? "diagnostics.checking" : diagnostics?.needsVisualCpp ? "diagnostics.installMicrosoft" : diagnostics?.selectiveRepair ? "diagnostics.checkRepair" : "diagnostics.refresh")}
  </Button>
</section>

<style>
  .engine-diagnostics .repair-result {
    display: flex;
    align-items: center;
    gap: 8px;
    background: var(--accent-soft);
    color: var(--fg);
    border-radius: 12px;
    padding: 10px 12px;
    font-weight: 650;
    line-height: 1.45;
  }
  .repair-result :global(svg) { flex-shrink: 0; color: var(--accent-strong); }
  .engine-diagnostics [role="alert"] { color: var(--vlm-danger-text); }
  @media (prefers-reduced-motion: no-preference) {
    .engine-diagnostics :global(.repair-spinner) { animation: checking .9s linear infinite; }
    .repair-result { animation: repaired .18s ease-out; }
  }
  @keyframes checking { to { transform: rotate(360deg); } }
  @keyframes repaired { from { opacity: 0; transform: translateY(3px); } }
</style>
