"use client";

/**
 * "Your AI calls": the caller's own Claude calls with their full input and output.
 * Each row opens a viewer that fetches the stored JSON log (caller-only URL from usage.callLog).
 * Inputs read as the conversation Claude saw: system prompt, then messages; document blocks
 * (archive chunks, specs) are data objects you can expand.
 */
import { ArrowDownTrayIcon, ChevronDownIcon, ChevronRightIcon, ClipboardDocumentIcon } from "@heroicons/react/24/outline";
import { useQuery } from "convex/react";
import { useEffect, useState } from "react";
import { Button, DataObject, Disclosure, EmptyState, Notice, SkeletonRows, cx, rowListClass } from "@/components/ui";
import { showSuccess } from "@/components/Toast";
import { useFormat, useT } from "@/i18n/I18nProvider";
import { api } from "../../convex/_generated/api";
import type { Id } from "../../convex/_generated/dataModel";
import type { FunctionReturnType } from "convex/server";

type Call = FunctionReturnType<typeof api.usage.myCalls>[number];
type T = ReturnType<typeof useT<"usage">>;
type Block = { type: string; text?: string; title?: string; source?: { data?: string }; citations?: unknown[] | null };
type Message = { role: string; content: string | Block[] };
type Log = {
  kind: string;
  startedAt: string;
  durationMs: number;
  request: { model?: string; system?: string | Block[]; messages?: Message[] } & Record<string, unknown>;
  response: { model?: string; content?: Block[]; stop_reason?: string; usage?: Record<string, number> };
};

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

/** Calls revealed per step. The query loads the 50 most recent; the list shows them 20 at a time. */
const PAGE_SIZE = 20;

export function CallLogList({ retentionDays = 90 }: { retentionDays?: number | undefined }) {
  const t = useT("usage");
  const calls = useQuery(api.usage.myCalls, { limit: 50 });
  const [open, setOpen] = useState<Id<"usage"> | null>(null);
  const [shown, setShown] = useState(PAGE_SIZE);
  return (
    <Disclosure summary={t("myCallsTitle")}>
      <div className="space-y-4">
        <p className="text-sm text-ink-2">{t("myCallsHint", { days: retentionDays })}</p>
        {calls === undefined ? (
          <SkeletonRows rows={4} />
        ) : calls.length === 0 ? (
          <EmptyState icon={<DataObject />} title={t("myCallsEmpty")} />
        ) : (
          <>
            <ul className={rowListClass}>
              {calls.slice(0, shown).map((c) => (
                <CallRow key={c._id} call={c} open={open === c._id} onToggle={() => setOpen(open === c._id ? null : c._id)} t={t} />
              ))}
            </ul>
            {calls.length > shown && (
              <button
                type="button"
                onClick={() => setShown((n) => n + PAGE_SIZE)}
                className="text-sm font-medium text-flow hover:underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-flow"
              >
                {t("showMoreCalls", { count: Math.min(PAGE_SIZE, calls.length - shown) })}
              </button>
            )}
          </>
        )}
      </div>
    </Disclosure>
  );
}

function CallRow({ call: c, open, onToggle, t }: { call: Call; open: boolean; onToggle: () => void; t: T }) {
  const fmt = useFormat();
  const kind = c.kind in KIND_KEY ? t(KIND_KEY[c.kind as keyof typeof KIND_KEY]) : c.kind;
  return (
    <li>
      <button
        type="button"
        onClick={onToggle}
        aria-expanded={open}
        className={cx(
          "flex w-full items-start gap-3 rounded-control px-2 py-3 text-left transition-colors duration-150 hover:bg-panel/60 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-flow",
          open && "bg-panel/60",
        )}
      >
        {open ? <ChevronDownIcon className="mt-0.5 h-4 w-4 shrink-0 text-ink-2" /> : <ChevronRightIcon className="mt-0.5 h-4 w-4 shrink-0 text-ink-3" />}
        <span className="flex min-w-0 flex-1 flex-wrap items-baseline gap-x-3 gap-y-0.5 text-sm">
          <span className="font-medium text-ink">{kind}</span>
          <span className="text-ink-3">{fmt.dateTime(c.at)}</span>
          <span className="font-mono text-xs tabular-nums text-ink-3">
            {fmt.number(c.inputTokens)} ({fmt.usd(c.inputCostUsd, 4)}) → {fmt.number(c.outputTokens)} ({fmt.usd(c.outputCostUsd, 4)}) ·{" "}
            {fmt.usd(c.costUsd, 4)}
          </span>
        </span>
        <span className="sr-only">{open ? t("hideCall") : t("showCall")}</span>
      </button>
      {open && (
        <div className="space-y-4 pb-4 pl-9 pr-2">
          {(c.inputPreview || c.outputPreview) && (
            <div className="space-y-1 text-sm">
              {c.inputPreview && <p className="break-words text-ink-2">{c.inputPreview}</p>}
              {c.outputPreview && <p className="break-words text-ink-3">↳ {c.outputPreview}</p>}
            </div>
          )}
          {c.hasLog ? <CallLogViewer usageId={c._id} call={c} t={t} /> : <p className="text-sm text-ink-3">{t("noLog")}</p>}
        </div>
      )}
    </li>
  );
}

function CallLogViewer({ usageId, call, t }: { usageId: Id<"usage">; call: Call; t: T }) {
  const fmt = useFormat();
  const link = useQuery(api.usage.callLog, { usageId });
  const [log, setLog] = useState<Log | null>(null);
  const [raw, setRaw] = useState<string>("");
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    if (!link?.url) return;
    let alive = true;
    fetch(link.url)
      .then((r) => (r.ok ? r.text() : Promise.reject(new Error(String(r.status)))))
      .then((text) => {
        if (!alive) return;
        setRaw(text);
        setLog(JSON.parse(text) as Log);
      })
      .catch(() => alive && setFailed(true));
    return () => {
      alive = false;
    };
  }, [link?.url]);

  if (link === null || failed) return <Notice tone="error">{t("logFailed")}</Notice>;
  if (link === undefined || !log) return <p className="text-sm text-ink-3">{t("loadingLog")}</p>;

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(JSON.stringify(JSON.parse(raw), null, 2));
      showSuccess(t("copyJson"));
    } catch {
      // clipboard blocked: nothing else to do
    }
  };
  const download = () => {
    const blob = new Blob([JSON.stringify(JSON.parse(raw), null, 2)], { type: "application/json" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = `claude-${log.kind}-${log.startedAt.replace(/[:.]/g, "-")}.json`;
    a.click();
    URL.revokeObjectURL(a.href);
  };

  const usage = log.response.usage ?? {};
  const citations = (log.response.content ?? []).reduce((n, b) => n + (b.citations?.length ?? 0), 0);
  return (
    <div className="space-y-5">
      <dl className="grid grid-cols-2 gap-x-6 gap-y-2 text-sm sm:grid-cols-3 xl:grid-cols-6">
        <Meta label={t("metaModel")} value={log.response.model ?? log.request.model ?? call.model} />
        <Meta label={t("metaStop")} value={log.response.stop_reason ?? "—"} />
        <Meta label={t("metaDuration")} value={`${fmt.number(log.durationMs / 1000, 1)} s`} />
        <Meta label={t("metaTokens")} value={`${fmt.number(usage.input_tokens ?? 0)} / ${fmt.number(usage.output_tokens ?? 0)}`} />
        <Meta label={t("metaCacheRead")} value={fmt.number(usage.cache_read_input_tokens ?? 0)} />
        <Meta
          label={t("metaCost")}
          value={`${fmt.usd(call.inputCostUsd, 4)} / ${fmt.usd(call.outputCostUsd, 4)} / ${fmt.usd(call.costUsd, 4)}`}
        />
      </dl>

      <section aria-label={t("inputTitle")} className="space-y-3">
        <h3 className="text-sm font-semibold text-ink">{t("inputTitle")}</h3>
        {log.request.system && (
          <Labeled label={t("systemPrompt")}>
            <Pre text={typeof log.request.system === "string" ? log.request.system : blocksText(log.request.system)} collapsible />
          </Labeled>
        )}
        {(log.request.messages ?? []).map((m, i) => (
          <Labeled key={i} label={m.role === "user" ? t("roleUser") : m.role === "assistant" ? t("roleAssistant") : t("roleSystem")}>
            {typeof m.content === "string" ? (
              <Pre text={m.content} />
            ) : (
              <div className="space-y-2">
                {m.content.map((b, j) => (
                  <BlockView key={j} block={b} t={t} />
                ))}
              </div>
            )}
          </Labeled>
        ))}
      </section>

      <section aria-label={t("outputTitle")} className="space-y-3">
        <h3 className="flex items-baseline gap-2 text-sm font-semibold text-ink">
          {t("outputTitle")}
          {citations > 0 && <span className="text-xs font-normal text-ink-3">{t("citations", { count: citations })}</span>}
        </h3>
        <Pre text={blocksText(log.response.content ?? [])} />
      </section>

      <div className="flex flex-wrap gap-2 border-t border-hairline pt-4">
        <Button size="sm" onClick={() => void copy()} icon={<ClipboardDocumentIcon className="h-4 w-4" />}>
          {t("copyJson")}
        </Button>
        <Button size="sm" onClick={download} icon={<ArrowDownTrayIcon className="h-4 w-4" />}>
          {t("downloadJson")}
        </Button>
      </div>
    </div>
  );
}

function blocksText(blocks: Block[]): string {
  return blocks
    .map((b) => (b.type === "text" ? (b.text ?? "") : b.type === "document" ? `[${b.title ?? "document"}]` : ""))
    .filter(Boolean)
    .join("\n\n");
}

function BlockView({ block: b, t }: { block: Block; t: T }) {
  if (b.type === "text") return <Pre text={b.text ?? ""} />;
  if (b.type === "document") {
    // Named group: a plain `group` would also match an open outer Disclosure and hide this hint.
    return (
      <details className="group/doc">
        <summary className="flex cursor-pointer list-none items-center gap-2 rounded-control py-1.5 text-sm focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-flow [&::-webkit-details-marker]:hidden">
          <DataObject className="h-4 w-4 shrink-0 text-ink-2" />
          <span className="min-w-0 flex-1 truncate font-medium text-ink">{b.title ?? t("documentBlock")}</span>
          <span className="text-xs text-ink-3 group-open/doc:hidden">{t("showDocument")}</span>
        </summary>
        <div className="pt-2">
          <Pre text={b.source?.data ?? ""} />
        </div>
      </details>
    );
  }
  return <Pre text={JSON.stringify(b, null, 2)} mono />;
}

function Pre({ text, mono = false, collapsible = false }: { text: string; mono?: boolean; collapsible?: boolean }) {
  const [expanded, setExpanded] = useState(!collapsible || text.length < 1200);
  return (
    <div>
      <pre
        className={cx(
          "overflow-x-auto whitespace-pre-wrap break-words rounded-control border border-hairline bg-surface p-3 text-sm leading-6 text-ink",
          mono ? "font-mono text-xs" : "font-sans",
          !expanded && "max-h-40 overflow-hidden",
        )}
      >
        {text}
      </pre>
      {!expanded && (
        <button type="button" onClick={() => setExpanded(true)} className="mt-1 text-sm font-medium text-flow hover:underline">
          …
        </button>
      )}
    </div>
  );
}

function Labeled({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div>
      <p className="mb-1 text-xs font-medium text-ink-3">{label}</p>
      {children}
    </div>
  );
}

function Meta({ label, value }: { label: string; value: string }) {
  return (
    <div className="min-w-0">
      <dt className="text-xs text-ink-3">{label}</dt>
      <dd className="break-words font-mono text-sm tabular-nums text-ink">{value}</dd>
    </div>
  );
}
