"use client";

/**
 * Usage: team-wide Claude spend against the monthly cap.
 * The budget is the page's one framed box: a single meter, whose monthly reset is a timer event.
 * Calls by kind and by space sit on the canvas; recent calls sit behind a disclosure. Reads `api.usage.summary`;
 * the query and the cap logic are unchanged.
 */
import type { FunctionReturnType } from "convex/server";
import { useQuery } from "convex/react";
import { RequireAuth } from "@/components/RequireAuth";
import { CallLogList } from "@/components/CallLogList";
import { DataStore, Disclosure, EmptyState, Notice, Page, PageHeader, Section, Skeleton, TaskBox, TimerEvent, cx } from "@/components/ui";
import { useFormat, useLocale, useT } from "@/i18n/I18nProvider";
import { api } from "../../../convex/_generated/api";

type Summary = FunctionReturnType<typeof api.usage.summary>;
type T = ReturnType<typeof useT<"usage">>;
type Level = "normal" | "warning" | "paused";

// Display order. A kind with no calls this month is shown with zeros.
const KINDS = ["keywords", "index", "answer", "generate", "import", "draft", "evaluate", "graph", "agent", "eval"] as const;
type Kind = (typeof KINDS)[number];

const KIND_KEY = {
  keywords: "kindKeywords",
  index: "kindIndex",
  answer: "kindAnswer",
  generate: "kindGenerate",
  import: "kindImport",
  draft: "kindDraft",
  evaluate: "kindEvaluate",
  graph: "kindGraph",
  agent: "kindAgent",
  eval: "kindEval",
} as const;

// Full class strings, so Tailwind keeps them. The meter fills in flow, turns gateway at 80%, and err at the cap.
const FILL: Record<Level, string> = {
  normal: "bg-ink-2", // neutral meter; flow blue is for actions and state
  warning: "bg-gateway",
  paused: "bg-err",
};

export default function UsageDashboardPage() {
  return (
    <RequireAuth>
      <UsageDashboardContent />
    </RequireAuth>
  );
}

function UsageDashboardContent() {
  const t = useT("usage");
  const { locale } = useLocale();
  const summary = useQuery(api.usage.summary, {});
  return (
    <Page>
      <PageHeader
        title={t("title")}
        description={
          summary === undefined ? undefined : (
            <>
              {t("descriptionLead", { month: monthLabel(summary.month, locale) })}{" "}
              <code className="whitespace-nowrap font-mono text-sm hyphens-none">CLAUDE_MONTHLY_BUDGET_USD</code>{" "}
              {t("descriptionTail")}
            </>
          )
        }
      />
      {summary === undefined ? <UsageSkeleton /> : <UsageBody summary={summary} />}
    </Page>
  );
}

function UsageBody({ summary }: { summary: Summary }) {
  const t = useT("usage");
  const fmt = useFormat();
  const { spentUsd, budgetUsd, calls, byKind, bySpace, recent } = summary;

  // Same condition the server's preflight uses, so the meter matches whether Claude calls still run.
  const paused = spentUsd >= budgetUsd;
  const warning = !paused && spentUsd >= budgetUsd * 0.8;
  const level: Level = paused ? "paused" : warning ? "warning" : "normal";
  // Floor, so 99.6% shows as 99% and never reads 100% while calls still go through.
  const percent = Math.floor((spentUsd / budgetUsd) * 100);
  const barWidth = Math.min(percent, 100);
  // Spend is non-zero but under 1% of the cap: say so, rather than a bare "0% used" next to a real cost.
  const percentLabel = percent === 0 && spentUsd > 0 ? t("underOnePercent") : t("percentUsed", { percent });
  // Under a cent, two decimals would read $0.00 next to a non-zero call count.
  const spentDigits = spentUsd > 0 && spentUsd < 0.01 ? 4 : 2;

  const kindRows = KINDS.map((kind) => {
    const row = byKind.find((k) => k.kind === kind);
    return { kind, calls: row?.calls ?? 0, costUsd: row?.costUsd ?? 0 };
  });
  const kindCost = kindRows.reduce((sum, row) => sum + row.costUsd, 0);
  const spaceCost = bySpace.reduce((sum, row) => sum + row.costUsd, 0);

  return (
    <div className="space-y-8">
      {/* The page's one framed box: the budget. The reset is a timer event, so it carries the timer. */}
      <TaskBox title={t("budgetTitle")}>
        <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
          <p className="text-ink">
            <span className="font-mono text-2xl font-semibold tabular-nums">{fmt.usd(spentUsd, spentDigits)}</span>{" "}
            <span className="text-base text-ink-2">{t("spendOf")}</span>{" "}
            <span className="font-mono text-base tabular-nums text-ink-2">{fmt.usd(budgetUsd)}</span>
          </p>
          <p className={cx("text-sm font-medium tabular-nums", paused ? "text-err" : "text-ink-2")}>{percentLabel}</p>
        </div>
        <div
          role="progressbar"
          aria-label={t("meterLabel")}
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={barWidth}
          aria-valuetext={percentLabel}
          className="mt-4 h-2.5 w-full overflow-hidden rounded-control bg-hairline"
        >
          <div className={cx("h-full rounded-control transition-[width] duration-300", FILL[level])} style={{ width: `${barWidth}%` }} />
        </div>
        {paused && (
          <Notice tone="error" title={t("pausedTitle")} className="mt-4">
            {t("pausedBody")}
          </Notice>
        )}
        <div className="mt-4 flex flex-wrap items-center justify-between gap-x-4 gap-y-1 border-t border-hairline pt-3 text-sm text-ink-3">
          <span className="inline-flex items-center gap-1.5">
            <TimerEvent className="h-4 w-4 shrink-0" />
            {t("resetsOn")}
          </span>
          <span className="tabular-nums">{t("callsThisMonth", { count: fmt.number(calls) })}</span>
        </div>
      </TaskBox>

      {calls === 0 ? (
        <EmptyState icon={<DataStore />} title={t("emptyTitle")} body={t("emptyBody")} />
      ) : (
        <>
          <Section title={t("byKindTitle")}>
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b border-hairline text-left text-ink-3">
                    <th scope="col" className="py-2 pr-4 font-medium">
                      {t("colKind")}
                    </th>
                    <th scope="col" className="py-2 pr-4 text-right font-medium">
                      {t("colCalls")}
                    </th>
                    <th scope="col" className="py-2 text-right font-medium">
                      {t("colCost")}
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-hairline">
                  {kindRows.map((row) => {
                    const share = kindCost > 0 ? (row.costUsd / kindCost) * 100 : 0;
                    return (
                      <tr key={row.kind}>
                        <td className="py-2.5 pr-4 text-ink">{kindLabel(row.kind, t)}</td>
                        <td className="py-2.5 pr-4 text-right font-mono tabular-nums text-ink-2">{fmt.number(row.calls)}</td>
                        <td className="py-2.5 text-right">
                          <div className="flex items-center justify-end gap-3">
                            <span aria-hidden className="h-1.5 w-16 overflow-hidden rounded-control bg-hairline sm:w-24">
                              <span className="block h-full bg-ink-2" style={{ width: `${share}%` }} />
                            </span>
                            <span className="font-mono tabular-nums text-ink">{fmt.usd(row.costUsd, 4)}</span>
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </Section>

          {/* One space is the same as no split, so the table appears only with two or more buckets. */}
          {bySpace.length >= 2 && (
            <Section title={t("bySpaceTitle")}>
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead>
                    <tr className="border-b border-hairline text-left text-ink-3">
                      <th scope="col" className="py-2 pr-4 font-medium">
                        {t("colSpace")}
                      </th>
                      <th scope="col" className="py-2 pr-4 text-right font-medium">
                        {t("colCalls")}
                      </th>
                      <th scope="col" className="py-2 text-right font-medium">
                        {t("colCost")}
                      </th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-hairline">
                    {bySpace.map((row) => {
                      const share = spaceCost > 0 ? (row.costUsd / spaceCost) * 100 : 0;
                      return (
                        <tr key={row.spaceId ?? "untagged"}>
                          <td className="py-2.5 pr-4 text-ink">{row.name ?? t("beforeSpaces")}</td>
                          <td className="py-2.5 pr-4 text-right font-mono tabular-nums text-ink-2">{fmt.number(row.calls)}</td>
                          <td className="py-2.5 text-right">
                            <div className="flex items-center justify-end gap-3">
                              <span aria-hidden className="h-1.5 w-16 overflow-hidden rounded-control bg-hairline sm:w-24">
                                <span className="block h-full bg-ink-2" style={{ width: `${share}%` }} />
                              </span>
                              <span className="font-mono tabular-nums text-ink">{fmt.usd(row.costUsd, 4)}</span>
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </Section>
          )}

          <Disclosure summary={t("recentTitle")} meta={fmt.number(recent.length)}>
            <div className="overflow-x-auto">
              <table className="w-full min-w-[44rem] text-sm">
                <thead>
                  <tr className="border-b border-hairline text-left text-ink-3">
                    <th scope="col" className="py-2 pr-4 font-medium">
                      {t("colTime")}
                    </th>
                    <th scope="col" className="py-2 pr-4 font-medium">
                      {t("colKind")}
                    </th>
                    <th scope="col" className="py-2 pr-4 text-right font-medium">
                      {t("colTokensIn")}
                    </th>
                    <th scope="col" className="py-2 pr-4 text-right font-medium">
                      {t("colTokensOut")}
                    </th>
                    <th scope="col" className="py-2 pr-4 text-right font-medium">
                      {t("colInputCost")}
                    </th>
                    <th scope="col" className="py-2 pr-4 text-right font-medium">
                      {t("colOutputCost")}
                    </th>
                    <th scope="col" className="py-2 text-right font-medium">
                      {t("colCost")}
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-hairline">
                  {recent.map((call, index) => (
                    <tr key={`${call.at}-${index}`}>
                      <td className="whitespace-nowrap py-2.5 pr-4 text-ink-2">{fmt.dateTime(call.at)}</td>
                      <td className="py-2.5 pr-4 text-ink">{kindLabel(call.kind, t)}</td>
                      <td className="py-2.5 pr-4 text-right font-mono tabular-nums text-ink-2">{fmt.number(call.inputTokens)}</td>
                      <td className="py-2.5 pr-4 text-right font-mono tabular-nums text-ink-2">{fmt.number(call.outputTokens)}</td>
                      <td className="py-2.5 pr-4 text-right font-mono tabular-nums text-ink-2">{fmt.usd(call.inputCostUsd, 4)}</td>
                      <td className="py-2.5 pr-4 text-right font-mono tabular-nums text-ink-2">{fmt.usd(call.outputCostUsd, 4)}</td>
                      <td className="py-2.5 text-right font-mono tabular-nums text-ink">{fmt.usd(call.costUsd, 4)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </Disclosure>
        </>
      )}

      <CallLogList />
    </div>
  );
}

/** Loading: a skeleton of the budget meter, then the kind table's rows. */
function UsageSkeleton() {
  const t = useT("usage");
  const common = useT("common");
  return (
    <div className="space-y-8" aria-busy="true">
      <span role="status" className="sr-only">
        {common("loading")}
      </span>
      <TaskBox title={t("budgetTitle")}>
        {/* Plain divs: Skeleton bakes in h-4, which would override the meter and line heights. */}
        <div aria-hidden className="skeleton h-7 w-48" />
        <div aria-hidden className="skeleton mt-4 h-2.5 w-full rounded-control" />
        <div aria-hidden className="skeleton mt-4 h-3 w-72 max-w-full" />
      </TaskBox>
      <Section title={t("byKindTitle")}>
        <div className="space-y-3">
          {Array.from({ length: 5 }, (_, i) => (
            <Skeleton key={i} className="h-4 w-full" />
          ))}
        </div>
      </Section>
    </div>
  );
}

function kindLabel(kind: string, t: T): string {
  return (KINDS as readonly string[]).includes(kind) ? t(KIND_KEY[kind as Kind]) : kind;
}

/** "2026-12" to "December 2026" in the UI language. Months are UTC, like the cap. */
function monthLabel(month: string, locale: string): string {
  const tag = locale === "fi" ? "fi-FI" : "en-GB";
  return new Intl.DateTimeFormat(tag, { month: "long", year: "numeric", timeZone: "UTC" }).format(new Date(`${month}-01T00:00:00Z`));
}
