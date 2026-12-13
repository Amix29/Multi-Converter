<script lang="ts">
  import type { QualityProfile } from "../../lib/api";
  import { t, type LanguageCode } from "../../i18n";
  import ChoiceSelect from "../components/ChoiceSelect.svelte";
  import { standardQualityProfiles } from "./qualitySupport";

  let props: {
    language: LanguageCode;
    value: QualityProfile;
    profiles?: QualityProfile[];
    compression?: boolean;
    effortOnly?: boolean;
    onChange(value: QualityProfile): void;
  } = $props();
</script>

<div class="quality-options" class:lossless={props.value === "lossless"} class:effort={props.effortOnly}>
  <ChoiceSelect
    label={t(
      props.language,
      props.compression ? "compression.profile" : "quality.title",
    )}
    value={props.value}
    options={(props.profiles ?? standardQualityProfiles).map((value) => ({
      value,
      label: t(
        props.language,
        props.effortOnly && value !== "lossless"
          ? `compression.effort.${value}`
          : `quality.${value}`,
      ),
    }))}
    onChange={(value) => {
      const profile = (props.profiles ?? standardQualityProfiles).find(
        (profile) => profile === value,
      );
      if (profile) props.onChange(profile);
    }}
  />
  <p>
    {t(
      props.language,
      props.effortOnly
        ? "compression.effortDetail"
        : props.value === "lossless"
          ? props.compression
            ? "quality.losslessCompressionDetail"
            : "quality.losslessDetail"
          : props.compression
            ? "compression.qualityDetail"
            : "quality.detail",
    )}
  </p>
</div>
