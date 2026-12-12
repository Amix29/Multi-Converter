<script lang="ts">
  import Check from "@lucide/svelte/icons/check";
  import { t, type LanguageCode } from "../../i18n";
  import type { IcoSettings } from "../../lib/api/contracts";

  let { value = { bitDepth: 32, sizes: [256] }, language, onChange }: {
    value?: IcoSettings;
    language: LanguageCode;
    onChange(value: IcoSettings): void;
  } = $props();

  // An exploratory switch to 8 bits should not lose the 256 px selection.
  let previous: number[] | undefined;
  function toggle(size: number) {
    const sizes = value.sizes.includes(size)
      ? value.sizes.filter((s) => s !== size)
      : [...value.sizes, size].sort((a,b) => a-b);
    if (sizes.length) {
      previous = undefined;
      onChange({ ...value, sizes });
    }
  }
  function depth(bitDepth: 8 | 32) {
    if (bitDepth === value.bitDepth) return;
    if (bitDepth === 8) previous = value.sizes;
    const sizes = bitDepth === 32 ? previous ?? value.sizes : value.sizes.filter((s) => s < 256);
    onChange({ bitDepth, sizes: sizes.length ? sizes : [128] });
  }
</script>

<div class="icon-options" data-testid="icon-options">
  <fieldset>
    <legend>{t(language, "ico.sizes")}</legend>
    <div class="sizes">
      {#each [16, 32, 48, 64, 128, 256] as size}
        {@const selected = value.sizes.includes(size)}
        <button type="button" aria-pressed={selected} aria-label={size + " px"}
          disabled={size === 256 && value.bitDepth === 8}
          aria-disabled={(size === 256 && value.bitDepth === 8) || (selected && value.sizes.length === 1)}
          onclick={() => toggle(size)}>
          {#if selected}<Check size={14} strokeWidth={3} />{/if}{size}
        </button>
      {/each}
    </div>
  </fieldset>
  <fieldset>
    <legend>{t(language, "ico.depth")}</legend>
    <div class="depth">
      {#each [32, 8] as bits}
        <button type="button" aria-pressed={bits === value.bitDepth}
          onclick={() => depth(bits === 32 ? 32 : 8)}>
          <strong>{bits} {language === "de" ? "Bit" : language === "it" ? "bit" : "bits"}</strong>
          <span>{t(language, bits === 32 ? "ico.alpha" : "ico.palette")}</span>
        </button>
      {/each}
    </div>
    {#if value.bitDepth === 8}<small role="status">{t(language, "ico.limit")}</small>{/if}
  </fieldset>
</div>

<style>
  .icon-options {
    container-type: inline-size;
    grid-column: 1/-1;
    display: grid;
    gap: 12px;
    min-width: 0;
  }
  fieldset { border: 0; min-width: 0; padding: 0; margin: 0; }
  legend { padding: 0; margin-bottom: 6px; color: var(--fg-2); font: 750 13px/1.35 var(--font-body); }
  .sizes, .depth { display: grid; gap: 6px; grid-template-columns: repeat(6, minmax(0, 1fr)); }
  .depth { grid-template-columns: repeat(2, minmax(0, 1fr)); }
  button {
    display: flex;
    align-items: center;
    justify-content: center;
    gap: 3px;
    border-radius: 11px;
    border: 1px solid var(--control-border);
    min-height: 40px;
    padding: 5px 3px;
    background: var(--surface);
    font: 700 14px/1.2 var(--font-body);
    font-variant-numeric: tabular-nums;
    color: var(--fg);
  }
  .depth button { flex-direction: column; padding: 8px; }
  span, small { font-size: 12px; line-height: 1.25; font-weight: 550; overflow-wrap: anywhere; }
  small { display: block; margin-top: 6px; color: var(--muted); }
  button:disabled { opacity: .48; cursor: not-allowed; }
  button:hover:not(:disabled), button[aria-pressed="true"] { border-color: var(--accent-strong); }
  button[aria-pressed="true"] {
    background: var(--accent-soft);
    box-shadow: inset 0 0 0 1px var(--accent-strong);
  }
  button :global(svg) { color: var(--accent-strong); }
  @container (max-width: 359px) {
    .sizes { grid-template-columns: repeat(3, minmax(0, 1fr)); }
  }
  @media (prefers-reduced-motion: no-preference) {
    button { transition: background-color 140ms, border-color 140ms, box-shadow 140ms, transform 120ms; }
    button:active:not(:disabled) { transform: scale(.965); }
    button :global(svg) { animation: tick-in 160ms ease-out; }
  }
  @keyframes tick-in { from { opacity: 0; transform: scale(.6); } }
</style>
