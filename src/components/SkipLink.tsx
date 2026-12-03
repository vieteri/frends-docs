"use client";

import { useT } from "@/i18n/I18nProvider";

export function SkipLink() {
  const t = useT("common");
  return (
    <a
      href="#main"
      className="sr-only focus:not-sr-only focus:fixed focus:left-4 focus:top-3 focus:z-50 focus:rounded-control focus:bg-surface focus:px-4 focus:py-2 focus:text-sm focus:font-medium focus:text-ink focus:shadow-pop"
    >
      {t("skipToContent")}
    </a>
  );
}
