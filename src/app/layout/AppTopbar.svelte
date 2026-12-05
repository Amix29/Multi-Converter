<script lang="ts">
  import { resolveStateUpdate, type StateSetter } from "../../lib/stateUpdate";

  import { untrack } from "svelte";

  import brandLogoUrl from "../../assets/multi-converter-icon-brand-orange.svg";
  import { t, type LanguageCode } from "../../i18n";
  import FeedbackButton from "../feedback/FeedbackButton.svelte";
  import type { Step } from "../types";
  import SettingsIcon from "../components/SettingsIcon.svelte";
  import WorkspaceNavigation from "./WorkspaceNavigation.svelte";
  import type { Objective } from "../workspace/objectives";

  let props: {
    step: Step;
    onHome(): void;
    onPrepare(): void;
    onResults(): void;
    objective: Objective | null;
    hasResults: boolean;
    language: LanguageCode;
    isConverting: boolean;
    feedbackVisible: boolean;
    onFeedback(): void;
    onSettings(): void;
  } = $props();
  let scrolled = $state.raw(false);
  const setScrolled: StateSetter<boolean> = (value) => {
    scrolled = resolveStateUpdate(value, scrolled);
  };
  $effect(() => {
    void [props.step];
    return untrack(() => {
      let frame = 0;
      const update = () => {
        frame = 0;
        const containers = document.querySelectorAll(
          ".screen.is-active .file-lane, .screen.is-active .rail-scroll, .screen.is-active .format-results, .screen.is-active .job-list, .workspace-table",
        );
        setScrolled(
          window.scrollY > 16 ||
            Array.from(containers).some((element) => element.scrollTop > 16),
        );
      };
      const onScroll = () => {
        if (!frame) frame = requestAnimationFrame(update);
      };
      update();
      document.addEventListener("scroll", onScroll, {
        capture: true,
        passive: true,
      });
      return () => {
        cancelAnimationFrame(frame);
        document.removeEventListener("scroll", onScroll, true);
      };
    });
  });
</script>

<header class="topbar" data-scrolled={scrolled}>
  <div class="brand">
    <div class="brand-title-row">
      <div class="brand-mark" aria-hidden="true">
        <img src={brandLogoUrl} alt="" />
      </div>
      <h1>Multi-Converter</h1>
    </div>
  </div>
  <WorkspaceNavigation
    language={props.language}
    objective={props.objective}
    resultsActive={props.step === 3}
    hasResults={props.hasResults}
    busy={props.isConverting}
    onHome={props.onHome}
    onPrepare={props.onPrepare}
    onResults={props.onResults}
  />
  <div class="topbar-actions">
    <FeedbackButton
      isVisible={props.feedbackVisible}
      language={props.language}
      onOpen={props.onFeedback}
    />
    <button
      class="icon-button"
      type="button"
      aria-label={t(props.language, "app.settings")}
      title={t(props.language, "app.settings")}
      onclick={props.onSettings}
    >
      <SettingsIcon />
    </button>
  </div>
</header>
