"use client";

/**
 * The signature element: a BPMN sequence flow of the steps a process runs through.
 * start event → task → task → … → end event. Done tasks carry a check, the active task is
 * drawn thick in flow blue, and while `running` a token travels the connector into it
 * (token simulation). One horizontal strip at every width; it scrolls sideways when narrow
 * (wrap it in overflow-x-auto). Reduced motion: no token travel.
 */
import { CheckIcon, XMarkIcon } from "@heroicons/react/20/solid";
import type { ReactNode } from "react";
import { useT } from "@/i18n/I18nProvider";
import { EndEvent, StartEvent } from "./bpmn";
import { cx } from "./cx";

export type FlowStepState = "todo" | "active" | "done" | "error";
export type FlowStep = {
  id: string;
  label: string;
  state: FlowStepState;
  detail?: ReactNode | undefined;
  /** A control that belongs to this task (e.g. the primary action at the first task). */
  action?: ReactNode | undefined;
};

function Connector({ live, done }: { live: boolean; done: boolean }) {
  return (
    <div aria-hidden className="relative flex min-w-5 flex-1 items-center sm:min-w-8">
      <div className={cx("relative h-[1.5px] w-full", done || live ? "bg-flow" : "bg-line/40")}>
        <span
          className={cx(
            "absolute -right-px top-1/2 h-0 w-0 -translate-y-1/2 border-y-[4.5px] border-l-[7px] border-y-transparent",
            done || live ? "border-l-flow" : "border-l-line/40",
          )}
        />
        {live && (
          <span className="absolute top-1/2 h-2.5 w-2.5 -translate-x-1/2 -translate-y-1/2 rounded-full bg-flow shadow-[0_0_0_3px_rgb(var(--flow)/0.2)] motion-safe:animate-token-travel motion-reduce:hidden" />
        )}
      </div>
    </div>
  );
}

export function FlowSteps({
  steps,
  running = false,
  label,
  className,
}: {
  steps: FlowStep[];
  /** A token travels into the active step while true. */
  running?: boolean | undefined;
  label: string;
  className?: string | undefined;
}) {
  const t = useT("common");
  const stateWord = { done: t("statusDone"), active: t("statusRunning"), error: t("statusError"), todo: t("statusPending") } as const;
  const activeIndex = steps.findIndex((s) => s.state === "active");
  const allDone = steps.length > 0 && steps.every((s) => s.state === "done");
  return (
    <ol
      aria-label={label}
      className={cx("relative flex min-w-max items-center", className)}
    >
      <li className="flex items-center" aria-hidden>
        <StartEvent className="h-6 w-6 shrink-0 text-ink sm:h-7 sm:w-7" />
      </li>
      {steps.map((step, i) => {
        const prevDone = i === 0 ? steps[0]!.state !== "todo" : steps[i - 1]!.state === "done";
        return (
          <li key={step.id} className="contents" aria-current={step.state === "active" ? "step" : undefined}>
            <Connector done={prevDone && step.state !== "todo"} live={running && i === activeIndex} />
            <div
              className={cx(
                "relative flex min-h-10 shrink-0 items-center gap-2 rounded-control bg-surface px-2.5 py-1.5 text-sm font-medium transition-colors duration-200 sm:min-h-11 sm:px-3 sm:py-2",
                step.state === "active" && "border-thick border-flow text-ink",
                step.state === "done" && "border-stroke border-line/70 text-ink",
                step.state === "todo" && "border-stroke border-dashed border-line/40 text-ink-3",
                step.state === "error" && "border-thick border-err text-err",
              )}
            >
              {step.state === "done" && <CheckIcon className="h-4 w-4 shrink-0 text-ok" aria-hidden />}
              {step.state === "error" && <XMarkIcon className="h-4 w-4 shrink-0" aria-hidden />}
              <span className="min-w-0">
                <span className="block whitespace-nowrap">{step.label}</span>
                {step.detail && <span className="block text-xs font-normal text-ink-2">{step.detail}</span>}
              </span>
              {step.action && <span className="ml-1 shrink-0">{step.action}</span>}
              <span className="sr-only">({stateWord[step.state]})</span>
            </div>
          </li>
        );
      })}
      <li className="contents" aria-hidden>
        <Connector done={allDone} live={false} />
        <EndEvent className={cx("h-6 w-6 shrink-0 sm:h-7 sm:w-7", allDone ? "text-ok" : "text-line/40")} />
      </li>
    </ol>
  );
}
