<script lang="ts">
  import { Combobox } from "bits-ui";
  import Search from "@lucide/svelte/icons/search";
  import ChevronDown from "@lucide/svelte/icons/chevron-down";
  import Check from "@lucide/svelte/icons/check";
  import { t, type LanguageCode } from "../../i18n";
  let {
    value,
    options,
    language,
    onChange,
  }: {
    value: string;
    language: LanguageCode;
    options: { value: string; label: string; keywords?: string }[];
    onChange(value: string): void;
  } = $props();
  const id = $props.id();
  let open = $state(false),
    query = $state("");
  let control = $state<HTMLDivElement | null>(null);
  let input = $state<HTMLInputElement | null>(null);
  const normalize = (value: string) =>
    value
      .normalize("NFD")
      .replace(/\p{Diacritic}/gu, "")
      .toLowerCase()
      .trim()
      .replace(/^\./, "")
      .trim();
  let filtered = $derived(
    options.filter((option) =>
      normalize(
        `${option.label} ${option.value} ${option.keywords ?? ""}`,
      ).includes(normalize(query)),
    ),
  );
  let selectedLabel = $derived(
    options.find((option) => option.value === value)?.label ?? "",
  );
</script>

<div class="choice-select format-select">
  <label id={`${id}-label`} for={`${id}-input`} class="choice-label"
    >{t(language, "workspace.format")}</label
  >
  <Combobox.Root
    type="single"
    {value}
    onValueChange={onChange}
    bind:open
    items={options}
    inputValue={open ? undefined : selectedLabel}
    disabled={!options.length}
    allowDeselect={false}
    onOpenChange={(value) => {
      if (!value) query = "";
    }}
  >
    <div class="format-search-control" bind:this={control}>
      <button
        type="button"
        class="format-search-icon"
        aria-label={t(language, "format.search")}
        disabled={!options.length}
        onclick={() => {
          open = true;
          query = "";
          input?.focus();
          input?.select();
        }}><Search size={17} aria-hidden="true" /></button
      >
      <Combobox.Input
        id={`${id}-input`}
        bind:ref={input}
        aria-labelledby={`${id}-label`}
        defaultValue={selectedLabel}
        placeholder={t(language, "format.search")}
        onclick={() => {
          open = true;
        }}
        onfocus={(event) => event.currentTarget.select()}
        oninput={(event) => {
          query = event.currentTarget.value;
          open = true;
        }}
      />
      <Combobox.Trigger
        class="format-toggle"
        aria-label={t(language, "format.show")}
        ><ChevronDown size={18} aria-hidden="true" /></Combobox.Trigger
      >
    </div>
    <Combobox.Portal
      ><Combobox.Content
        class="choice-menu format-menu"
        customAnchor={control}
        collisionPadding={12}
        sideOffset={6}
        align="start"
        preventScroll={false}
      >
        <Combobox.Viewport>
          {#each filtered as option (option.value)}<Combobox.Item
              value={option.value}
              label={option.label}
            >
              <span>{option.label}</span><Check
                aria-hidden="true"
              /></Combobox.Item
            >
          {/each}
          {#if !filtered.length}<p class="format-empty" role="status">
              {t(language, "format.noResults")}
            </p>{/if}
        </Combobox.Viewport>
      </Combobox.Content></Combobox.Portal
    >
  </Combobox.Root>
</div>
