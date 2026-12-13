<script lang="ts">
  import type { Snippet } from "svelte";
  import BookmarkPlus from "@lucide/svelte/icons/bookmark-plus";
  import { t, type LanguageCode } from "../../i18n";
  import ChoiceSelect from "../components/ChoiceSelect.svelte";
  import VideoPresetMenu from "./VideoPresetMenu.svelte";

  let { language, portal, options, value, personal, disabled, saveDisabled = false,
    saving, saveButton = $bindable(), actionsButton = $bindable(null), onChoose, onAction,
    onCloseAutoFocus, children }: {
    language: LanguageCode;
    portal: HTMLElement;
    options: { value: string; label: string; description?: string; group?: string }[];
    value: string;
    personal: boolean;
    disabled: boolean;
    saveDisabled?: boolean;
    saving: boolean;
    saveButton?: HTMLButtonElement;
    actionsButton?: HTMLButtonElement | null;
    onChoose(value: string): void;
    onAction(action: "save" | "rename" | "delete"): void;
    onCloseAutoFocus(event: Event): void;
    children?: Snippet;
  } = $props();
</script>

<div class="preset-toolbar">
  <div class="preset-toolbar-line">
    <ChoiceSelect label={t(language, "video.preset")} {value} {options} {portal} {disabled}
      appearance="video" onChange={onChoose} />
    <div class="preset-toolbar-actions">
      <button type="button" class="ghost-button preset-save" bind:this={saveButton}
        title={t(language, saveDisabled ? "video.playback" : "video.savePreset")}
        aria-label={t(language, "video.savePreset")} aria-expanded={saving}
        disabled={disabled || saveDisabled} onclick={() => onAction("save")}>
        <BookmarkPlus size={17} aria-hidden="true" />
        <span>{t(language, "video.save")}</span>
      </button>
      {#if personal}
        <VideoPresetMenu {language} {portal} bind:ref={actionsButton} {disabled} {onAction} {onCloseAutoFocus} />
      {/if}
    </div>
  </div>
  {@render children?.()}
</div>

<style>
  .preset-toolbar { display: grid; gap: 9px; min-width: 0; }
  .preset-toolbar-line, .preset-toolbar-actions { display: flex; align-items: end; gap: 8px; }
  .preset-toolbar-line :global(.choice-select) { flex: 1; min-width: 0; }
  .preset-toolbar-actions { flex: none; }
  .preset-save {
    display: inline-flex; align-items: center; justify-content: center; gap: 7px;
    width: auto; min-width: 44px; min-height: 44px; padding-inline: 12px; white-space: nowrap;
  }
  .preset-save[aria-expanded="true"] { background: var(--accent-soft); color: var(--accent-strong); }
  .preset-toolbar-actions :global(.video-preset-more) { width: 44px; height: 44px; box-shadow: none; }
  @media (max-width: 470px) {
    .preset-save span { display: none; }
    .preset-save { padding-inline: 0; }
  }
</style>
