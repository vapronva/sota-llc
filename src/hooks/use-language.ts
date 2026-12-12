"use client";

import { useLayoutEffect, useSyncExternalStore } from "react";

function getBrowserLanguage() {
  for (const locale of navigator.languages) {
    const [language] = locale.toLowerCase().split("-");
    if (language === "ru" || language === "en") return language;
  }
  return "en";
}

function subscribe(onChange: () => void) {
  window.addEventListener("languagechange", onChange);
  return () => window.removeEventListener("languagechange", onChange);
}

export function useLanguage() {
  const language = useSyncExternalStore(
    subscribe,
    getBrowserLanguage,
    () => "en" as const,
  );
  useLayoutEffect(() => {
    document.documentElement.lang = language;
  }, [language]);
  return language;
}
