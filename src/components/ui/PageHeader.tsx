import type { ReactNode } from "react";
import { StartEvent } from "./bpmn";
import { cx } from "./cx";

/**
 * Page title row: a start event marks where this page's process begins.
 * Title is the only h1 on a page. Actions sit right on wide screens, below on narrow.
 */
export function PageHeader({
  title,
  description,
  actions,
  meta,
  className,
}: {
  title: ReactNode;
  description?: ReactNode | undefined;
  actions?: ReactNode | undefined;
  meta?: ReactNode | undefined;
  className?: string | undefined;
}) {
  return (
    <div className={cx("mb-6 flex flex-wrap items-end justify-between gap-x-6 gap-y-4 sm:mb-8", className)}>
      {/* The title keeps at least ~26rem; actions wrap below it rather than squeezing it. */}
      <div className="min-w-0 grow basis-[26rem]">
        <div className="flex items-start gap-3">
          <StartEvent className="mt-1.5 h-6 w-6 shrink-0 text-ink" />
          <h1 className="min-w-0 text-2xl font-semibold tracking-tight text-ink">{title}</h1>
        </div>
        {description && <p className="mt-2 max-w-prose pl-9 text-base text-ink-2">{description}</p>}
        {meta && <div className="mt-2 pl-9 text-sm text-ink-2">{meta}</div>}
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
    </div>
  );
}

/** Standard page frame: width, gutters, vertical rhythm. */
export function Page({ children, width = "page", className }: { children: ReactNode; width?: "page" | "narrow" | "wide" | undefined; className?: string | undefined }) {
  return (
    <div
      className={cx(
        "mx-auto w-full px-4 py-6 sm:px-6 sm:py-10 lg:px-8",
        width === "narrow" ? "max-w-3xl" : width === "wide" ? "max-w-[96rem]" : "max-w-page",
        className,
      )}
    >
      {children}
    </div>
  );
}
