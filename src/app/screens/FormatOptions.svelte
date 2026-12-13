<script lang="ts">
  import type { FileItem } from "../types";
  import type { MediaMode, QualityProfile } from "../../lib/api";
  import type { LanguageCode } from "../../i18n";
  import MediaModeSelector from "./MediaModeSelector.svelte";
  import QualityProfileSelector from "./QualityProfileSelector.svelte";
  import { supportsStreamCopy } from "../conversion/mediaOptions";
  import {
    supportsQualityProfile,
    qualityProfilesFor,
    isLosslessAudio,
  } from "./qualitySupport";
  let props: {
    file: FileItem;
    allowCopy?: boolean;
    language: LanguageCode;
    qualityProfile: QualityProfile;
    onQualityProfile(value: QualityProfile): void;
    onMediaMode(fileId: string, value: MediaMode): void;
  } = $props();
</script>

{#if props.allowCopy !== false && supportsStreamCopy(props.file)}
  <MediaModeSelector
    language={props.language}
    value={props.file.mediaMode ?? "convert"}
    onChange={(value) => props.onMediaMode(props.file.id, value)}
  />
{/if}
{#if props.file.mediaMode !== "copy" && supportsQualityProfile(props.file.selectedFormat, props.file.sourceFormat, props.file.operation)}
  <QualityProfileSelector
    language={props.language}
    value={props.qualityProfile}
    compression={props.file.operation === "compress"}
    effortOnly={props.file.operation === "compress" &&
      isLosslessAudio(props.file.selectedFormat)}
    profiles={qualityProfilesFor(
      props.file.selectedFormat,
      props.file.sourceFormat,
      props.file.operation,
      props.file.losslessMediaTargets,
    )}
    onChange={props.onQualityProfile}
  />
{/if}
