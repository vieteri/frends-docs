"use client";

import { cx } from "./cx";

/** Segmented control / tabs: one selected option drawn as the active task. */
export function Segmented<V extends string>({
  options,
  value,
  onChange,
  label,
  size = "md",
  className,
}: {
  options: Array<{ value: V; label: string; title?: string }>;
  value: V;
  onChange: (v: V) => void;
  label: string;
  size?: "sm" | "md" | undefined;
  className?: string | undefined;
}) {
  return (
    <div role="radiogroup" aria-label={label} className={cx("inline-flex rounded-control border-stroke border-hairline bg-panel p-0.5", className)}>
      {options.map((o) => {
        const on = o.value === value;
        return (
          <button
            key={o.value}
            type="button"
            role="radio"
            aria-checked={on}
            title={o.title}
            onClick={() => onChange(o.value)}
            className={cx(
              "rounded-[6px] font-medium transition-colors duration-150",
              size === "sm" ? "h-7 px-2.5 text-xs" : "h-8 px-3 text-sm",
              on ? "bg-surface text-ink shadow-lift ring-1 ring-line/40" : "text-ink-2 hover:text-ink",
            )}
          >
            {o.label}
          </button>
        );
      })}
    </div>
  );
}
