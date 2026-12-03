"use client";

import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import { interpolate, LOCALES, type Locale } from "./define";
import { messages, type Namespace } from "./messages";

type Ctx = { locale: Locale; setLocale: (l: Locale) => void };
const I18nContext = createContext<Ctx | null>(null);
const STORAGE_KEY = "locale";

function initialLocale(): Locale {
  if (typeof window === "undefined") return "en";
  try {
    const saved = window.localStorage.getItem(STORAGE_KEY);
    if (saved && (LOCALES as readonly string[]).includes(saved)) return saved as Locale;
  } catch {
    // storage blocked: fall through to the browser language
  }
  return window.navigator.language.toLowerCase().startsWith("fi") ? "fi" : "en";
}

export function I18nProvider({ children }: { children: ReactNode }) {
  // Server render and first client render use "en"; the stored choice applies right after mount.
  const [locale, setLocaleState] = useState<Locale>("en");

  useEffect(() => {
    const l = initialLocale();
    if (l !== "en") setLocaleState(l); // eslint-disable-line react-hooks/set-state-in-effect -- storage is client-only
  }, []);

  useEffect(() => {
    document.documentElement.lang = locale;
  }, [locale]);

  const setLocale = useCallback((l: Locale) => {
    setLocaleState(l);
    try {
      window.localStorage.setItem(STORAGE_KEY, l);
    } catch {
      // ignore
    }
  }, []);

  const value = useMemo(() => ({ locale, setLocale }), [locale, setLocale]);
  return <I18nContext.Provider value={value}>{children}</I18nContext.Provider>;
}

export function useLocale(): Ctx {
  const ctx = useContext(I18nContext);
  if (!ctx) throw new Error("useLocale must be used inside <I18nProvider>");
  return ctx;
}

/**
 * Translator for one namespace:
 *   const t = useT("ask"); t("title"); t("cost", { usd: "0.01" })
 */
export function useT<N extends Namespace>(ns: N) {
  const { locale } = useLocale();
  return useCallback(
    (key: keyof (typeof messages)[N]["en"], vars?: Record<string, string | number>): string => {
      const table = messages[ns][locale] as Record<string, string>;
      const fallback = messages[ns].en as Record<string, string>;
      const k = key as string;
      return interpolate(table[k] ?? fallback[k] ?? k, vars);
    },
    [ns, locale],
  );
}

/** Locale-aware date/number formatting. */
export function useFormat() {
  const { locale } = useLocale();
  const tag = locale === "fi" ? "fi-FI" : "en-GB";
  return useMemo(
    () => ({
      date: (ms: number) => new Intl.DateTimeFormat(tag, { dateStyle: "medium" }).format(ms),
      dateTime: (ms: number) => new Intl.DateTimeFormat(tag, { dateStyle: "medium", timeStyle: "short" }).format(ms),
      number: (n: number, digits = 0) =>
        new Intl.NumberFormat(tag, { minimumFractionDigits: digits, maximumFractionDigits: digits }).format(n),
      usd: (n: number, digits = 2) =>
        new Intl.NumberFormat(tag, { style: "currency", currency: "USD", currencyDisplay: "narrowSymbol", minimumFractionDigits: digits, maximumFractionDigits: digits }).format(n),
    }),
    [tag],
  );
}
