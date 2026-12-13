<script lang="ts">
  import Image from "@lucide/svelte/icons/image";
  import { t, type LanguageCode } from "../../i18n";
  import type { FileItem } from "../types";
  import { loadSourcePreview } from "./workspaceServices";
  let { file, language }: { file: FileItem; language: LanguageCode } = $props();
  let image = $state("");
  let loading = $state(true);
  $effect(() => {
    const path = file.path;
    void file.modifiedAt;
    image = "";
    loading = true;
    let stale = false;
    void loadSourcePreview(path, () => stale)
      .then((result) => {
        if (!stale && result) image = result.image;
      })
      .catch(() => {})
      .finally(() => {
        if (!stale) loading = false;
      });
    return () => {
      stale = true;
    };
  });
</script>

<div class="source-preview" aria-busy={loading}>
  {#if image}<img
      src={image}
      alt={file.name}
      draggable="false"
      onerror={() => (image = "")}
    />
  {:else}<div class="source-preview-fallback">
      <Image size={36} strokeWidth={1.5} aria-hidden="true" />
      <span role="status"
        >{t(
          language,
          loading ? "preview.loading" : "preview.unavailable",
        )}</span
      >
    </div>{/if}
</div>
