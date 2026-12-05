<script lang="ts">
  import { DropdownMenu } from "bits-ui";
  import Ellipsis from "@lucide/svelte/icons/ellipsis";
  import FileChartColumn from "@lucide/svelte/icons/file-chart-column";
  import { t, type LanguageCode } from "../../i18n";
  let {
    language,
    disabled,
    onExport,
  }: { language: LanguageCode; disabled: boolean; onExport(): void } = $props();
  const id = $props.id();
</script>

<DropdownMenu.Root>
  <DropdownMenu.Trigger
    class="icon-button result-menu-trigger"
    aria-label={t(language, "progress.moreActions")}
    title={t(language, "progress.moreActions")}
  >
    <Ellipsis size={20} />
  </DropdownMenu.Trigger>
  <DropdownMenu.Portal>
    <DropdownMenu.Content class="result-tools-menu" align="end" sideOffset={8}>
      <DropdownMenu.Item
        {disabled}
        onSelect={onExport}
        aria-describedby={`${id}-privacy`}
      >
        <FileChartColumn size={18} />{t(language, "progress.report")}
      </DropdownMenu.Item>
      <p id={`${id}-privacy`}>{t(language, "progress.reportPrivacy")}</p>
    </DropdownMenu.Content>
  </DropdownMenu.Portal>
</DropdownMenu.Root>
