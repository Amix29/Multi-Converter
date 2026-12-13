<script lang="ts">
  import { Select } from "bits-ui";
  import ChevronDown from "@lucide/svelte/icons/chevron-down";
  import Check from "@lucide/svelte/icons/check";
  interface ChoiceOption {
    value: string;
    label: string;
    description?: string;
    group?: string;
  }
  let props: {
    label: string;
    value: string;
    options: readonly ChoiceOption[];
    disabled?: boolean;
    portal?: HTMLElement;
    appearance?: "video";
    onChange(value: string): void;
  } = $props();
  const id = $props.id();
  // Bits UI uses an empty string for the absence of a selection.
  const emptyChoice = "__mc_empty_choice";
  let items = $derived(props.options.map((option) => ({
    ...option,
    value: option.value || emptyChoice,
  })));
  let selectedLabel = $derived(
    props.options.find((option) => option.value === props.value)?.label ??
      props.label,
  );
  let groups = $derived.by(() => {
    const groups = new Map<string | undefined, ChoiceOption[]>();
    for (const option of items) {
      const group = groups.get(option.group);
      if (group) group.push(option);
      else groups.set(option.group, [option]);
    }
    return groups;
  });
</script>

{#snippet item(option: ChoiceOption)}
  <Select.Item value={option.value} label={option.label} aria-label={option.label}>
    {#if option.description}
      <span class="choice-option-text"><span>{option.label}</span><small>{option.description}</small></span>
    {:else}
      <span class="choice-option-text">{option.label}</span>
    {/if}
    <Check aria-hidden="true" />
  </Select.Item>
{/snippet}

<div class="choice-select" class:video-choice={props.appearance === "video"}>
  <span id={`${id}-label`} class="choice-label">{props.label}</span>
  <Select.Root
    type="single"
    value={props.value || (items.some((item) => item.value === emptyChoice) ? emptyChoice : "")}
    onValueChange={(value) => props.onChange(value === emptyChoice ? "" : value)}
    {items}
    disabled={props.disabled || props.options.length === 0}
    loop
  >
    <Select.Trigger
      class="choice-trigger"
      aria-labelledby={props.appearance === "video" ? `${id}-label` : `${id}-label ${id}-value`}
      aria-describedby={props.appearance === "video" ? `${id}-value` : undefined}
    >
      <span id={`${id}-value`}>{selectedLabel}</span><ChevronDown
        aria-hidden="true"
      />
    </Select.Trigger>
    <Select.Portal to={props.portal}>
      <Select.Content
        class={`choice-menu mc-select-menu${props.appearance === "video" ? " video-choice-menu" : ""}`}
        sideOffset={6}
        collisionPadding={props.appearance === "video" ? 14 : 8}
        align="start"
        preventScroll={false}
      >
        <Select.Viewport>
          {#each groups as [group, options] (group)}
            {#if group}
              <Select.Group class="choice-group">
                <Select.GroupHeading class="choice-group-heading">{group}</Select.GroupHeading>
                {#each options as option (option.value)}{@render item(option)}{/each}
              </Select.Group>
            {:else}
              {#each options as option (option.value)}{@render item(option)}{/each}
            {/if}
          {/each}
        </Select.Viewport>
      </Select.Content>
    </Select.Portal>
  </Select.Root>
</div>

<style>
  :global(.mc-select-menu) {
    position: relative;
    width: var(--bits-select-anchor-width);
    min-width: 0;
    max-width: calc(100vw - 24px);
    max-height: min(280px, var(--bits-select-content-available-height));
  }
  :global(.mc-select-menu [data-highlighted]) {
    background: var(--accent-soft);
    outline: none;
  }
  .video-choice :global(.choice-trigger) {
    min-height: 44px;
    padding: 8px 11px;
    gap: 8px;
  }
  .video-choice :global(.choice-trigger > span) {
    white-space: nowrap;
  }
  .video-choice :global(.choice-trigger svg) {
    width: 16px;
    height: 16px;
  }
  .video-choice :global(.choice-trigger:disabled) {
    opacity: .6;
    cursor: default;
  }
  :global(.video-choice-menu) {
    max-height: min(300px, var(--bits-select-content-available-height));
    transform-origin: var(--bits-select-content-transform-origin, top center);
    box-shadow: var(--vlm-shadow-overlay);
  }
  :global(.video-choice-menu [role="option"]) {
    min-height: 40px;
    padding: 7px 10px;
  }
  :global(.video-choice-menu [aria-selected="true"]:not([data-highlighted])) {
    background: color-mix(in srgb, var(--accent-soft) 55%, var(--surface));
  }
  :global(.video-choice-menu [data-highlighted]) {
    box-shadow: inset 2px 0 var(--accent-strong);
  }
  :global(.choice-group) {
    margin-top: 5px;
    padding-top: 3px;
    border-top: 1px solid var(--border);
  }
  :global(.choice-group-heading) {
    padding: 5px 10px 3px;
    color: var(--muted);
    font: 700 .75rem/1.35 var(--font-body);
  }
  @media (forced-colors: active) {
    :global(.mc-select-menu [data-highlighted]) { outline: 2px solid Highlight; outline-offset: -2px; }
  }
  .choice-option-text {
    display: grid;
    min-width: 0;
  }
  .choice-option-text small {
    color: var(--muted);
    font-weight: 500;
    font-size: .75rem;
  }
  .choice-option-text { overflow-wrap: anywhere; }
</style>
