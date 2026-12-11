<script lang="ts">
  import { tick } from "svelte";
  import ArrowRight from "@lucide/svelte/icons/arrow-right";
  import CircleAlert from "@lucide/svelte/icons/circle-alert";
  import LoaderCircle from "@lucide/svelte/icons/loader-circle";
  import SlidersHorizontal from "@lucide/svelte/icons/sliders-horizontal";
  import X from "@lucide/svelte/icons/x";
  import ModalSurface from "../../components/ModalSurface.svelte";
  import { t, type LanguageCode } from "../../i18n";
  import { api } from "../../lib/api";
  import type { ExportSettings } from "../../lib/api/exportSettings";
  import ChoiceSelect from "../components/ChoiceSelect.svelte";
  import type { FileItem } from "../types";
  import ExportPresetFields from "./ExportPresetFields.svelte";
  import type { Objective } from "./objectives";
  import PresetEditor from "./PresetEditor.svelte";
  import PresetToolbar from "./PresetToolbar.svelte";
  import { builtInPresets, defaultExport, exportSummary, loadExportPresets, MAX_PRESETS, presetTargets, writeExportPresets } from "./exportPresets";

  let { files, kind, language, goal, onClose, onApply }: {
    files: FileItem[]; kind: ExportSettings["kind"]; language: LanguageCode; goal: Objective;
    onClose(): void; onApply(ids: string[], target: string, settings?: ExportSettings): void;
  } = $props();
  const targetsFor = () => [...new Map(files.flatMap((file) => presetTargets(file, goal, kind))
    .map((option) => [option.format, option])).values()];
  const targets = $derived(targetsFor());
  const title = $derived(t(language, kind === "audio" ? "preset.audio" : kind === "image" ? "preset.image" : "preset.pdf"));
  const formatTitle = $derived(t(language, "preset.format"));
  const initialTarget = () => targetsFor().find((option) => option.format === files[0]?.selectedFormat)?.format ?? targetsFor()[0]?.format ?? "";
  const initialSettings = () => files.length === 1 && files[0]?.exportSettings?.kind === kind
    ? $state.snapshot(files[0].exportSettings) : defaultExport(kind, initialTarget());
  let target = $state(initialTarget());
  let settings = $state(initialSettings());
  let portal = $state<HTMLElement>();
  let heading = $state<HTMLElement>();
  let nameInput = $state<HTMLInputElement>();
  let actionTrigger = $state<HTMLButtonElement | null>(null);
  let saveTrigger = $state<HTMLButtonElement>();
  let reviewDeleteButton = $state<HTMLButtonElement>();
  let preset = $state("");
  let saved = $state(loadExportPresets());
  let action = $state<"save" | "rename" | "delete" | null>(null);
  let name = $state("");
  let checking = $state(false);
  let failure = $state("");
  let generation = 0;
  const compatible = $derived(files.filter((file) => presetTargets(file, goal, kind).some((option) => option.format === target)));
  const active = $derived(saved.find((item) => item.settings.kind === kind && preset === `saved:${item.name}`));
  const duplicate = $derived(saved.some((item) => item.settings.kind === kind && item.name === name.trim()
    && (action !== "rename" || item !== active)));
  const limit = $derived(saved.length >= MAX_PRESETS && action === "save");
  const options = $derived([
    { value: "", label: t(language, "video.custom") },
    ...builtInPresets.filter((item) => item.settings.kind === kind && targets.some((option) => option.format === item.target))
      .map((item) => ({ value: item.key, label: t(language, item.key), group: t(language, "preset.builtIn"),
        description: kind === "pdf" ? undefined : exportSummary(item.settings, item.target, language) })),
    ...saved.filter((item) => item.settings.kind === kind && targets.some((option) => option.format === item.target))
      .map((item) => ({ value: `saved:${item.name}`, label: item.name, group: t(language, "preset.personal"),
        description: exportSummary(item.settings, item.target, language) })),
  ]);

  function choose(value: string) {
    const builtIn = builtInPresets.find((item) => item.key === value);
    const personal = saved.find((item) => item.settings.kind === kind && `saved:${item.name}` === value);
    const chosen = builtIn ?? personal;
    if (chosen) {
      target = chosen.target;
      settings = { ...chosen.settings };
    }
    preset = value;
    failure = "";
    action = null;
  }

  function update(value: ExportSettings) {
    if (action !== "save") action = null;
    settings = value;
    preset = "";
    failure = "";
  }

  async function cancelAction() {
    const trigger = action === "save" ? saveTrigger : actionTrigger;
    action = null;
    await tick();
    trigger?.focus();
  }

  async function edit(mode: NonNullable<typeof action>) {
    if (action === mode) return cancelAction();
    action = mode;
    name = mode === "rename" ? active?.name ?? "" : "";
    failure = "";
    await tick();
    focusAction();
  }

  function focusAction() {
    if (action === "delete") reviewDeleteButton?.focus();
    else {
      nameInput?.focus();
      if (action === "rename") nameInput?.select();
    }
  }

  async function persist() {
    const current = active;
    const value = name.trim();
    if (checking || !action || (action === "delete" && !current)
      || (action !== "delete" && (!value || duplicate || limit))) return;
    const previous = action;
    const next = action === "delete" ? saved.filter((item) => item !== current)
      : action === "rename" ? saved.map((item) => item === current ? { ...item, name: value } : item)
      : [{ name: value, target, settings: $state.snapshot(settings) }, ...saved];
    try {
      writeExportPresets(next);
      preset = action === "delete" ? "" : `saved:${value}`;
      saved = next;
      action = null;
      await tick();
      (previous === "rename" ? actionTrigger : saveTrigger)?.focus();
    } catch (error) { failure = String(error); }
  }

  function close() {
    generation++;
    onClose();
  }

  async function apply(event: SubmitEvent) {
    event.preventDefault();
    if (checking || !compatible.length) return;
    const snapshot = $state.snapshot(settings);
    const run = ++generation;
    checking = true;
    failure = "";
    const batch = [...compatible];
    try {
      const failures: string[] = [];
      for (const file of batch) {
        if (run !== generation) return;
        try {
          await api.estimateOutputSize({ id: `size-${crypto.randomUUID()}`, inputPath: file.path, targetFormat: target,
            qualityProfile: "balanced", mediaMode: "convert", operation: file.operation,
            exportSettings: snapshot, validateOnly: true });
        } catch (error) {
          failures.push(`${file.name} — ${String(error)}`);
          if (failures.length >= 5) break;
        }
      }
      if (run !== generation) return;
      if (failures.length) failure = failures.join("\n");
      else { onApply(batch.map((file) => file.id), target, snapshot); close(); }
    } finally { if (run === generation) checking = false; }
  }
</script>

<ModalSurface open class="export-preset-dialog" overlayClass="ocr-backdrop" aria-labelledby="export-preset-title"
  initialFocus={() => heading ?? null} onEscape={() => action ? void cancelAction() : close()}>
  <header>
    <span class="preset-icon"><SlidersHorizontal size={22} aria-hidden="true" /></span>
    <div><h2 id="export-preset-title" tabindex="-1" bind:this={heading}>{title}</h2>
      <p title={files.length === 1 ? files[0].name : undefined}>
        {files.length === 1 ? files[0].name : t(language, "video.scope", { count: files.length })}
      </p>
    </div>
    <button class="icon-button" aria-label={t(language, "common.close")} onclick={close}><X size={18}/></button>
  </header>
  <form onsubmit={apply}>
    {#if portal}
      <fieldset disabled={checking}>
        <PresetToolbar {language} {portal} {options} value={preset} personal={Boolean(active)}
          disabled={checking} saving={action === "save"} bind:saveButton={saveTrigger} bind:actionsButton={actionTrigger}
          onChoose={choose} onAction={edit} onCloseAutoFocus={(event) => {
            if (action === "rename" || action === "delete") {
              event.preventDefault();
              focusAction();
            }
          }}>
          {#if action}
            <PresetEditor {language} {action} selectedName={active?.name} bind:name bind:input={nameInput}
              bind:cancelButton={reviewDeleteButton} disabled={checking} {duplicate}
              limit={limit ? MAX_PRESETS : undefined} onCancel={cancelAction} onConfirm={persist} />
          {/if}
        </PresetToolbar>
        <div class="preset-fields">
          {#if kind === "pdf"}
            <p class="pdf-description">{t(language, "preset.searchableDetail")}</p>
            <ExportPresetFields {settings} {target} {portal} {language} onChange={update} />
          {:else}
            <div class="preset-format">
              <ChoiceSelect label={formatTitle} value={target} {portal} appearance="video" disabled={checking}
                options={targets.map(({ format, label }) => ({ value: format, label }))}
                onChange={(value) => { target = value; update(defaultExport(kind, value)); }} />
            </div>
            <ExportPresetFields {settings} {target} {portal} {language} onChange={update} />
          {/if}
        </div>
      </fieldset>
    {/if}
    {#if compatible.length !== files.length}
      <p class="preset-feedback" role="status"><CircleAlert size={16}/>{t(language, "preset.compatible", { count: compatible.length, total: files.length })}</p>
    {/if}
    {#if failure}<p class="preset-feedback preset-error" role="alert">{failure}</p>{/if}
    <footer>
      {#if files.length === 1 && files[0].exportSettings}
        <button type="button" class="ghost-button" disabled={checking}
          onclick={() => { onApply([files[0].id], target); close(); }}>{t(language, "video.reset")}</button>
      {/if}
      <div>
        <button type="button" class="ghost-button" onclick={close}>{t(language, "common.cancel")}</button>
        <button type="submit" class="primary-button" disabled={checking || !compatible.length}>
          {t(language, checking ? "video.checking" : "video.apply")}
          {#if checking}<LoaderCircle size={16} class="preset-spinner" />{:else}<ArrowRight size={16}/>{/if}
        </button>
      </div>
    </footer>
  </form>
  <div bind:this={portal}></div>
</ModalSurface>

<style>
  :global(.export-preset-dialog) { width: min(660px, calc(100vw - 24px)); max-height: calc(100dvh - 28px);
    overflow: auto; padding: 18px 22px 14px; border-radius: 22px; background: var(--surface);
    border: 1px solid var(--border); color: var(--fg); box-shadow: var(--vlm-edge-paper), var(--vlm-shadow-overlay); }
  header { display: grid; grid-template-columns: auto minmax(0, 1fr) auto; align-items: center; gap: 12px; margin-bottom: 14px; }
  header h2 { margin: 0; font: 850 1.28rem/1.2 var(--font-display); letter-spacing: -.025em; }
  header p { margin: 4px 0 0; color: var(--muted); font-size: .86rem; overflow: hidden; white-space: nowrap; text-overflow: ellipsis; }
  .preset-icon { display: grid; place-items: center; width: 44px; height: 44px; border-radius: 13px;
    background: var(--accent-soft); color: var(--accent-strong); }
  fieldset { display: grid; gap: 12px; margin: 0; padding: 0; min-width: 0; border: 0; }
  .preset-fields { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 14px; padding: 14px;
    background: var(--bg); border: 1px solid var(--border); border-radius: 14px; }
  .preset-format, .pdf-description { grid-column: 1/-1; }
  .pdf-description { margin: 0; line-height: 1.5; }
  .preset-feedback { display: flex; gap: 8px; align-items: center; font-size: .85rem; margin: 12px 0 0; }
  .preset-error { white-space: pre-line; color: var(--accent-strong); }
  footer, footer > div { display: flex; align-items: center; flex-wrap: wrap; gap: 8px; }
  footer { margin-top: 16px; padding-top: 12px; border-top: 1px solid var(--border); }
  footer > div { margin-left: auto; }
  footer :global(.primary-button), footer :global(.ghost-button) {
    display: inline-flex; align-items: center; justify-content: center; gap: 8px; width: auto; white-space: nowrap;
  }
  footer > div :global(svg) { flex-shrink: 0; }
  :global(.preset-spinner) { animation: preset-spin .8s linear infinite; }
  @keyframes preset-spin { to { transform: rotate(360deg); } }
  @media (prefers-reduced-motion: reduce) { :global(.preset-spinner) { animation: none; } }
  @media (max-width: 420px) { :global(.export-preset-dialog) { padding: 14px; } .preset-fields { gap: 10px; padding: 10px; } }
</style>
