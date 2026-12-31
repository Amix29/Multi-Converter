<script lang="ts">
  import { onMount, tick, untrack } from "svelte";
  import Plus from "@lucide/svelte/icons/plus";
  import Minus from "@lucide/svelte/icons/minus";
  import RotateCcw from "@lucide/svelte/icons/rotate-ccw";
  import Maximize from "@lucide/svelte/icons/maximize";
  import { t, type LanguageCode } from "../i18n";
  import type { OcrDocumentResultV1 } from "../lib/api";
  import DocumentPage from "./DocumentPage.svelte";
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
  let viewport: HTMLElement = $state()!,
    rail: HTMLElement = $state()!;
  let page = $state(1),
    zoom = $state(1),
    rotation = $state(0),
    widthFit = $state(false);
  let size = $state({ width: 600, height: 800 }),
    fitMode = $state(true);
  let current = $derived(result.pages[page - 1]);
  let rotated = $derived(Math.abs(rotation % 180) === 90);
  let navigation = 0;
  let navigating = false;
  function fit() {
    const width = rotated ? current.height : current.width,
      height = rotated ? current.width : current.height;
    zoom = Math.max(
      0.05,
      Math.min(
        8,
        (size.width - 100) / Math.max(1, width),
        widthFit ? Infinity : (size.height - 32) / Math.max(1, height),
      ),
    );
    fitMode = true;
  }
  function go(value: number) {
    page = Math.max(1, Math.min(result.pages.length, Math.round(value) || 1));
    const target = page;
    const revision = ++navigation;
    navigating = true;
    void tick().then(() => {
      viewport
        .querySelector(`[data-page="${target}"]`)
        ?.scrollIntoView({ block: "start" });
      requestAnimationFrame(() =>
        requestAnimationFrame(() => {
          if (revision === navigation) navigating = false;
        }),
      );
    });
  }
  function changeZoom(value: number) {
    if (!Number.isFinite(value)) return;
    fitMode = false;
    zoom = Math.max(0.05, Math.min(8, value));
    go(page);
  }
  function scroll() {
    if (navigating) return;
    const top =
      viewport.getBoundingClientRect().top +
      Math.min(120, viewport.clientHeight * 0.25);
    const active = Array.from(
      viewport.querySelectorAll<HTMLElement>("[data-page]"),
    ).find((node) => {
      const r = node.getBoundingClientRect();
      return r.top <= top && r.bottom > top;
    });
    if (active) page = Number(active.dataset.page);
  }
  function wheel(event: WheelEvent) {
    if (event.ctrlKey || event.metaKey) {
      event.preventDefault();
      changeZoom(zoom * Math.exp(-event.deltaY * 0.002));
    }
  }
  onMount(() => {
    const observer = new ResizeObserver(() => {
      size = { width: viewport.clientWidth, height: viewport.clientHeight };
      if (fitMode) fit();
    });
    observer.observe(viewport);
    return () => observer.disconnect();
  });
  $effect(() => {
    const value = page;
    if (rail)
      rail
        .querySelector(`[data-thumb="${value}"]`)
        ?.scrollIntoView({ block: "nearest" });
  });
  $effect.pre(() => {
    void mode;
    const target = untrack(() => page);
    navigating = true;
    void tick().then(() => go(target));
  });
</script>

<div class="reader-body pdf">
  <aside
    class="reader-pages"
    bind:this={rail}
    aria-label={t(language, "reader.page")}
  >
    {#each result.pages as item}
      <button
        class:active={page === item.pageNumber}
        data-thumb={item.pageNumber}
        aria-label={`${t(language, "reader.page")} ${item.pageNumber}`}
        aria-current={page === item.pageNumber ? "page" : undefined}
        onclick={() => go(item.pageNumber)}
      >
        {#if rail}<DocumentPage
            page={item}
            {path}
            root={rail}
            {language}
            thumbnail
          />{/if}<b>{item.pageNumber}</b>
      </button>
    {/each}
  </aside>
  <section class="reader-stage" aria-label={t(language, "reader.original")}>
    <div class="reader-toolbar">
      <label
        >{t(language, "reader.page")}
        <input
          aria-label={t(language, "reader.page")}
          type="number"
          min="1"
          max={result.pages.length}
          value={page}
          onkeydown={(e) => {
            if (e.key === "Enter") e.currentTarget.blur();
          }}
          onchange={(e) => go(+e.currentTarget.value)}
        />/{result.pages.length}</label
      >
      {#if mode === "original"}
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
            aria-label={t(
              language,
              widthFit ? "reader.fitPage" : "reader.fitWidth",
            )}
            title={t(language, widthFit ? "reader.fitPage" : "reader.fitWidth")}
            onclick={() => {
              widthFit = !widthFit;
              fit();
              go(page);
            }}><Maximize size={18} /></button
          >
          <button
            aria-label={t(language, "reader.rotate")}
            title={t(language, "reader.rotate")}
            onclick={() => {
              rotation -= 90;
              void tick().then(() => {
                fit();
                go(page);
              });
            }}><RotateCcw size={18} /></button
          >
        </div>
      {/if}
    </div>
    <!-- svelte-ignore a11y_no_noninteractive_tabindex (Keyboard access to the scrolling document.) -->
    <div
      class="reader-viewport pdf-continuous"
      bind:this={viewport}
      role="region"
      aria-label={t(language, "ocr.result")}
      tabindex="0"
      onscroll={scroll}
      onwheel={wheel}
    >
      {#each result.pages as item}
        <div class="pdf-page-slot" data-page={item.pageNumber}>
          {#if mode === "text"}<article class="reader-text">
              <pre dir="auto">{item.text}</pre>
              {#if !item.text}<p>{t(language, "ocr.empty")}</p>{/if}
            </article>
          {:else if viewport}<DocumentPage
              page={item}
              {path}
              root={viewport}
              {zoom}
              {rotation}
              {language}
            />{/if}
        </div>
      {/each}
    </div>
  </section>
</div>
