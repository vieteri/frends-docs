import type { ReactNode } from "react";
import { ChevronRightIcon } from "@heroicons/react/20/solid";
import { cx } from "./cx";

/**
 * Round 16 — content that sits straight on the page canvas: a heading row and its content, no frame.
 * Lists, sources, histories and explanations use this; a TaskBox is kept for the one input or
 * document being worked on.
 */
export function Section({
  title,
  meta,
  actions,
  id,
  className,
  children,
}: {
  title?: ReactNode | undefined;
  /** Quiet text after the title, e.g. a count. */
  meta?: ReactNode | undefined;
  actions?: ReactNode | undefined;
  id?: string | undefined;
  className?: string | undefined;
  children?: ReactNode | undefined;
}) {
  return (
    <section id={id} className={cx("min-w-0", className)}>
      {(title || actions) && (
        <div className="mb-3 flex flex-wrap items-baseline gap-x-3 gap-y-2">
          {title && <h2 className="text-base font-semibold text-ink">{title}</h2>}
          {meta && <span className="text-sm text-ink-3">{meta}</span>}
          {actions && <div className="ml-auto flex items-center gap-2">{actions}</div>}
        </div>
      )}
      {children}
    </section>
  );
}

/** Rows divided by hairlines, with a rule above and below: a list without a box. Use on a <ul> or <div>. */
export const rowListClass = "divide-y divide-hairline border-y border-hairline";

/**
 * Detail that stays hidden until asked for (native <details>: keyboard and screen readers work).
 * The summary names what opens; `meta` adds a quiet count or hint.
 */
export function Disclosure({
  summary,
  meta,
  defaultOpen = false,
  className,
  children,
}: {
  summary: ReactNode;
  meta?: ReactNode | undefined;
  defaultOpen?: boolean | undefined;
  className?: string | undefined;
  children?: ReactNode | undefined;
}) {
  return (
    <details className={cx("group/disclosure min-w-0", className)} open={defaultOpen}>
      <summary className="-mx-1 inline-flex cursor-pointer list-none items-center gap-1.5 rounded-control px-1 py-1 text-sm font-medium text-ink-2 hover:text-ink focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-flow [&::-webkit-details-marker]:hidden">
        <ChevronRightIcon aria-hidden className="h-4 w-4 shrink-0 transition-transform duration-150 group-open/disclosure:rotate-90 motion-reduce:transition-none" />
        <span>{summary}</span>
        {meta && <span className="font-normal text-ink-3">{meta}</span>}
      </summary>
      <div className="pt-2">{children}</div>
    </details>
  );
}
