<script lang="ts">
  import X from "@lucide/svelte/icons/x";
  import { t, type LanguageCode } from "../../i18n";

  let { language, action, selectedName, name = $bindable(), input = $bindable(),
    cancelButton = $bindable(), disabled, duplicate, limit, onCancel, onConfirm }: {
    language: LanguageCode;
    action: "save" | "rename" | "delete";
    selectedName?: string;
    name: string;
    input?: HTMLInputElement;
    cancelButton?: HTMLButtonElement;
    disabled: boolean;
    duplicate: boolean;
    limit?: number;
    onCancel(): void;
    onConfirm(): void;
  } = $props();
  const id = $props.id();
  const feedback = $derived(duplicate ? t(language, "video.duplicatePreset")
    : limit ? t(language, "video.presetLimit", { count: limit }) : "");
</script>

{#if action === "delete" && selectedName}
  <div class="preset-editor preset-confirm">
    <p>{t(language, "video.deletePreset", { name: selectedName })}</p>
    <div class="preset-confirm-actions">
      <button type="button" class="ghost-button" bind:this={cancelButton} onclick={onCancel}>
        {t(language, "common.cancel")}
      </button>
      <button type="button" class="ghost-button preset-destructive" {disabled} onclick={onConfirm}>
        {t(language, "video.remove")}
      </button>
    </div>
  </div>
{:else if action !== "delete"}
  <div class="preset-editor">
    <div class="preset-editor-line">
      <label>
        {t(language, "video.name")}
        <input type="text" maxlength="60" bind:value={name} bind:this={input} {disabled}
          aria-invalid={duplicate || undefined} aria-describedby={feedback ? id : undefined}
          onkeydown={(event) => {
            if (event.key === "Enter" && !event.isComposing) {
              event.preventDefault();
              if (!disabled && name.trim() && !feedback) onConfirm();
            }
          }} />
      </label>
      <button type="button" class="ghost-button" onclick={onConfirm} disabled={disabled || !name.trim() || Boolean(feedback)}>
        {t(language, action === "rename" ? "video.rename" : "video.save")}
      </button>
      <button type="button" class="icon-button preset-dismiss" title={t(language, "common.cancel")}
        aria-label={t(language, "common.cancel")} onclick={onCancel}><X size={16} aria-hidden="true" /></button>
    </div>
    {#if feedback}<p {id} class="preset-destructive" role="status">{feedback}</p>{/if}
  </div>
{/if}

<style>
  .preset-editor {
    display: grid; gap: 7px; padding: 10px;
    border: 1px solid var(--border); border-radius: 12px; background: var(--bg);
  }
  .preset-editor-line { display: flex; align-items: end; gap: 8px; }
  label { display: grid; gap: 6px; flex: 1; min-width: 0; color: var(--fg-2); font: 750 13px/1.4 var(--font-body); }
  input {
    min-width: 0; width: 100%; min-height: 44px; padding: 8px 11px;
    border: 1px solid var(--control-border); border-radius: 12px; color: var(--fg); background: var(--surface);
  }
  p { margin: 0; overflow-wrap: anywhere; font-size: .85rem; }
  .preset-confirm { display: flex; align-items: center; flex-wrap: wrap; gap: 8px; }
  .preset-confirm p { flex: 1 1 145px; }
  .preset-confirm-actions { display: flex; flex-wrap: wrap; gap: 8px; margin-inline-start: auto; }
  .ghost-button { width: auto; min-height: 44px; }
  .preset-destructive { color: var(--vlm-danger-text); }
  .preset-dismiss { width: 44px; min-height: 44px; flex: none; box-shadow: none; }
  @media (max-width: 470px) {
    .preset-editor-line { gap: 5px; }
    .preset-editor-line .ghost-button { padding-inline: 8px; }
  }
</style>
