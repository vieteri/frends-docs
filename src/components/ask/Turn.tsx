"use client";

/**
 * One turn of the chat: the question as a bubble on the right, the answer as plain prose on the
 * left with numbered citation pills, and the sources one click away. While a turn runs, a single
 * quiet status line stands in for the old step bar.
 */
import Link from "next/link";
import { useCallback, useEffect, useId, useMemo, useRef, useState, type ReactNode } from "react";
import ReactMarkdown, { type Components } from "react-markdown";
import remarkGfm from "remark-gfm";
import { useErrorMessage } from "@/lib/useErrorMessage";
import { ArrowPathIcon, CheckIcon, ChevronRightIcon, ClipboardIcon, CodeBracketIcon, ShareIcon } from "@heroicons/react/24/outline";
import { Button, DataObject, DataStore, Disclosure, Notice, Spinner, cx, rowListClass } from "@/components/ui";
import {
  endsInsideFence,
  isWorking,
  linkCitations,
  progressText,
  quotesFor,
  sourceDomId,
  sourceHref,
  sourcesLabel,
  stepText,
  stripCitations,
  type AskT,
  type Source,
  type Turn,
} from "./helpers";

export function TurnView({
  turn,
  isLast,
  onRetry,
  retryDisabled,
  t,
}: {
  turn: Turn;
  isLast: boolean;
  onRetry: (question: string) => void;
  retryDisabled: boolean;
  t: AskT;
}) {
  return (
    <article aria-busy={isWorking(turn)} className="space-y-4">
      <UserBubble text={turn.question} label={t("roleYou")} />
      <AssistantFrame label={t("roleAssistant")}>
        <AssistantBody turn={turn} isLast={isLast} onRetry={onRetry} retryDisabled={retryDisabled} t={t} />
      </AssistantFrame>
    </article>
  );
}

/** The question just sent, shown until the server's own turn arrives. */
export function PendingTurn({ question, t }: { question: string; t: AskT }) {
  return (
    <article aria-busy className="space-y-4">
      <UserBubble text={question} label={t("roleYou")} />
      <AssistantFrame label={t("roleAssistant")}>
        <StatusLine text={t("sending")} />
      </AssistantFrame>
    </article>
  );
}

function UserBubble({ text, label }: { text: string; label: string }) {
  return (
    <div className="flex justify-end">
      <div className="max-w-[85%] whitespace-pre-wrap rounded-task border-stroke border-hairline bg-surface px-4 py-2.5 text-base text-ink [overflow-wrap:anywhere]">
        <span className="sr-only">{label}: </span>
        {text}
      </div>
    </div>
  );
}

function AssistantFrame({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex gap-3">
      <DataStore className="mt-1 h-5 w-5 shrink-0 text-ink-3" />
      <div className="min-w-0 flex-1">
        <span className="sr-only">{label}: </span>
        {children}
      </div>
    </div>
  );
}

/** One line: what the answer is doing right now. Announced separately, so it is not a live region itself. */
function StatusLine({ text }: { text: string }) {
  return (
    <p className="flex items-center gap-2 py-1 text-sm text-ink-2">
      <Spinner className="h-4 w-4 shrink-0 text-ink-3" />
      <span className="min-w-0 truncate">{text}</span>
    </p>
  );
}

const CARET_CLASS = "mx-0.5 inline-block h-4 w-1.5 animate-pulse bg-flow align-middle motion-reduce:animate-none";
const PILL_CLASS =
  "mx-0.5 inline-flex h-5 min-w-5 items-center justify-center rounded-[6px] border border-hairline bg-panel px-1 align-[0.15em] font-mono text-xs font-medium leading-none text-ink-2 no-underline transition-colors duration-150 hover:border-flow hover:text-flow focus-visible:border-flow focus-visible:text-flow";

function AssistantBody({
  turn,
  isLast,
  onRetry,
  retryDisabled,
  t,
}: {
  turn: Turn;
  isLast: boolean;
  onRetry: (question: string) => void;
  retryDisabled: boolean;
  t: AskT;
}) {
  const errorMessage = useErrorMessage();
  const working = isWorking(turn);
  const panelId = useId();
  const sourceCount = turn.sources.length;
  const turnId = turn._id;
  const [open, setOpen] = useState(false);
  const [hovered, setHovered] = useState<number | null>(null);
  const [picked, setPicked] = useState<{ n: number; k: number } | null>(null);
  const reveal = useRef<number | "panel" | null>(null);

  // A citation pill opens the sources and marks the one it points to for a moment.
  const cite = useCallback((n: number) => {
    reveal.current = n;
    setOpen(true);
    setPicked({ n, k: Date.now() });
  }, []);
  useEffect(() => {
    if (picked === null) return;
    const id = window.setTimeout(() => setPicked(null), 2400);
    return () => window.clearTimeout(id);
  }, [picked]);
  // Once the list is open after a click, bring it (or the cited source, with focus) into view.
  useEffect(() => {
    const target = reveal.current;
    if (target === null || !open) return;
    reveal.current = null;
    if (target === "panel") {
      document.getElementById(panelId)?.scrollIntoView({ block: "nearest" });
      return;
    }
    const row = document.getElementById(sourceDomId(turnId, target));
    row?.scrollIntoView({ block: "nearest" });
    row?.querySelector<HTMLElement>("a")?.focus({ preventScroll: true });
  });

  const components = useMemo<Components>(
    () => ({
      a: ({ href, children }) => {
        if (href === "#caret") return <span aria-hidden className={CARET_CLASS} />;
        const m = href?.match(/^#source-(\d+)$/);
        if (m) {
          const n = Number(m[1]);
          return (
            <button
              type="button"
              onClick={() => cite(n)}
              onMouseEnter={() => setHovered(n)}
              onMouseLeave={() => setHovered(null)}
              onFocus={() => setHovered(n)}
              onBlur={() => setHovered(null)}
              aria-label={t("openSource", { n })}
              className={PILL_CLASS}
            >
              {n}
            </button>
          );
        }
        const external = href !== undefined && /^https?:\/\//i.test(href);
        return (
          <a href={href} {...(external ? { target: "_blank", rel: "noopener noreferrer" } : {})}>
            {children}
          </a>
        );
      },
    }),
    [cite, t],
  );

  // While text streams, the caret rides along as a last link so it sits at the end of the last line.
  const markdown = useMemo(() => {
    const linked = linkCitations(turn.answer, sourceCount);
    return working && !endsInsideFence(linked) ? `${linked.trimEnd()} [caret](#caret)` : linked;
  }, [turn.answer, sourceCount, working]);
  const body = useMemo(
    () => (
      <ReactMarkdown remarkPlugins={[remarkGfm]} components={components}>
        {markdown}
      </ReactMarkdown>
    ),
    [markdown, components],
  );

  const activeSource = hovered ?? picked?.n ?? null;
  const finished = turn.status === "done" && turn.answer !== "";

  return (
    <>
      {working && turn.answer === "" && <StatusLine text={progressText(turn, t)} />}
      {turn.answer !== "" && <div className="doc-prose">{body}</div>}

      {turn.status === "error" && (
        <Notice
          tone="error"
          className="mt-3"
          action={
            isLast ? (
              <Button variant="ghost" size="sm" icon={<ArrowPathIcon className="h-4 w-4" />} disabled={retryDisabled} onClick={() => onRetry(turn.question)}>
                {t("retry")}
              </Button>
            ) : undefined
          }
        >
          {turn.error ? errorMessage(turn.error) : t("failed")}
        </Notice>
      )}

      {(finished || open) && (
        <div className="-ml-2 mt-1 flex flex-wrap items-center gap-1">
          {sourceCount > 0 && (
            <Button
              variant="ghost"
              size="sm"
              aria-expanded={open}
              aria-controls={panelId}
              onClick={() => {
                if (!open) reveal.current = "panel";
                setOpen((o) => !o);
              }}
              icon={
                <ChevronRightIcon
                  aria-hidden
                  className={cx("h-4 w-4 shrink-0 transition-transform duration-150 motion-reduce:transition-none", open && "rotate-90")}
                />
              }
            >
              {sourcesLabel(sourceCount, t)}
            </Button>
          )}
          {finished && <CopyButton text={stripCitations(turn.answer, sourceCount)} t={t} />}
        </div>
      )}

      {open && sourceCount > 0 && (
        <div id={panelId} className="mt-2">
          <ol aria-label={t("sourcesTitle")} className={rowListClass}>
            {turn.sources.map((s, i) => (
              <SourceRow key={s.chunkId ?? `${s.sourceId}-${i}`} turnId={turnId} source={s} index={i} quotes={quotesFor(turn, i)} active={activeSource === i + 1} t={t} />
            ))}
          </ol>
          <HowItSearched turn={turn} t={t} />
        </div>
      )}
    </>
  );
}

function SourceRow({
  turnId,
  source: s,
  index,
  quotes,
  active,
  t,
}: {
  turnId: string;
  source: Source;
  index: number;
  quotes: string[];
  active: boolean;
  t: AskT;
}) {
  const graph = s.origin === "graph";
  const Icon = graph ? ShareIcon : s.sourceType === "document" ? DataObject : CodeBracketIcon;
  return (
    <li id={sourceDomId(turnId, index + 1)} className={cx("scroll-mt-4 px-2 py-2.5 transition-colors duration-200", active && "bg-flow-soft")}>
      <div className="flex items-start gap-2.5">
        <span className="mt-0.5 w-5 shrink-0 text-right font-mono text-xs text-ink-3">{index + 1}</span>
        <Icon aria-hidden className="mt-1 h-4 w-4 shrink-0 text-ink-3" />
        <div className="min-w-0 flex-1">
          <p className="[overflow-wrap:anywhere]">
            <Link href={sourceHref(s)} className="font-medium text-ink underline decoration-hairline underline-offset-4 hover:decoration-flow">
              {graph ? t("sourceGraph") : s.sourceName}
            </Link>
            {!graph && <span className="sr-only"> ({s.sourceType === "document" ? t("sourceDocument") : t("sourceSpec")})</span>}
          </p>
          {s.heading && <p className="line-clamp-2 text-sm text-ink-3">{s.heading}</p>}
          {quotes.map((q, j) => (
            <blockquote key={j} title={q} className="mt-1 line-clamp-2 text-sm text-ink-2">
              {q}
            </blockquote>
          ))}
        </div>
      </div>
    </li>
  );
}

/** The search keywords and the agent's lookups: debugging help, kept out of the way. */
function HowItSearched({ turn, t }: { turn: Turn; t: AskT }) {
  const steps = turn.steps ?? [];
  if (turn.keywords.length === 0 && steps.length === 0) return null;
  return (
    <Disclosure summary={t("howSearched")} className="mt-3">
      {steps.length > 0 && (
        <ol aria-label={t("stepsLabel")} className="space-y-1 text-sm text-ink-2">
          {steps.map((s, i) => (
            <li key={i} className="flex flex-wrap items-baseline gap-x-2">
              <span className="text-ink-3">{i + 1}.</span>
              <span>{stepText(s, t)}</span>
              <span className="text-ink-3">· {t("stepResults", { count: s.results })}</span>
            </li>
          ))}
        </ol>
      )}
      {turn.keywords.length > 0 && (
        <ul aria-label={t("keywordsLabel")} className={cx("flex flex-wrap gap-1.5", steps.length > 0 && "mt-3")}>
          {turn.keywords.map((k) => (
            <li key={k} className="rounded-[6px] border border-hairline bg-surface px-2 py-0.5 font-mono text-xs text-ink-2">
              {k}
            </li>
          ))}
        </ul>
      )}
    </Disclosure>
  );
}

function CopyButton({ text, t }: { text: string; t: AskT }) {
  const [state, setState] = useState<"idle" | "copied" | "failed">("idle");
  useEffect(() => {
    if (state === "idle") return;
    const id = window.setTimeout(() => setState("idle"), 1800);
    return () => window.clearTimeout(id);
  }, [state]);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text);
      setState("copied");
    } catch {
      setState("failed");
    }
  };
  return (
    <>
      <Button
        variant="ghost"
        size="sm"
        onClick={() => void copy()}
        icon={state === "copied" ? <CheckIcon aria-hidden className="h-4 w-4" /> : <ClipboardIcon aria-hidden className="h-4 w-4" />}
      >
        {state === "copied" ? t("copied") : state === "failed" ? t("copyFailed") : t("copy")}
      </Button>
      <span role="status" className="sr-only">
        {state === "copied" ? t("copied") : ""}
      </span>
    </>
  );
}
