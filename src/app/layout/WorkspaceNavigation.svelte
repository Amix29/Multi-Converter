<script lang="ts">
  import House from "@lucide/svelte/icons/house";
  import { t, type LanguageCode } from "../../i18n";
  import type { Objective } from "../workspace/objectives";

  let {
    language,
    objective,
    resultsActive,
    hasResults,
    busy,
    onHome,
    onPrepare,
    onResults,
  }: {
    language: LanguageCode;
    objective: Objective | null;
    resultsActive: boolean;
    hasResults: boolean;
    busy: boolean;
    onHome(): void;
    onPrepare(): void;
    onResults(): void;
  } = $props();
</script>

<nav class="journey-nav" aria-label={t(language, "nav.label")}>
  <button
    class="journey-link journey-home"
    class:current={!objective}
    aria-current={!objective ? "page" : undefined}
    aria-label={t(language, "workspace.back")}
    title={t(language, "workspace.back")}
    disabled={busy}
    onclick={() => {
      if (objective) onHome();
    }}
  >
    <House size={17} strokeWidth={1.8} aria-hidden="true" />
    <span>{t(language, "workspace.back")}</span>
  </button>
  <span class="journey-divider" aria-hidden="true"></span>
  <button
    class="journey-link"
    class:current={!!objective && !resultsActive}
    aria-current={objective && !resultsActive ? "step" : undefined}
    disabled={!objective || busy}
    onclick={() => {
      if (resultsActive) onPrepare();
    }}
  >
    <span class="journey-number" aria-hidden="true">01</span>
    <span
      >{t(language, objective === "ocr" ? "step.files" : "nav.prepare")}</span
    >
  </button>
  <button
    class="journey-link"
    class:current={!!objective && resultsActive}
    aria-current={objective && resultsActive ? "step" : undefined}
    disabled={!objective || !hasResults}
    onclick={onResults}
  >
    <span class="journey-number" aria-hidden="true">02</span>
    <span
      >{t(language, objective === "ocr" ? "reader.text" : "nav.results")}</span
    >
  </button>
</nav>
