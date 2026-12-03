import type { ElementType, FormEventHandler, HTMLAttributes, ReactNode } from "react";
import { cx } from "./cx";

/**
 * A BPMN task box: 1.5px ink stroke, 12px radius, surface fill. Since round 16 it frames only the
 * input or document being worked on; lists, sources and explanations sit on the canvas (Section,
 * rowListClass, Disclosure). `active` draws the thick flow-blue stroke of the running task.
 * Never nest TaskBoxes; group inner content with dividers instead.
 */
export function TaskBox({
  as: As = "section",
  title,
  icon,
  actions,
  active = false,
  tone = "default",
  padded = true,
  className,
  bodyClassName,
  children,
  ...rest
}: {
  as?: ElementType | undefined;
  title?: ReactNode | undefined;
  icon?: ReactNode | undefined;
  actions?: ReactNode | undefined;
  active?: boolean | undefined;
  tone?: "default" | "quiet" | undefined;
  padded?: boolean | undefined;
  className?: string | undefined;
  bodyClassName?: string | undefined;
  children?: ReactNode | undefined;
} & Omit<HTMLAttributes<HTMLElement>, "title" | "className" | "children"> & {
  onSubmit?: FormEventHandler<HTMLFormElement> | undefined;
}) {
  return (
    <As
      className={cx(
        "relative min-w-0 rounded-task bg-surface",
        active ? "border-thick border-flow" : tone === "quiet" ? "border-stroke border-hairline" : "border-stroke border-line/70",
        className,
      )}
      {...rest}
    >
      {(title || actions) && (
        <header className="flex min-h-12 items-center gap-3 border-b border-hairline px-4 py-2.5 sm:px-5">
          {icon && <span className="shrink-0 text-ink-2 [&>svg]:h-5 [&>svg]:w-5">{icon}</span>}
          {title && <h2 className="min-w-0 flex-1 text-base font-semibold text-ink">{title}</h2>}
          {actions && <div className="ml-auto flex shrink-0 items-center gap-2">{actions}</div>}
        </header>
      )}
      <div className={cx(padded && "p-4 sm:p-5", bodyClassName)}>{children}</div>
    </As>
  );
}
