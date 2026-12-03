"use client";

/**
 * The real system behind an environment group (T042), shown the same way on the Connections page
 * and in a document's Connections panel:
 *  - confirmed with a name:  "SAP ERP (ErpApi)"
 *  - confirmed with no name: "Process settings (INT140_02)"
 *  - suggested by Claude:    the group in mono and a muted "suggested: SAP ERP" chip
 *  - nothing yet:            the group in mono
 * Spans only, so it can sit inside a button or a heading.
 */
import { useMemo } from "react";
import { useQuery } from "convex/react";
import { cx } from "@/components/ui";
import { useT } from "@/i18n/I18nProvider";
import { api } from "../../convex/_generated/api";
import type { GraphSystem } from "../../convex/graphSystems";

/** System names by environment group. Empty while loading, so the raw group names show first. */
export function useSystemNames(): ReadonlyMap<string, GraphSystem> {
  const rows = useQuery(api.graphSystems.list, {});
  return useMemo(() => new Map((rows ?? []).map((r) => [r.group, r])), [rows]);
}

export function SystemName({
  group,
  system,
  compact = false,
  className,
}: {
  group: string;
  system: GraphSystem | undefined;
  /** Smaller group text, for dense panels. */
  compact?: boolean | undefined;
  className?: string | undefined;
}) {
  const t = useT("graph");

  if (system?.status === "confirmed") {
    const processOnly = system.name === "";
    return (
      <span className={cx("break-words", className)}>
        <span className={cx("font-semibold", processOnly ? "text-ink-2" : "text-ink")}>
          {processOnly ? t("processSettings") : system.name}
        </span>{" "}
        <span className="break-all font-mono text-xs font-normal text-ink-3">({group})</span>
      </span>
    );
  }

  const suggestion = system?.status === "suggested" ? (system.name === "" ? t("processSettings") : system.name) : null;
  return (
    <span className={cx("break-words", className)}>
      <span className={cx("break-all font-mono font-semibold text-ink", compact && "text-xs")}>{group}</span>
      {suggestion !== null && (
        <>
          {" "}
          <span className="inline-block rounded-chip border border-hairline px-1.5 py-0.5 align-middle text-xs font-normal text-ink-2">
            {t("suggestedChip", { name: suggestion })}
          </span>
        </>
      )}
    </span>
  );
}
