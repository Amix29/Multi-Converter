import {
  defaultLanguage,
  isLanguage,
  languageDirection,
  type LanguageCode,
} from "./index";

function applyLanguage(language: LanguageCode) {
  document.documentElement.lang = language;
  document.documentElement.dir = languageDirection(language);
}

export function createI18n() {
  let initial: LanguageCode = defaultLanguage;
  try {
    const saved = localStorage.getItem("multi-converter-language");
    if (isLanguage(saved)) initial = saved;
  } catch {
    /* Optional storage. */
  }
  let language = $state(initial);
  applyLanguage(initial);
  function setLanguage(value: LanguageCode) {
    if (!isLanguage(value)) return;
    language = value;
    applyLanguage(value);
    try {
      localStorage.setItem("multi-converter-language", value);
    } catch {
      /* Selection remains usable. */
    }
  }
  return {
    get language() {
      return language;
    },
    setLanguage,
  };
}
