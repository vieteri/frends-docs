"use client";

import { useT } from "@/i18n/I18nProvider";
import { cx } from "./cx";

export function Skeleton({ className }: { className?: string | undefined }) {
  // Default height only when the caller sets none (class order can't override h-4 reliably).
  return <div aria-hidden className={cx("skeleton", !/(^|\s)h-/.test(className ?? "") && "h-4", className)} />;
}

/** A list of skeleton rows sized like real rows. */
export function SkeletonRows({
  rows = 4,
  className,
  label,
}: {
  rows?: number | undefined;
  className?: string | undefined;
  /** Accessible name; defaults to the localized "Loading…". */
  label?: string | undefined;
}) {
  const t = useT("common");
  return (
    <div className={cx("space-y-3", className)} role="status" aria-label={label ?? t("loading")}>
      {Array.from({ length: rows }, (_, i) => (
        <div key={i} className="flex items-center gap-3">
          <Skeleton className="h-9 w-9 rounded-control" />
          <div className="flex-1 space-y-2">
            <Skeleton className="h-4 w-2/5" />
            <Skeleton className="h-3 w-4/5" />
          </div>
        </div>
      ))}
    </div>
  );
}
