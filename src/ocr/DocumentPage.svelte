<script lang="ts">
  import { onMount } from "svelte";
  import { loadPreview } from "./previewQueue";
  import type { OcrPageResultV1, OcrTextBlockV1 } from "../lib/api";
  import { t, type LanguageCode } from "../i18n";
  let {
    page,
    path,
    root,
    zoom = 1,
    rotation = 0,
    thumbnail = false,
    language,
  }: {
    page: OcrPageResultV1;
    path: string;
    root: HTMLElement;
    zoom?: number;
    rotation?: number;
    thumbnail?: boolean;
    language: LanguageCode;
  } = $props();
  let node: HTMLElement;
  let visible = $state(false),
    failed = $state(false);
  let preview = $state<{
    image: string;
    width: number;
    height: number;
    blocks?: OcrTextBlockV1[];
    selectionAligned: boolean;
  } | null>(null);
  let rotated = $derived(Math.abs(rotation % 180) === 90);
  let width = $derived(page.width),
    height = $derived(page.height);
  let w = $derived(rotated ? height : width),
    h = $derived(rotated ? width : height);
  onMount(() => {
    const observer = new IntersectionObserver(
      (entries) => (visible = entries[0].isIntersecting),
      { root, rootMargin: thumbnail ? "160px" : "400px" },
    );
    observer.observe(node);
    return () => observer.disconnect();
  });
  $effect(() => {
    if (!visible) {
      preview = null;
      return;
    }
    let stale = false;
    failed = false;
    void loadPreview(
      path,
      page.pageNumber,
      () => stale,
      thumbnail,
      page.selectionPreview,
    )
      .then((value) => {
        if (!stale && value) preview = value;
      })
      .catch(() => {
        if (!stale) failed = true;
      });
    return () => {
      stale = true;
    };
  });
</script>

<div
  bind:this={node}
  class:reader-thumbnail={thumbnail}
  class:reader-paper={!thumbnail}
  style:width={thumbnail ? undefined : `${w * zoom}px`}
  style:height={thumbnail ? undefined : `${h * zoom}px`}
>
  {#if preview}
    <svg
      role="img"
      aria-label={`${t(language, "reader.page")} ${page.pageNumber}`}
      width="100%"
      height="100%"
      viewBox={`0 0 ${w} ${h}`}
    >
      <g
        transform={`translate(${w / 2} ${h / 2}) rotate(${rotation}) translate(${-width / 2} ${-height / 2})`}
      >
        <image href={preview.image} {width} {height} />
        {#if !thumbnail && preview.blocks?.length}
          <g
            transform={`scale(${width / preview.width} ${height / preview.height})`}
            ><text class="reader-text-overlay"
              >{#each preview.blocks as block}<tspan
                  x={block.boundingBox.x}
                  y={block.boundingBox.y + block.boundingBox.height * 0.85}
                  font-size={block.boundingBox.height}
                  textLength={block.boundingBox.width}
                  lengthAdjust="spacingAndGlyphs">{block.text}</tspan
                >{/each}</text
            ></g
          >
        {:else if !thumbnail && preview.selectionAligned && (page.coordinateSpace === "source" || page.selectionPreview)}
          <text class="reader-text-overlay"
            >{#each page.blocks as block}<tspan
                x={block.boundingBox.x}
                y={block.boundingBox.y + block.boundingBox.height * 0.85}
                font-size={block.boundingBox.height * 0.88}
                textLength={block.boundingBox.width}
                lengthAdjust="spacingAndGlyphs">{block.text}</tspan
              >{/each}</text
          >
        {/if}
      </g>
    </svg>
  {:else if failed}<span class="reader-preview-status" role="alert"
      >{t(language, "reader.previewError")}</span
    >
  {:else}<span
      class="reader-preview-status"
      aria-label={t(language, "common.loading")}>···</span
    >{/if}
</div>
