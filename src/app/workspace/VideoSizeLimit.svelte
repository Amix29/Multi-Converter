<script lang="ts">
  import { t, type LanguageCode } from "../../i18n";
  import { rateRange } from "./videoSettings";

  let { language, value, invalidValue, form, onChange, onInvalid }: {
    language: LanguageCode;
    value: number | null;
    invalidValue?: string;
    form: string;
    onChange(value: number | null): void;
    onInvalid(value: string | undefined): void;
  } = $props();
  const unitId = $props.id();
  const [min, max] = rateRange("h264", "size");
  const unit = $derived(language === "fr" ? "Mo" : "MB");
</script>

<label class="video-size-limit">
  <span>{t(language, "video.size")}</span>
  <span class="size-limit-control">
    <input type="number" {form} {min} {max} step="1" inputmode="numeric"
      value={invalidValue ?? value ?? ""} placeholder={t(language, "video.noSizeLimit")}
      aria-invalid={invalidValue !== undefined || undefined} aria-describedby={unitId}
      oninput={(event) => {
        const input = event.currentTarget;
        onInvalid(input.validity.valid ? undefined : input.value);
        if (input.validity.valid) onChange(input.value === "" ? null : input.valueAsNumber);
      }}
      onblur={(event) => {
        const input = event.currentTarget;
        if (input.validity.badInput) {
          input.value = String(value ?? "");
          onInvalid(undefined);
        }
      }}
      onkeydown={(event) => { if (event.key === "Enter") event.preventDefault(); }} />
    <span id={unitId} aria-hidden="true">{unit}</span>
  </span>
</label>

<style>
  .video-size-limit { display: grid; min-width: 0; gap: 7px; color: var(--fg-2); font: 750 13px/1.35 var(--font-body); }
  .size-limit-control { display: flex; align-items: center; gap: 8px; position: relative; }
  input {
    width: 100%; min-width: 0; min-height: 44px; padding: 8px 48px 8px 12px; border: 1px solid var(--control-border);
    border-radius: 12px; background: var(--surface); color: var(--fg); font: 650 .875rem var(--font-body);
  }
  input::placeholder { color: var(--muted); opacity: 1; }
  input[aria-invalid="true"] { border-color: var(--vlm-danger-text); }
  .size-limit-control > span { position: absolute; inset-inline-end: 12px; pointer-events: none; color: var(--muted); }
</style>
