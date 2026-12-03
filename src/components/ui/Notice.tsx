import { CheckCircleIcon, ExclamationTriangleIcon, InformationCircleIcon, XCircleIcon } from "@heroicons/react/24/outline";
import type { ReactNode } from "react";
import { cx } from "./cx";

type Tone = "info" | "success" | "warning" | "error";
const tones: Record<Tone, { box: string; icon: ReactNode }> = {
  info: { box: "border-flow/40 bg-flow-soft text-ink", icon: <InformationCircleIcon className="h-5 w-5 text-flow" /> },
  success: { box: "border-ok/40 bg-ok-soft text-ink", icon: <CheckCircleIcon className="h-5 w-5 text-ok" /> },
  warning: { box: "border-gateway/70 bg-gateway-soft text-ink", icon: <ExclamationTriangleIcon className="h-5 w-5 text-ink" /> },
  error: { box: "border-err/40 bg-err-soft text-ink", icon: <XCircleIcon className="h-5 w-5 text-err" /> },
};

/** Inline message: names the problem and the recovery. Errors announce themselves. */
export function Notice({
  tone = "info",
  title,
  children,
  action,
  className,
}: {
  tone?: Tone | undefined;
  title?: ReactNode | undefined;
  children?: ReactNode | undefined;
  action?: ReactNode | undefined;
  className?: string | undefined;
}) {
  const t = tones[tone];
  return (
    <div
      role={tone === "error" ? "alert" : "status"}
      className={cx("flex gap-3 rounded-control border px-4 py-3 text-sm", t.box, className)}
    >
      <span className="mt-0.5 shrink-0">{t.icon}</span>
      <div className="min-w-0 flex-1">
        {title && <p className="font-semibold">{title}</p>}
        {children && <div className={cx(title && "mt-0.5", "text-ink-2")}>{children}</div>}
      </div>
      {action && <div className="shrink-0 self-center">{action}</div>}
    </div>
  );
}
