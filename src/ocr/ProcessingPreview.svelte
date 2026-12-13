<script lang="ts">
  import FileImage from "@lucide/svelte/icons/file-image";
  import FileText from "@lucide/svelte/icons/file-text";
  import { t, type LanguageCode } from "../i18n";
  import type { FileItem } from "../app/types";
  import { loadSourcePreview } from "../app/workspace/workspaceServices";
  import { loadPreview } from "./previewQueue";
  let { file, page = 1, language }: { file: FileItem; page?: number; language: LanguageCode } = $props();
  let image = $state("");
  let loading = $state(true);
  let pdf = $derived(/\.pdf$/i.test(file.path));
  $effect(() => {
    const path = file.path;
    const pageNumber = pdf ? page : 1;
    image = "";
    loading = true;
    let stale = false;
    const request = pdf
      ? loadPreview(path, pageNumber, () => stale, true)
      : loadSourcePreview(path, () => stale);
    void request.then(value => { if (!stale && value) image = value.image; })
      .catch(() => {})
      .finally(() => { if (!stale) loading = false; });
    return () => { stale = true; };
  });
</script>

<div class="ocr-processing-preview" class:pdf aria-busy={loading}>
  {#if image}
    <img src={image} alt={file.name} draggable="false" onerror={() => (image = "")} />
  {:else}
    <div class="ocr-processing-placeholder">
      {#if pdf}<FileText size={48} strokeWidth={1.25} />{:else}<FileImage size={48} strokeWidth={1.25} />{/if}
      <span>{t(language, loading ? "preview.loading" : "preview.unavailable")}</span>
    </div>
  {/if}
</div>
