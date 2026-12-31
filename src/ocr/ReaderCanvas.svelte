<script lang="ts">
  import { onMount } from "svelte";
  import Plus from "@lucide/svelte/icons/plus";
  import Minus from "@lucide/svelte/icons/minus";
  import RotateCcw from "@lucide/svelte/icons/rotate-ccw";
  import Maximize from "@lucide/svelte/icons/maximize";
  import Hand from "@lucide/svelte/icons/hand";
  import TextCursor from "@lucide/svelte/icons/text-cursor";
  import { loadPreview } from "./previewQueue";
  import { type OcrDocumentResultV1 } from "../lib/api";
  import { t, type LanguageCode } from "../i18n";
  let {
    result,
    path,
    mode,
    language,
  }: {
    result: OcrDocumentResultV1;
    path: string;
    mode: "original" | "text";
    language: LanguageCode;
  } = $props();
  let zoom = $state(1),
    rotation = $state(0),
    panX = $state(0),
    panY = $state(0),
    hand = $state(false);
  let viewport: HTMLElement;
  let dimensions = $state<{ width: number; height: number } | null>(null);
  let source = $state(""),
    loading = $state(true),
    failed = $state(false),
    selectionAligned = $state(false);
  let current = $derived(result.pages[0]);
  let rotated = $derived(Math.abs(rotation % 180) === 90);
  let pageWidth = $derived(
      rotated
        ? (dimensions?.height ?? current.height)
        : (dimensions?.width ?? current.width),
    ),
    pageHeight = $derived(
      rotated
        ? (dimensions?.width ?? current.width)
        : (dimensions?.height ?? current.height),
    );
  let hasGeometry = $derived(
    selectionAligned &&
      (current.coordinateSpace === "source" || !!current.selectionPreview) &&
      current.blocks.length > 0 &&
      current.blocks.every(
        (b) => b.boundingBox.width > 0 && b.boundingBox.height > 0,
      ),
  );
  $effect(() => {
    let disposed = false;
    loading = true;
    failed = false;
    source = "";
    dimensions = null;
    selectionAligned = false;
    const load = loadPreview(
      path,
      1,
      () => disposed,
      false,
      current.selectionPreview,
    );
    void load
      .then((value) => {
        if (disposed || !value) return;
        source = value.image;
        selectionAligned = value.selectionAligned;
        dimensions = value;
        requestAnimationFrame(fit);
      })
      .catch(() => {
        if (!disposed) failed = true;
      })
      .finally(() => {
        if (!disposed) loading = false;
      });
    return () => {
      disposed = true;
    };
  });
  function fit() {
    if (!viewport) return;
    zoom = Math.min(
      4,
      (viewport.clientWidth - 80) / Math.max(1, pageWidth),
      (viewport.clientHeight - 100) / Math.max(1, pageHeight),
    );
    zoom = Math.max(0.05, zoom);
    panX = 0;
    panY = 0;
  }
  onMount(() => {
    fit();
    const observer = new ResizeObserver(() => fit());
    observer.observe(viewport);
    return () => observer.disconnect();
  });
  function changeZoom(value: number) {
    if (Number.isFinite(value)) zoom = Math.max(0.05, Math.min(8, value));
  }
  let drag: { x: number; y: number; left: number; top: number } | null = null;
  function down(e: PointerEvent) {
    if (mode !== "original" || !hand || e.button !== 0) return;
    drag = { x: e.clientX, y: e.clientY, left: panX, top: panY };
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    e.preventDefault();
  }
  function move(e: PointerEvent) {
    if (drag) {
      panX = drag.left + e.clientX - drag.x;
      panY = drag.top + e.clientY - drag.y;
    }
  }
  function wheel(e: WheelEvent) {
    if (mode !== "original") return;
    e.preventDefault();
    if (!e.ctrlKey && !e.metaKey) {
      panX -= e.deltaX;
      panY -= e.deltaY;
      return;
    }
    const old = zoom;
    changeZoom(zoom * Math.exp(-e.deltaY * 0.002));
    {
      const rect = viewport.getBoundingClientRect(),
        x = e.clientX - rect.left - rect.width / 2,
        y = e.clientY - rect.top - rect.height / 2;
      panX = x - ((x - panX) * zoom) / old;
      panY = y - ((y - panY) * zoom) / old;
    }
  }
  function keys(e: KeyboardEvent) {
    if ((e.target as HTMLElement).matches("input,textarea,button")) return;
    if (e.key === "0") {
      fit();
      e.preventDefault();
    }
    if (mode === "original" && e.key.toLowerCase() === "h") hand = true;
    if (mode === "original" && e.key.toLowerCase() === "v") hand = false;
  }
</script>

<svelte:window onkeydown={keys} />
<div class="reader-body">
  <section class="reader-stage" aria-label={t(language, "reader.original")}>
    <div class="reader-toolbar">
      {#if mode === "original"}
        <div class="reader-tool-group">
          <button
            class:active={!hand}
            aria-label={t(language, "reader.select")}
            title={t(language, "reader.select")}
            onclick={() => (hand = false)}><TextCursor size={18} /></button
          ><button
            class:active={hand}
            aria-label={t(language, "reader.hand")}
            title={t(language, "reader.hand")}
            onclick={() => (hand = true)}><Hand size={18} /></button
          >
        </div>
        <div class="reader-tool-group">
          <button aria-label="−" onclick={() => changeZoom(zoom / 1.2)}
            ><Minus size={18} /></button
          >
          <label
            ><input
              aria-label={t(language, "reader.zoom")}
              type="number"
              min="5"
              max="800"
              value={Math.round(zoom * 100)}
              onkeydown={(e) => {
                if (e.key === "Enter") e.currentTarget.blur();
              }}
              onchange={(e) => changeZoom(+e.currentTarget.value / 100)}
            />%</label
          >
          <button aria-label="+" onclick={() => changeZoom(zoom * 1.2)}
            ><Plus size={18} /></button
          >
        </div>
        <div class="reader-tool-group">
          <button
            title={t(language, "reader.center")}
            aria-label={t(language, "reader.center")}
            onclick={fit}><Maximize size={18} /></button
          >
          <button
            title={t(language, "reader.rotate")}
            aria-label={t(language, "reader.rotate")}
            onclick={() => {
              rotation -= 90;
              requestAnimationFrame(fit);
            }}><RotateCcw size={18} /></button
          >
        </div>
      {/if}
    </div>
    <!-- Pointer actions augment an accessible scrollable document, not a substitute for text controls. -->
    <!-- svelte-ignore a11y_no_noninteractive_tabindex (The scrollable reading region must be keyboard reachable.) -->
    <div
      class="reader-viewport"
      class:free={mode === "original"}
      class:hand
      bind:this={viewport}
      role="region"
      aria-label={t(language, "ocr.result")}
      tabindex="0"
      onpointerdown={down}
      onpointermove={move}
      onpointerup={() => (drag = null)}
      onpointercancel={() => (drag = null)}
      onwheel={wheel}
    >
      {#if mode === "text"}<article class="reader-text">
          <pre dir="auto">{current.text}</pre>
          {#if current.warnings.length}<ul class="reader-warnings">
              {#each current.warnings as warning}<li>
                  {warning.message}
                </li>{/each}
            </ul>{/if}{#if !current.text}<p>{t(language, "ocr.empty")}</p>{/if}
        </article>
      {:else if failed}<p class="reader-fallback" role="alert">
          {t(language, "reader.previewError")}
        </p>
      {:else if loading}<p class="reader-fallback" role="status">
          {t(language, "common.loading")}
        </p>
      {:else}<div
          class="reader-paper free-paper"
          style:width={`${pageWidth * zoom}px`}
          style:height={`${pageHeight * zoom}px`}
          style:transform={`translate(calc(-50% + ${panX}px), calc(-50% + ${panY}px))`}
        >
          <svg
            role="img"
            aria-label={t(language, "reader.original")}
            width={pageWidth * zoom}
            height={pageHeight * zoom}
            viewBox={`0 0 ${pageWidth} ${pageHeight}`}
          >
            <g
              transform={`translate(${pageWidth / 2} ${pageHeight / 2}) rotate(${rotation}) translate(${-(dimensions?.width ?? current.width) / 2} ${-(dimensions?.height ?? current.height) / 2})`}
            >
              <image
                href={source}
                width={dimensions?.width ?? current.width}
                height={dimensions?.height ?? current.height}
                preserveAspectRatio="none"
              />
              {#if hasGeometry && !hand}<text
                  transform={`scale(${(dimensions?.width ?? current.width) / current.width} ${(dimensions?.height ?? current.height) / current.height})`}
                  class="reader-text-overlay"
                  >{#each current.blocks as block}<tspan
                      x={block.boundingBox.x}
                      y={block.boundingBox.y + block.boundingBox.height * 0.85}
                      font-size={block.boundingBox.height * 0.88}
                      textLength={block.boundingBox.width}
                      lengthAdjust="spacingAndGlyphs">{block.text}</tspan
                    >{/each}</text
                >{/if}
            </g>
          </svg>
        </div>{/if}
    </div>
    {#if mode === "original" && source && !loading && !failed && current.text && !hasGeometry}<span class="reader-geometry-note"
        >{t(language, "reader.alignment")}</span
      >{/if}
  </section>
</div>
