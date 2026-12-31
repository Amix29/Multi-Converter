<script lang="ts">
  import Minus from "@lucide/svelte/icons/minus";
  import Plus from "@lucide/svelte/icons/plus";
  import { t, type LanguageCode } from "../../i18n";

  let { label, language, value, min, max, unit, form, placeholder, required = false, invalid = false,
    describedBy, onValue, onBadBlur, preventSubmit = false }: {
    label: string;
    language: LanguageCode;
    value: number | string | null;
    min: number;
    max: number;
    unit?: string;
    form?: string;
    placeholder?: string;
    required?: boolean;
    invalid?: boolean;
    describedBy?: string;
    preventSubmit?: boolean;
    onValue(value: number | null, invalidText?: string): void;
    onBadBlur?(): void;
  } = $props();

  const id = $props.id();
  const number = $derived(value == null || value === "" ? NaN : Number(value));
  const tooSmall = $derived(number < min);
  const tooLarge = $derived(number > max);

  function adjust(direction: number) {
    const next = Number.isFinite(number) ? Math.trunc(number) + direction : Math.max(1, min);
    onValue(Math.min(max, Math.max(min, next)));
  }
</script>

<div class="numeric-field">
  <label for={id}>{label}</label>
  <div class="numeric-control" class:invalid={invalid || tooSmall || tooLarge}>
    <button type="button" disabled={min > max || !Number.isFinite(number) || number <= min}
      aria-label={t(language, "number.decrease", { label })} aria-controls={id} onclick={() => adjust(-1)}>
      <Minus size={17} aria-hidden="true" />
    </button>
    <input type="number" {form} {id} {min} {max} {required} {placeholder} step="1" inputmode="numeric"
      value={value ?? ""} aria-invalid={invalid || tooSmall || tooLarge || undefined}
      aria-describedby={[unit && id + "-unit", describedBy].filter(Boolean).join(" ") || undefined}
      onkeydown={(e) => { if (preventSubmit && e.key === "Enter") e.preventDefault(); }}
      onblur={(e) => { if (e.currentTarget.validity.badInput) onBadBlur?.(); }}
      oninput={(e) => {
        const input = e.currentTarget;
        onValue(input.value === "" ? null : input.valueAsNumber, input.validity.valid ? undefined : input.value);
      }} />
    {#if unit}<span id={id + "-unit"}>{unit}</span>{/if}
    <button type="button" disabled={min > max || number >= max}
      aria-label={t(language, "number.increase", { label })} aria-controls={id} onclick={() => adjust(1)}>
      <Plus size={17} aria-hidden="true" />
    </button>
  </div>
</div>

<style>
  .numeric-field { min-width: 0; display: grid; align-content: start; gap: 7px; color: var(--fg-2); font: 750 13px/1.35 var(--font-body); }
  .numeric-control {
    display: flex; align-items: center; min-width: 0; min-height: 44px; padding: 3px; gap: 3px;
    background: var(--surface); border: 1px solid var(--control-border); border-radius: 12px;
  }
  .numeric-control:focus-within { outline: 2px solid var(--focus); outline-offset: 3px; }
  .numeric-control.invalid { border-color: var(--vlm-danger-text); }
  .numeric-control button {
    display: grid; place-items: center; width: clamp(30px, 4vw, 36px); height: 36px;
    flex: none; padding: 0; border: 0; border-radius: 9px; color: var(--vlm-accent);
    background: var(--vlm-accent-soft); cursor: pointer;
  }
  .numeric-control button:disabled { color: var(--muted); background: transparent; opacity: .55; cursor: default; }
  .numeric-control button:enabled:hover { background: var(--vlm-accent); color: var(--vlm-surface-raised); }
  .numeric-control button:focus-visible { outline-offset: -2px; }
  @media (prefers-reduced-motion: no-preference) {
    .numeric-control button { transition: background 130ms ease, color 130ms ease, transform 100ms ease; }
    .numeric-control button:active:enabled { transform: scale(.93); }
  }
  input {
    flex: 1; width: 0; min-width: 0; padding: 0; height: 34px; border: 0; outline: none;
    color: var(--fg); background: transparent; text-align: center;
    font: 650 .875rem var(--font-body); font-variant-numeric: tabular-nums;
  }
  input:focus-visible { outline: none; }
  input::placeholder { color: var(--muted); font-size: .82rem; font-weight: 500; }
  span { color: var(--muted); font-weight: 600; padding-inline-end: 5px; }
</style>
