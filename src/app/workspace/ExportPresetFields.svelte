<script lang="ts">
  import ChoiceSelect from "../components/ChoiceSelect.svelte";
  import { t, type LanguageCode } from "../../i18n";
  import type { ExportSettings } from "../../lib/api/exportSettings";

  let { settings, target, portal, language, onChange }: {
    settings: ExportSettings; target: string; portal: HTMLElement;
    language: LanguageCode; onChange(settings: ExportSettings): void;
  } = $props();
  const source = $derived(t(language, "preset.source"));
  const audioLossy = $derived(target === "mp3" || target === "m4a");
  const imageLossy = $derived(target === "jpg" || target === "webp");
  const rates = $derived(audioLossy
    ? target === "mp3" ? [0, 22050, 24000, 32000, 44100, 48000] : [0, 22050, 24000, 32000, 44100, 48000, 88200, 96000]
    : [0, 44100, 48000, 88200, 96000, 192000]);
</script>

{#snippet numberChoice(label: string, value: number, choices: number[], format: (value: number) => string, change: (value: number) => void)}
  <ChoiceSelect {label} value={String(value)} options={choices.map((choice) => ({ value: String(choice), label: format(choice) }))}
    onChange={(value) => change(Number(value))} {portal} appearance="video" />
{/snippet}

{#if settings.kind === "audio"}
  {@const audio = settings}
  {@render numberChoice(t(language, "preset.sampleRate"), audio.sampleRate, rates,
    (value) => value ? `${value / 1000} kHz` : source, (sampleRate) => onChange({ ...audio, sampleRate }))}
  {@render numberChoice(t(language, "preset.channels"), audio.channels, [0, 1, 2],
    (value) => [source, t(language, "preset.mono"), t(language, "preset.stereo")][value],
    (channels) => onChange({ ...audio, channels }))}
  {#if audioLossy}
    {@render numberChoice(t(language, "video.bitrate"), audio.bitrate, [64, 96, 128, 160, 192, 256, 320],
      (value) => `${value} kb/s`, (bitrate) => onChange({ ...audio, bitrate }))}
  {:else}
    {@render numberChoice(t(language, "preset.depth"), audio.bits, target === "wav" ? [16, 24, 32] : [16, 24],
      (value) => value === 32 ? "32-bit float" : `${value} bits`, (bits) => onChange({ ...audio, bits }))}
  {/if}
  <ChoiceSelect label={t(language, "preset.loudness")} value={audio.loudness?.toString() ?? ""}
    options={[{ value: "", label: source }, ...[-23, -18, -16, -14].map((value) => ({ value: String(value), label: `${value} LUFS` }))]}
    onChange={(value) => onChange({ ...audio, loudness: value ? Number(value) : null })} {portal} appearance="video" />
  <label class="preset-checkbox"><input type="checkbox" checked={audio.metadata}
    onchange={(event) => onChange({ ...audio, metadata: event.currentTarget.checked })} />{t(language, "video.metadata")}</label>
{:else if settings.kind === "image"}
  {@const image = settings}
  <label>{t(language, "preset.maxWidth")}
    <input type="number" min="0" max="16384" step="1" value={image.maxWidth || ""}
      placeholder={source} oninput={(event) => onChange({ ...image, maxWidth: event.currentTarget.valueAsNumber || 0 })} />
  </label>
  <label>{t(language, "video.height")}
    <input type="number" min="0" max="16384" step="1" value={image.maxHeight || ""}
      placeholder={source} oninput={(event) => onChange({ ...image, maxHeight: event.currentTarget.valueAsNumber || 0 })} />
  </label>
  {#if imageLossy}
    <label>{t(language, "preset.quality")}
      <input type="number" min="1" max="100" step="1" value={image.quality}
        oninput={(event) => onChange({ ...image, quality: event.currentTarget.valueAsNumber || 0 })} />
    </label>
  {:else}
    {@render numberChoice(t(language, "preset.depth"), image.depth, [0, 8, 16],
      (value) => value ? `${value} bits` : source, (depth) => onChange({ ...image, depth }))}
  {/if}
  <ChoiceSelect label={t(language, "preset.color")} value={image.color}
    options={[{ value: "preserve", label: t(language, "preset.icc") }, { value: "srgb", label: "sRGB" }]}
    onChange={(value) => onChange({ ...image, color: value === "srgb" ? "srgb" : "preserve" })}
    {portal} appearance="video" />
  {#if target !== "tiff"}
    <label class="preset-checkbox"><input type="checkbox" checked={image.keepExif}
      onchange={(event) => onChange({ ...image, keepExif: event.currentTarget.checked, stripLocation: image.stripLocation ?? true })} />{t(language, "preset.exif")}</label>
    {#if image.keepExif}
      <label class="preset-checkbox"><input type="checkbox" checked={image.stripLocation ?? true}
        onchange={(event) => onChange({ ...image, stripLocation: event.currentTarget.checked })} />{t(language, "preset.stripLocation")}</label>
    {/if}
  {/if}
{:else if settings.kind === "pdf"}
  {@const pdf = settings}
  <div class="pdf-confidence">
    {@render numberChoice(t(language, "preset.confidence"), pdf.minConfidence ?? 0, [0, 60, 75, 85, 95],
      (value) => value ? `${value} %` : t(language, "preset.allText"),
      (minConfidence) => onChange({ ...pdf, minConfidence }))}
  </div>
{/if}

<style>
  label { display: grid; align-content: start; gap: 7px; color: var(--fg); font-size: .82rem; font-weight: 650; min-width: 0; }
  input[type="number"] { width: 100%; min-height: 44px; padding: 8px 12px; border: 1px solid var(--control-border);
    border-radius: 12px; color: var(--fg); background: var(--surface); font: inherit; }
  .preset-checkbox { grid-column: 1 / -1; display: flex; align-items: center; gap: 9px; min-height: 34px; }
  .preset-checkbox input { accent-color: var(--accent); width: 16px; height: 16px; }
  .pdf-confidence { grid-column: 1 / -1; }
</style>
