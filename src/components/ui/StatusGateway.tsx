"use client";

import { Gateway, type GatewayMarker } from "./bpmn";
import { cx } from "./cx";
import { useT } from "@/i18n/I18nProvider";

export type Status = "pending" | "running" | "indexed" | "done" | "error";

const look: Record<Status, { color: string; fill: string; marker: GatewayMarker; pulse?: boolean }> = {
  pending: { color: "text-ink", fill: "fill-gateway", marker: "none" },
  running: { color: "text-flow", fill: "fill-flow-soft", marker: "parallel", pulse: true },
  indexed: { color: "text-ok", fill: "fill-ok-soft", marker: "inclusive" },
  done: { color: "text-ok", fill: "fill-ok-soft", marker: "inclusive" },
  error: { color: "text-err", fill: "fill-err-soft", marker: "exclusive" },
};

const labelKey = {
  pending: "statusPending",
  running: "statusRunning",
  indexed: "statusIndexed",
  done: "statusDone",
  error: "statusError",
} as const;

/** State as a BPMN gateway diamond + label. One status vocabulary across the app. */
export function StatusGateway({
  status,
  label,
  hideLabel = false,
  className,
}: {
  status: Status;
  label?: string | undefined;
  hideLabel?: boolean | undefined;
  className?: string | undefined;
}) {
  const t = useT("common");
  const l = look[status];
  const text = label ?? t(labelKey[status]);
  return (
    <span className={cx("inline-flex items-center gap-1.5 text-sm font-medium", l.color, className)} title={hideLabel ? text : undefined}>
      <Gateway marker={l.marker} className={cx("h-4 w-4 shrink-0", l.fill, l.pulse && "animate-pulse")} />
      {hideLabel ? <span className="sr-only">{text}</span> : <span className="text-ink-2">{text}</span>}
    </span>
  );
}
