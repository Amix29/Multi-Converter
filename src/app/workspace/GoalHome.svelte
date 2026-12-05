<script lang="ts">
  import ArrowRightLeft from "@lucide/svelte/icons/arrow-right-left";
  import Minimize2 from "@lucide/svelte/icons/minimize-2";
  import ScanText from "@lucide/svelte/icons/scan-text";
  import ArrowRight from "@lucide/svelte/icons/arrow-right";
  import { t, type LanguageCode } from "../../i18n";
  import { objectives, type Objective } from "./objectives";
  let {
    language,
    onChoose,
  }: { language: LanguageCode; onChoose(value: Objective): void } = $props();
  const icons = { convert: ArrowRightLeft, compress: Minimize2, ocr: ScanText };
</script>

<section class="goal-home" aria-labelledby="goal-title">
  <h2 id="goal-title">{t(language, "goal.title")}</h2>
  <div class="goal-list">
    {#each objectives as goal}
      {@const Icon = icons[goal]}
      <button class="goal-card" onclick={() => onChoose(goal)}>
        <span class="goal-icon"><Icon size={28} strokeWidth={1.7} /></span>
        <span
          ><strong>{t(language, `goal.${goal}`)}</strong><small
            >{t(language, `goal.${goal}Detail`)}</small
          ></span
        >
        <ArrowRight size={22} aria-hidden="true" />
      </button>
    {/each}
  </div>
</section>
