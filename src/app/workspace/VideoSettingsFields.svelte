<script lang="ts">
  import ChevronRight from "@lucide/svelte/icons/chevron-right";
  import { t, type LanguageCode, type TranslationKey } from "../../i18n";
  import type { VideoCodec, VideoRate, VideoSettings, VideoTrack } from "../../lib/api/video";
  import type { TargetFormat } from "../../lib/api";
  import ChoiceSelect from "../components/ChoiceSelect.svelte";
  import { codecLabels, profiles, rateRange, videoCodecs, videoRates, withCodec, withVideoRate } from "./videoSettings";

  let {
    vp9HighDepth, language, target, settings, targets, audioTracks, languages, hdr, portal, disabled, section, numberError, onTarget, onChange,
  }: {
    vp9HighDepth: boolean;
    language: LanguageCode;
    target: string;
    settings: VideoSettings;
    targets: TargetFormat[];
    audioTracks: VideoTrack[];
    languages: string[];
    hdr: boolean;
    portal: HTMLElement;
    disabled: boolean;
    section: string;
    numberError: boolean;
    onTarget(value: string): void;
    onChange(value: VideoSettings): void;
  } = $props();

  const availableProfiles = $derived(profiles[settings.codec].filter(([value]) =>
    settings.codec !== "vp9" || vp9HighDepth || value !== "2"));
  const label = (name: string) => t(language, ("video." + name) as TranslationKey);
  const codecDescriptions: Record<VideoCodec, TranslationKey> = {
    h264: "video.codecH264", hevc: "video.codecHevc", vp9: "video.codecVp9",
    av1: "video.codecAv1", prores: "video.codecProres", dnxhr: "video.codecDnxhr", ffv1: "video.codecFfv1",
  };
  const speeds = ["fast", "balanced", "slow"] as const;
  const levels = ["3.0", "3.1", "4.0", "4.1", "4.2", "5.0", "5.1", "5.2"];
  const frames = [["24000/1001", "23.976"], ["24", "24"], ["25", "25"], ["30000/1001", "29.97"],
    ["30", "30"], ["50", "50"], ["60000/1001", "59.94"], ["60", "60"]];
  let range = $derived(rateRange(settings.codec, settings.rate));
  let rates = $derived(videoRates(settings.codec));

  function update(patch: Partial<VideoSettings>) {
    onChange({ ...settings, ...patch });
  }

  function changeRate(value: VideoRate) {
    onChange(withVideoRate(settings, value));
  }

  function changeCodec(codec: VideoCodec) {
    const next = withCodec(settings, codec);
    onChange(settings.rate === "size" && videoRates(codec).includes("size")
      ? withVideoRate(next, "size", settings.value) : next);
  }

  function toggleTrack(index: number, checked: boolean) {
    const selected = settings.tracks ?? audioTracks.map((item) => item.index);
    const next = checked ? [...selected, index] : selected.filter((item) => item !== index);
    update({ tracks: next.length === audioTracks.length ? null : next, language: "" });
  }
</script>

{#snippet choice(name: string, value: string | number, options: { value: string; label: string; description?: string }[], select: (value: string) => void)}
  <ChoiceSelect label={name} value={String(value)} {options} onChange={select} appearance="video" {portal} {disabled} />
{/snippet}

{#snippet toggle(name: string, value: boolean, change: (checked: boolean) => void)}
  <label class="video-toggle">
    <span>{name}</span>
    <input type="checkbox" checked={value} onchange={(event) => change(event.currentTarget.checked)} />
  </label>
{/snippet}

{#if section === "videoTab"}
  <div class="video-setting-grid">
    {@render choice(t(language, "workspace.format"), target, targets.map(({ format, label }) => ({ value: format, label })), onTarget)}
    {@render choice(label("codec"), settings.codec, videoCodecs(target).map((value) => ({
      value, label: codecLabels[value], description: t(language, codecDescriptions[value]),
    })), (value) => changeCodec(value as VideoCodec))}
    {#if availableProfiles.length > 1 || settings.profile === "2"}
      {@render choice(label("profile"), settings.profile, availableProfiles.map(([value, label]) => ({ value, label })),
        (profile) => update({ profile }))}
    {/if}
    {#if rates.length > 1}
      {@render choice(label("speed"), settings.speed, speeds.map((value) => ({ value, label: label(value) })),
        (value) => update({ speed: value as VideoSettings["speed"] }))}
    {/if}
  </div>
  {#if rates.length > 1}
    <fieldset class="video-rate">
      <legend>{label("rateSection")}</legend>
      <div class="video-setting-grid">
        {@render choice(label("rate"), settings.rate, rates.map((value) => ({ value, label: label(value) })),
          (value) => changeRate(value as VideoRate))}
        <label class="video-number">
          <span>{label(settings.rate === "quality" ? "crf" : settings.rate)}</span>
          <span class="video-number-control">
            <input aria-invalid={numberError || undefined}
              aria-describedby={numberError ? "video-setting-error" : settings.rate === "bitrate" ? undefined : "video-rate-help"}
              type="number" min={range[0]} max={range[1]} required
              value={Number.isFinite(settings.value) ? settings.value : ""}
              oninput={(event) => update({ value: event.currentTarget.valueAsNumber })} />
            {#if settings.rate !== "quality"}<span>{settings.rate === "size" ? (language === "fr" ? "Mo" : "MB") : label("kbps")}</span>{/if}
          </span>
        </label>
      </div>
      {#if settings.rate !== "bitrate"}<p id="video-rate-help">{label(settings.rate === "size" ? "sizeHint" : "qualityHint")}</p>{/if}
    </fieldset>
  {/if}
  {#if settings.codec !== "ffv1"}
    <details class="video-details">
      <summary>
        <span><strong>{label("geometry")}</strong><small>{label("geometryHint")}</small></span>
        <ChevronRight size={17} aria-hidden="true" />
      </summary>
      <div class="video-setting-grid">
        {@render choice(label("height"), settings.height, [{ value: "0", label: label("source") },
          ...[360, 480, 540, 720, 1080, 1440, 2160].map((value) => ({ value: String(value), label: value + " px" }))],
          (value) => update({ height: Number(value) }))}
        {@render choice(label("frameRate"), settings.frameRate, [{ value: "", label: label("originalRate") },
          ...frames.map(([value, name]) => ({ value, label: name + " fps" }))], (frameRate) => update({ frameRate }))}
        {#if hdr}
          {@render choice(label("color"), settings.color,
            [{ value: "source", label: label("source") }, { value: "toneMap", label: label("toneMap") }],
            (value) => update({ color: value as VideoSettings["color"] }))}
        {/if}
        {#if settings.codec === "h264" && settings.rate !== "size"}
          {@render choice(label("level"), settings.level, [{ value: "", label: label("automatic") },
            ...levels.map((value) => ({ value, label: value }))], (level) => update({ level }))}
        {/if}
      </div>
    </details>
  {/if}
{:else if section === "tracksTab"}
  <div class="video-setting-grid">
    {@render choice(label("audio"), settings.audio, [
      { value: "encode", label: label("encode") + " · " + (target === "webm" ? "Opus" : "AAC") },
      ...(settings.rate === "size" ? [] : [{ value: "copy", label: label("copy") }]),
      { value: "none", label: label("none") },
    ], (value) => update({ audio: value as VideoSettings["audio"] }))}
    {#if settings.audio === "encode"}
      {@render choice(label("bitrate"), settings.audioKbps, [96, 128, 160, 192, 256, 320].map((value) => ({
        value: String(value), label: value + " " + label("kbps"),
      })), (value) => update({ audioKbps: Number(value) }))}
    {/if}
    {#if settings.audio !== "none" && languages.length}
      {@render choice(label("language"), settings.language, [{ value: "", label: label("all") },
        ...languages.map((value) => ({ value, label: value.toUpperCase() }))],
        (language) => update({ language, tracks: null }))}
    {/if}
  </div>
  {#if settings.audio !== "none" && !settings.language && audioTracks.length}
    <fieldset class="video-toggles">
      <legend>{label("tracks")}</legend>
      {#each audioTracks as track (track.index)}
        {@render toggle([track.title || "#" + track.index, track.language.toUpperCase(), track.codec.toUpperCase()].filter(Boolean).join(" · "),
          settings.tracks?.includes(track.index) ?? true, (checked) => toggleTrack(track.index, checked))}
      {/each}
    </fieldset>
  {/if}
  <div class="video-toggles">
    {@render toggle(label("subtitles"), settings.subtitles, (subtitles) => update({ subtitles }))}
  </div>
{:else}
  <div class="video-toggles">
    {@render toggle(label("metadata"), settings.metadata, (metadata) => update({ metadata }))}
    {@render toggle(label("chapters"), settings.chapters, (chapters) => update({ chapters }))}
    {#if ["mov", "mp4"].includes(target)}
      {@render toggle(label("timecode"), settings.timecode, (timecode) => update({ timecode }))}
    {/if}
  </div>
{/if}

<style>
  .video-setting-grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 14px 16px; }
  .video-rate { min-width: 0; margin: 0; padding: 10px 12px 12px; border: 1px solid var(--border); border-radius: 14px; background: var(--bg); }
  legend { color: var(--fg-2); padding-inline: 5px; font-size: .81rem; font-weight: 750; }
  .video-rate p { margin: 8px 0 0; color: var(--muted); font-size: .79rem; }
  .video-number { display: grid; gap: 8px; align-content: start; color: var(--fg-2); font: 750 13px/1.4 var(--font-body); }
  .video-number-control { display: flex; align-items: center; gap: 8px; padding: 0 10px; min-height: 44px; border: 1px solid var(--control-border); border-radius: 12px; background: var(--surface); }
  .video-number-control:focus-within { outline: 2px solid var(--focus); outline-offset: 3px; }
  .video-number-control input { min-width: 0; width: 100%; padding: 0; border: 0; outline: none; background: transparent; color: var(--fg); font-variant-numeric: tabular-nums; }
  .video-number-control > span { flex: none; font-weight: 550; color: var(--muted); }
  .video-details { border: 1px solid var(--border); border-radius: 14px; }
  .video-details summary { display: flex; align-items: center; justify-content: space-between; gap: 12px; padding: 10px 12px; border-radius: inherit; cursor: pointer; list-style: none; }
  .video-details summary::-webkit-details-marker { display: none; }
  .video-details summary:hover { background: var(--bg); }
  .video-details summary > span { display: grid; line-height: 1.35; }
  .video-details summary small { color: var(--muted); margin-top: 2px; }
  .video-details summary :global(svg) { flex-shrink: 0; color: var(--muted); transition: transform var(--motion-fast) ease; }
  .video-details[open] summary :global(svg) { transform: rotate(90deg); }
  .video-details .video-setting-grid { padding: 6px 12px 12px; }
  .video-toggles { display: grid; min-width: 0; margin: 0; padding: 0; border: 1px solid var(--border); border-radius: 14px; }
  .video-toggles legend { margin-inline-start: 8px; }
  .video-toggle { display: flex; justify-content: space-between; align-items: center; gap: 12px; min-height: 46px; padding: 8px 12px; cursor: pointer; }
  .video-toggle + .video-toggle { border-top: 1px solid var(--border); }
  .video-toggle span { min-width: 0; overflow-wrap: anywhere; }
  .video-toggle input { width: 17px; height: 17px; margin: 0; flex: none; accent-color: var(--accent-strong); }
  @media (max-width: 440px) { .video-setting-grid { grid-template-columns: minmax(0, 1fr); } }
  @media (prefers-reduced-motion: reduce) { .video-details summary :global(svg) { transition: none; } }
</style>
