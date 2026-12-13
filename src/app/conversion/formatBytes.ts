import { t, type LanguageCode } from "../../i18n";

export function formatBytes(bytes: number, language: LanguageCode) {
  if (!Number.isFinite(bytes) || bytes <= 0)
    return `0 ${t(language, "common.bytes")}`;
  const units = [
    t(language, "common.bytes"),
    t(language, "common.kilobytes"),
    t(language, "common.megabytes"),
    t(language, "common.gigabytes"),
  ];
  const index = Math.min(
    Math.floor(Math.log(bytes) / Math.log(1024)),
    units.length - 1,
  );
  const value = bytes / 1024 ** index;
  const digits = value >= 10 || index === 0 ? 0 : 1;
  const amount = value.toLocaleString(language, {
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  });
  return amount + " " + units[index];
}
