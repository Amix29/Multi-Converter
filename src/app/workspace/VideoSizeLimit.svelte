<script lang="ts">
  import { t, type LanguageCode } from "../../i18n";
  import NumberField from "../components/NumberField.svelte";
  import { rateRange } from "./videoSettings";

  let { language, value, min, invalidValue, form, onChange, onInvalid }: {
    language: LanguageCode;
    value: number | null;
    min: number;
    invalidValue?: string;
    form: string;
    onChange(value: number | null): void;
    onInvalid(value: string | undefined): void;
  } = $props();
  const [, max] = rateRange("h264", "size");
</script>

<NumberField {language} label={t(language, "video.size")} {form} {min} {max} preventSubmit
  value={invalidValue ?? value} invalid={invalidValue !== undefined}
  unit={language === "fr" ? "Mo" : "MB"} placeholder={t(language, "video.noSizeLimit")}
  onValue={(next, invalid) => {
    onInvalid(invalid);
    if (invalid === undefined) onChange(next);
  }}
  onBadBlur={() => onInvalid(undefined)} />
