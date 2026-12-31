
<script lang="ts">
  import { tick } from "svelte";
  import { Tabs } from "bits-ui";
  import Film from "@lucide/svelte/icons/film";
  import AudioLines from "@lucide/svelte/icons/audio-lines";
  import Tags from "@lucide/svelte/icons/tags";
  import ArrowRight from "@lucide/svelte/icons/arrow-right";
  import CircleAlert from "@lucide/svelte/icons/circle-alert";
  import LoaderCircle from "@lucide/svelte/icons/loader-circle";
  import ChoiceSelect from "../components/ChoiceSelect.svelte";
  import PresetEditor from "./PresetEditor.svelte";
  import PresetToolbar from "./PresetToolbar.svelte";
  import VideoSettingsFields from "./VideoSettingsFields.svelte";
  import X from "@lucide/svelte/icons/x";
  import SlidersHorizontal from "@lucide/svelte/icons/sliders-horizontal";
  import ModalSurface from "../../components/ModalSurface.svelte";
  import { languageDirection, t, type LanguageCode, type TranslationKey } from "../../i18n";
  import { api } from "../../lib/api";
  import type { VideoSettings } from "../../lib/api/video";
  import type { FileItem } from "../types";
  import { objectiveTargets, type Objective } from "./objectives";
  import { videoRateRange } from "../conversion/videoSizeLimit";
  import { codecLabels, defaultVideo, loadVideoPresets, MAX_VIDEO_PRESETS, portableVideo, retargetVideo, retargetVideoSize, standardPresets, updateVideoPresets, videoCodecs, withCodec } from "./videoSettings";

  let { files, language, goal, onClose, onApply }: {
    files: FileItem[];
    language: LanguageCode;
    goal: Objective;
    onClose(): void;
    onApply(ids: string[], target: string, settings?: VideoSettings): void;
  } = $props();

  function targetsFor(batch: FileItem[], objective: Objective) {
    const available = (file: FileItem) => objectiveTargets({
      ...file, videoSettings: file.videoSettings ?? defaultVideo("mp4"),
    }, objective);
    return available(batch[0]).filter((target) =>
      videoCodecs(target.format).length && batch.every((file) =>
        available(file).some((item) => item.format === target.format)));
  }

  let targets = $derived(targetsFor(files, goal));
  function initialTarget() {
    const supported = targetsFor(files, goal);
    const selected = files[0].selectedFormat;
    return supported.some((item) => item.format === selected)
      ? selected ?? supported[0].format
      : supported[0].format;
  }
  let target = $state(initialTarget());
  function initialVideoSettings() {
    const settings = files.length === 1 ? files[0].videoSettings : undefined;
    return settings ? $state.snapshot(settings) : defaultVideo(initialTarget());
  }
  let settings = $state<VideoSettings>(initialVideoSettings());
  const tabs = [{ id: "videoTab", icon: Film }, { id: "tracksTab", icon: AudioLines }, { id: "metadataTab", icon: Tags }] as const;
  let section = $state("videoTab");
  let portal = $state<HTMLElement>();
  let titleElement = $state<HTMLElement>();
  let presetInput = $state<HTMLInputElement>();
  let saveButton = $state<HTMLButtonElement>();
  let actionsButton = $state<HTMLButtonElement | null>(null);
  let reviewDeleteButton = $state<HTMLButtonElement>();
  let numberError = $state(false);
  let saved = $state(loadVideoPresets());
  let preset = $state("");
  let presetName = $state("");
  let presetAction = $state<"save" | "rename" | "delete" | null>(null);
  let checking = $state(false);
  let error = $state("");
  let run = 0;
  let audioTracks = $derived(files.length === 1
    ? files[0].videoInfo?.tracks.filter((item) => item.kind === "audio") ?? []
    : []);
  let languages = $derived([...new Set(files.flatMap((file) =>
    file.videoInfo?.tracks.filter((track) => track.kind === "audio").map((track) => track.language).filter(Boolean) ?? []))].sort());
  const label = (name: string) => t(language, ("video." + name) as TranslationKey);
  const title = $derived(label(files.length === 1 ? "title" : "batch"));
  const vp9HighDepth = $derived(files.every((file) => file.videoInfo?.vp9HighDepth !== false));
  const presetOptions = $derived([
    { value: "", label: label("custom") },
    ...standardPresets.filter((item) => targets.some((option) => option.format === item.target))
      .map((item) => ({ value: item.id, label: label(item.id), group: t(language, "preset.builtIn") })),
    ...saved.filter((item) => targets.some((option) => option.format === item.target) &&
      (vp9HighDepth || item.settings.codec !== "vp9" || item.settings.profile !== "2"))
      .map((item) => ({ value: "saved:" + item.name, label: item.name, group: t(language, "preset.personal"),
        description: `${item.target.toUpperCase()} · ${codecLabels[item.settings.codec]}` })),
  ]);
  const selectedPreset = $derived(saved.find((item) => "saved:" + item.name === preset));
  const duplicateName = $derived(saved.some(
    (item) => item.name === presetName.trim() && (presetAction !== "rename" || item.name !== selectedPreset?.name),
  ));
  const presetLimit = $derived(saved.length >= MAX_VIDEO_PRESETS);
  const valueRange = $derived(videoRateRange(files, settings));

  function clearStatus() {
    error = "";
    numberError = false;
  }

  function changeSettings(next: VideoSettings) {
    if (presetAction !== "save") presetAction = null;
    if (next.rate === "size" && settings.rate !== "size") {
      const [min, max] = videoRateRange(files, next);
      if (min <= max) next = { ...next, value: Math.max(min, next.value) };
    }
    settings = next;
    preset = "";
    clearStatus();
  }

  function changeTarget(value: string) {
    if (!value || value === target) return;
    const next = retargetVideoSize(settings, value) ?? retargetVideo(settings, value);
    if (!next) return;
    target = value;
    changeSettings(next);
  }

  function choosePreset(value: string) {
    presetAction = null;
    preset = value;
    clearStatus();
    const standard = standardPresets.find((item) => item.id === value);
    const custom = saved.find((item) => "saved:" + item.name === value);
    if (standard) {
      target = standard.target;
      settings = { ...withCodec(defaultVideo(target), standard.codec),
        profile: standard.profile, height: standard.height, value: standard.value,
        ...("audio" in standard ? { audio: standard.audio, timecode: standard.timecode } : {}) };
    } else if (custom) {
      target = custom.target;
      settings = $state.snapshot(custom.settings);
    }
  }

  async function save() {
    const name = presetName.trim();
    if (!name || duplicateName || presetLimit || settings.tracks !== null || !validRate()) return;
    clearStatus();
    const next = [{ name, target, settings: portableVideo($state.snapshot(settings)) }, ...saved];
    try {
      updateVideoPresets(next);
      saved = next;
      presetAction = null;
      preset = "saved:" + name;
      presetName = "";
      await tick();
      saveButton?.focus();
    } catch (reason) {
      error = String(reason);
    }
  }

  async function editPreset() {
    const current = selectedPreset;
    if (checking || !current || (presetAction !== "rename" && presetAction !== "delete")) return;
    const deleting = presetAction === "delete";
    const name = presetName.trim();
    if (!deleting && (!name || duplicateName)) return;
    const next = deleting
      ? saved.filter((item) => item.name !== current.name)
      : saved.map((item) => item.name === current.name ? { ...item, name } : item);
    try {
      updateVideoPresets(next);
      saved = next;
      preset = deleting ? "" : "saved:" + name;
      presetAction = null;
      await tick();
      if (deleting) (saveButton?.disabled ? titleElement : saveButton)?.focus();
      else actionsButton?.focus();
    } catch (reason) {
      error = String(reason);
    }
  }

  function close() {
    run++;
    onClose();
  }

  async function cancelPresetAction() {
    const trigger = presetAction === "save" ? saveButton : actionsButton;
    presetAction = null;
    await tick();
    trigger?.focus();
  }

  async function startPresetAction(action: "save" | "rename" | "delete") {
    if (presetAction === action) {
      await cancelPresetAction();
      return;
    }
    presetName = action === "rename" ? selectedPreset?.name ?? "" : "";
    presetAction = action;
    clearStatus();
    await tick();
    focusPresetAction();
  }

  function focusPresetAction() {
    if (presetAction === "delete") reviewDeleteButton?.focus();
    else {
      presetInput?.focus();
      if (presetAction === "rename") presetInput?.select();
    }
  }

  function submitPresetName() {
    if (checking) return;
    if (presetAction === "rename") void editPreset();
    else void save();
  }

  function validRate() {
    if (settings.rate === "intrinsic" || (Number.isInteger(settings.value) &&
      settings.value >= valueRange[0] && settings.value <= valueRange[1])) return true;
    section = "videoTab";
    numberError = true;
    return false;
  }

  async function apply(event: SubmitEvent) {
    event.preventDefault();
    if (checking || !validRate()) return;
    const snapshot = $state.snapshot(settings);
    const generation = ++run;
    checking = true;
    error = "";
    let current = "";
    try {
      for (const file of files) {
        current = file.name;
        await api.estimateOutputSize({
          id: "size-video-check-" + crypto.randomUUID(),
          inputPath: file.path, targetFormat: target, qualityProfile: "balanced",
          mediaMode: "convert", operation: file.operation, videoSettings: snapshot, validateOnly: true,
        });
        if (generation !== run) return;
      }
      onApply(files.map((file) => file.id), target, snapshot);
      close();
    } catch (reason) {
      if (generation === run)
        error = (files.length > 1 ? current + " — " : "") + (reason instanceof Error ? reason.message : String(reason));
    } finally {
      if (generation === run) checking = false;
    }
  }
</script>

<ModalSurface open class="video-settings-dialog" overlayClass="video-settings-backdrop"
  aria-labelledby="video-settings-title" initialFocus={() => titleElement ?? null}
  onEscape={() => presetAction ? void cancelPresetAction() : close()}>
  <header class="video-settings-header">
    <span class="video-heading-icon"><SlidersHorizontal size={22} aria-hidden="true" /></span>
    <div class="video-settings-heading">
      <h2 id="video-settings-title" tabindex="-1" bind:this={titleElement}>{title}</h2>
      <p title={files.length === 1 ? files[0].name : undefined}>
        {files.length === 1 ? files[0].name : t(language, "video.scope", { count: files.length })}
      </p>
    </div>
    <button class="icon-button" type="button" aria-label={t(language, "common.close")} onclick={close}><X size={18} /></button>
  </header>

  <form class="video-settings-form" onsubmit={apply} novalidate>
    {#if portal}
      <div class="video-preset-area">
        <PresetToolbar {language} {portal} value={preset} options={presetOptions} personal={Boolean(selectedPreset)}
          disabled={checking} saveDisabled={settings.tracks !== null} saving={presetAction === "save"}
          bind:saveButton bind:actionsButton onChoose={choosePreset} onAction={startPresetAction}
          onCloseAutoFocus={(event) => {
            if (presetAction === "rename" || presetAction === "delete") {
              event.preventDefault();
              focusPresetAction();
            }
          }}>
          {#if presetAction}
            <PresetEditor {language} action={presetAction} selectedName={selectedPreset?.name}
              bind:name={presetName} bind:input={presetInput} bind:cancelButton={reviewDeleteButton}
              disabled={checking || (presetAction === "save" && settings.tracks !== null)} duplicate={duplicateName}
              limit={presetAction === "save" && presetLimit ? MAX_VIDEO_PRESETS : undefined}
              onCancel={cancelPresetAction} onConfirm={presetAction === "delete" ? editPreset : submitPresetName} />
          {/if}
        </PresetToolbar>
      </div>
    {/if}

    <Tabs.Root bind:value={section} dir={languageDirection(language)} disabled={checking} loop class="video-tabs">
      <Tabs.List class="video-tab-list" aria-label={title}>
        {#each tabs as item (item.id)}
          <Tabs.Trigger value={item.id}>
            <item.icon size={16} aria-hidden="true" /><span>{label(item.id)}</span>
          </Tabs.Trigger>
        {/each}
      </Tabs.List>
      <div class="video-settings-scroll">
        <fieldset disabled={checking} class="video-settings-controls">
          {#if portal}
            {#each tabs as item (item.id)}
              <Tabs.Content value={item.id} class="video-tab-panel" tabindex={-1}>
                {#if section === item.id}
                  <VideoSettingsFields range={valueRange} {vp9HighDepth} {language} {target} {settings} {targets} {audioTracks} {languages}
                    hdr={files.some((file) => file.videoInfo?.hdr)} {portal} disabled={checking} {section} {numberError}
                    onTarget={changeTarget} onChange={changeSettings} />
                {/if}
              </Tabs.Content>
            {/each}
          {/if}
        </fieldset>
      </div>
    </Tabs.Root>

    {#if error || numberError}
      <p class="video-setting-error" id="video-setting-error" role="alert">
        <CircleAlert size={18} aria-hidden="true" />
        <span>{#if numberError}{t(language, "video.invalidValue", { min: valueRange[0], max: valueRange[1] })}
          {:else}<strong>{label("invalid")}</strong> {error}{/if}</span>
      </p>
    {/if}
    <footer class="video-settings-footer">
      {#if files.length === 1 && files[0].videoSettings}
        <button class="video-reset" type="button" disabled={checking}
          onclick={() => { onApply([files[0].id], files[0].selectedFormat ?? target); close(); }}>{label("reset")}</button>
      {/if}
      <div class="video-footer-actions">
        <button class="ghost-button" type="button" onclick={close}>{t(language, "common.cancel")}</button>
        <button class="primary-button" type="submit" disabled={checking || !targets.length}>
          {label(checking ? "checking" : "apply")}
          {#if checking}<LoaderCircle class="video-spinner" size={16} aria-hidden="true" />
          {:else}<ArrowRight size={16} aria-hidden="true" />{/if}
        </button>
      </div>
    </footer>
  </form>
  <div bind:this={portal}></div>
</ModalSurface>

<style>
  :global(.video-settings-backdrop) {
    position: fixed;
    inset: 0;
    z-index: var(--vlm-z-overlay);
    display: grid;
    place-items: center;
    background: rgb(15 22 17 / .49);
    padding: 12px;
  }
  :global(.video-settings-dialog) {
    position: relative;
    display: flex;
    flex-direction: column;
    width: min(660px, calc(100vw - 24px));
    min-width: 0;
    max-height: min(800px, calc(100dvh - 24px));
    background: var(--surface);
    color: var(--fg);
    border: 1px solid var(--border);
    border-radius: 22px;
    box-shadow: var(--vlm-edge-paper), var(--vlm-shadow-overlay);
    animation: video-panel-in var(--vlm-motion-fast) var(--vlm-ease-standard);
  }
  .video-settings-header {
    display: flex;
    align-items: center;
    gap: 12px;
    flex: none;
    padding: 18px 22px 14px;
  }
  .video-heading-icon {
    display: grid;
    place-items: center;
    flex: none;
    width: 44px;
    height: 44px;
    border-radius: 13px;
    background: var(--accent-soft);
    color: var(--accent-strong);
  }
  .video-settings-heading { flex: 1; min-width: 0; }
  h2 { margin: 0; font: 850 1.28rem/1.2 var(--font-display); letter-spacing: -.025em; }
  .video-settings-heading p { margin: 4px 0 0; overflow: hidden; white-space: nowrap; text-overflow: ellipsis; color: var(--muted); font-size: .86rem; }
  .video-settings-form { display: flex; flex-direction: column; min-height: 0; }
  .video-preset-area { flex: none; padding: 0 22px 14px; }
  .video-settings-form :global(.video-tabs) { display: flex; flex-direction: column; min-height: 0; }
  .video-settings-form :global(.video-tab-list) {
    display: grid;
    grid-template-columns: repeat(3, minmax(0, 1fr));
    gap: 4px;
    flex: none;
    margin-inline: 22px;
    padding: 4px;
    border: 1px solid var(--border);
    border-radius: 13px;
    background: var(--bg);
  }
  .video-settings-form :global(.video-tab-list button) {
    display: flex; align-items: center; justify-content: center; gap: 7px;
    min-height: 39px; padding: 5px 3px; border-radius: 9px;
    color: var(--muted); background: transparent; font-size: .86rem; font-weight: 720; cursor: pointer;
  }
  .video-settings-form :global(.video-tab-list button:hover:not(:disabled)) { color: var(--fg); }
  .video-settings-form :global(.video-tab-list button[data-state="active"]) { color: var(--accent-strong); background: var(--surface); box-shadow: 0 1px 3px color-mix(in srgb, var(--fg) 20%, transparent); }
  .video-settings-scroll { min-height: 0; overflow: auto; overscroll-behavior: contain; }
  .video-settings-controls { min-width: 0; padding: 15px 22px 16px; margin: 0; border: 0; }
  .video-settings-controls :global(.video-tab-panel:not([hidden])) { display: grid; gap: 14px; }
  .video-settings-footer { display: flex; align-items: center; justify-content: space-between; flex-wrap: wrap; flex: none; gap: 12px; padding: 12px 22px; border-top: 1px solid var(--border); }
  .video-footer-actions { display: flex; gap: 8px; flex-wrap: wrap; margin-inline-start: auto; }
  .video-footer-actions button { width: auto; }
  .video-footer-actions .primary-button { display: inline-flex; align-items: center; justify-content: center; gap: 7px; }
  .video-footer-actions :global(.video-spinner) { animation: video-spin 850ms linear infinite; }
  .video-reset { color: var(--muted); background: transparent; border-radius: 6px; min-height: 40px; padding: 3px 4px; font-size: .83rem; cursor: pointer; }
  .video-reset:hover { color: var(--fg); text-decoration: underline; }
  .video-setting-error { display: flex; align-items: center; gap: 8px; padding: 9px 10px; margin: 0 22px 10px; border: 1px solid var(--border); border-radius: 10px; background: var(--bg); color: var(--danger, var(--fg)); font-size: .84rem; }
  .video-setting-error :global(svg) { flex-shrink: 0; }
  @keyframes video-panel-in { from { opacity: 0; transform: translateY(5px); } to { opacity: 1; transform: translateY(0); } }
  @keyframes video-spin { to { transform: rotate(360deg); } }
  @media (max-width: 470px) {
    .video-settings-header, .video-settings-controls, .video-settings-footer, .video-preset-area { padding-inline: 14px; }
    .video-settings-form :global(.video-tab-list), .video-setting-error { margin-inline: 14px; }
    .video-settings-form :global(.video-tab-list button) { font-size: .79rem; }
    .video-settings-form :global(.video-tab-list svg) { display: none; }
  }
  @media (prefers-reduced-motion: reduce) {
    :global(.video-settings-dialog), .video-footer-actions :global(.video-spinner) { animation: none; }
  }
</style>
