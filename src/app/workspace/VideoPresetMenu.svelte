<script lang="ts">
  import { DropdownMenu } from "bits-ui";
  import Ellipsis from "@lucide/svelte/icons/ellipsis";
  import Pencil from "@lucide/svelte/icons/pencil";
  import Trash from "@lucide/svelte/icons/trash";
  import { t, type LanguageCode } from "../../i18n";

  let { language, portal, disabled, ref = $bindable(null), onAction, onCloseAutoFocus }: {
    language: LanguageCode;
    portal: HTMLElement;
    disabled: boolean;
    ref?: HTMLButtonElement | null;
    onAction(action: "rename" | "delete"): void;
    onCloseAutoFocus(event: Event): void;
  } = $props();
</script>

<DropdownMenu.Root>
  <DropdownMenu.Trigger class="icon-button video-preset-more" bind:ref {disabled}
    title={t(language, "video.presetActions")} aria-label={t(language, "video.presetActions")}>
    <Ellipsis size={19} aria-hidden="true" />
  </DropdownMenu.Trigger>
  <DropdownMenu.Portal to={portal}>
    <DropdownMenu.Content class="video-preset-menu" align="end" sideOffset={7} {onCloseAutoFocus}>
      <DropdownMenu.Item onSelect={() => onAction("rename")}>
        <Pencil size={16} aria-hidden="true" />{t(language, "video.rename")}
      </DropdownMenu.Item>
      <DropdownMenu.Item class="video-preset-destructive" onSelect={() => onAction("delete")}>
        <Trash size={16} aria-hidden="true" />{t(language, "video.remove")}
      </DropdownMenu.Item>
    </DropdownMenu.Content>
  </DropdownMenu.Portal>
</DropdownMenu.Root>

<style>
  :global(.video-preset-menu) {
    z-index: var(--vlm-z-dropdown);
    min-width: 154px;
    padding: 5px;
    border: 1px solid var(--control-border);
    border-radius: 12px;
    background: var(--surface);
    color: var(--fg);
    box-shadow: var(--vlm-shadow-overlay);
  }
  :global(.video-preset-menu [role="menuitem"]) {
    display: flex;
    align-items: center;
    gap: 9px;
    min-height: 42px;
    padding: 7px 10px;
    border-radius: 8px;
    font-size: .86rem;
    font-weight: 650;
    cursor: pointer;
  }
  :global(.video-preset-menu [data-highlighted]) {
    background: var(--accent-soft);
  }
  :global(.video-preset-menu .video-preset-destructive) {
    color: var(--vlm-danger-text);
  }
  @media (forced-colors: active) {
    :global(.video-preset-menu [data-highlighted]) {
      outline: 2px solid Highlight;
    }
  }
</style>
