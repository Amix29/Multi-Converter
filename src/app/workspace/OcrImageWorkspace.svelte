<script lang="ts">
  import Plus from "@lucide/svelte/icons/plus";
  import ScanText from "@lucide/svelte/icons/scan-text";
  import WorkspaceFile from "./WorkspaceFile.svelte";
  import { t, type LanguageCode } from "../../i18n";
  import type { FileItem } from "../types";
  let {
    file,
    language,
    onAdd,
    onRemove,
    onStart,
  }: {
    file: FileItem;
    language: LanguageCode;
    onAdd(): void;
    onRemove(id: string): void;
    onStart(): void;
  } = $props();
</script>

<section class="goal-workspace" aria-labelledby="ocr-workspace-title">
  <header class="workspace-heading">
    <h2 id="ocr-workspace-title">{t(language, "goal.ocr")}</h2>
    <button class="ghost-button" onclick={onAdd}
      ><Plus size={18} />{t(language, "workspace.add")}</button
    >
  </header>
  <WorkspaceFile
    {file}
    {language}
    direct
    goal="ocr"
    quality="balanced"
    {onRemove}
    onFormat={() => {}}
    onQuality={() => {}}
    onMediaMode={() => {}}
  />
  <footer class="workspace-actions">
    <button class="primary-button" onclick={onStart}
      ><ScanText size={18} />{t(language, "goal.ocr")}</button
    >
  </footer>
</section>
