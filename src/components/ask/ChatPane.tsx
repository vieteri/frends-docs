"use client";

/**
 * The open conversation: the thread that scrolls by itself, the composer under it, and the logic
 * between them (sending, the just-sent question, keeping the thread pinned to the latest text).
 * It is mounted once and stays mounted while the URL moves from /ask to /ask?c=…, so the composer
 * keeps its text and focus. It knows nothing of Convex: `Chat` feeds it the turns and `ask`.
 */
import Link from "next/link";
import { useEffect, useLayoutEffect, useRef, useState, type RefObject } from "react";
import { ArrowDownIcon } from "@heroicons/react/24/outline";
import { Button, DataStore, Notice, SkeletonRows, buttonClass } from "@/components/ui";
import { useT } from "@/i18n/I18nProvider";
import { useErrorMessage } from "@/lib/useErrorMessage";
import type { Id } from "../../../convex/_generated/dataModel";
import { Composer } from "./Composer";
import { isWorking, phaseOf, progressText, type AskT, type Turn } from "./helpers";
import { PendingTurn, TurnView } from "./Turn";

/** Within this many pixels of the bottom counts as "reading the latest". */
const NEAR_BOTTOM_PX = 80;
const EXAMPLES = ["example1", "example2", "example3", "example4"] as const;

/**
 * The question just sent, drawn at once so the thread never flashes empty. It belongs to the
 * conversation it was sent from (`from`) and to the chat it created (`to`), and is dropped once
 * the server's own turn (`questionId`) shows up.
 */
type Pending = { question: string; from: string; to: string | null; questionId: Id<"questions"> | null };

/** Sends a question into the open conversation (or starts one) and says which chat it landed in. */
export type AskFn = (question: string) => Promise<{ chatId: string; questionId: Id<"questions"> }>;

export function ChatPane({
  convKey,
  loaded,
  ask,
  onOpenChat,
  composerRef,
}: {
  /** "new", "c:<chatId>" or "q:<questionId>". */
  convKey: string;
  /** The turns, oldest first. undefined = loading, null = not available. */
  loaded: Turn[] | null | undefined;
  ask: AskFn;
  /** A question started or moved to this chat: the URL should follow. */
  onOpenChat: (chatId: string) => void;
  composerRef: RefObject<HTMLTextAreaElement | null>;
}) {
  const t = useT("ask");
  const errorMessage = useErrorMessage();

  const turns: Turn[] = loaded ?? [];
  const last = turns.at(-1) ?? null;

  const [draft, setDraft] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [pending, setPending] = useState<Pending | null>(null);
  const [away, setAway] = useState(false);
  const submittingRef = useRef(false);
  const scrollRef = useRef<HTMLDivElement>(null);
  const stick = useRef(true);
  const stuckTo = useRef<string | null>(null);

  // Switching conversations resets what belonged to the old one (adjusting state while rendering).
  const [shownKey, setShownKey] = useState(convKey);
  if (shownKey !== convKey) {
    setShownKey(convKey);
    setAway(false);
    setSubmitError(null);
    if (pending !== null && pending.to !== convKey) setPending(null);
  }

  // Desktop: the box is ready to type in. (Touch devices keep their keyboard closed.)
  useEffect(() => {
    if (window.matchMedia("(pointer: fine)").matches) composerRef.current?.focus();
  }, [composerRef]);

  const pendingShown =
    pending !== null &&
    (pending.from === convKey || pending.to === convKey) &&
    !(pending.questionId !== null && turns.some((x) => x._id === pending.questionId));
  const waiting = pendingShown || (last !== null && isWorking(last));
  const canSend = draft.trim() !== "" && !waiting && !submitting;

  const send = async (raw: string, fromComposer: boolean) => {
    const question = raw.trim();
    if (question === "" || submittingRef.current || waiting) return;
    submittingRef.current = true;
    setSubmitting(true);
    setSubmitError(null);
    stick.current = true;
    setAway(false);
    if (fromComposer) setDraft("");
    const mine: Pending = { question, from: convKey, to: null, questionId: null };
    setPending(mine);
    try {
      const res = await ask(question);
      const to = `c:${res.chatId}`;
      setPending((p) => (p === mine ? { ...mine, to, questionId: res.questionId } : p));
      if (to !== convKey) onOpenChat(res.chatId);
    } catch (err) {
      setPending((p) => (p === mine ? null : p));
      setSubmitError(errorMessage(err));
      if (fromComposer) setDraft((d) => (d === "" ? question : d));
    } finally {
      submittingRef.current = false;
      setSubmitting(false);
      if (fromComposer) composerRef.current?.focus();
    }
  };

  // Keep the thread on the latest text, but only for a reader who is already at the bottom.
  const onScroll = () => {
    const el = scrollRef.current;
    if (!el) return;
    const near = el.scrollHeight - el.scrollTop - el.clientHeight < NEAR_BOTTOM_PX;
    stick.current = near;
    setAway(!near);
  };
  const jumpToLatest = () => {
    const el = scrollRef.current;
    if (!el) return;
    stick.current = true;
    el.scrollTop = el.scrollHeight;
    setAway(false);
  };
  const isLoaded = loaded !== undefined;
  const lastId = last?._id ?? null;
  const lastLength = last?.answer.length ?? 0;
  const lastStatus = last?.status ?? null;
  const lastSources = last?.sources.length ?? 0;
  useLayoutEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    if (isLoaded && stuckTo.current !== convKey) {
      // A conversation just opened: start at its end.
      stuckTo.current = convKey;
      stick.current = true;
    }
    if (stick.current) el.scrollTop = el.scrollHeight;
  }, [convKey, isLoaded, turns.length, lastId, lastLength, lastStatus, lastSources, pendingShown]);

  // Screen readers hear phase changes ("Found 9 sources", "Answer ready"), never the streamed text.
  const phase = last ? phaseOf(last) : null;
  const [live, setLive] = useState<{ id: string | null; phase: string | null; text: string }>({ id: null, phase: null, text: "" });
  if (live.id !== lastId || live.phase !== phase) {
    setLive({ id: lastId, phase, text: announcement(last, phase, live, t) });
  }

  if (loaded === null) return <Gone />;

  const empty = isLoaded && turns.length === 0 && !pendingShown;
  return (
    <>
      <div className="relative min-h-0 flex-1">
        <div
          ref={scrollRef}
          onScroll={onScroll}
          role="log"
          aria-live="off"
          aria-label={t("threadLabel")}
          tabIndex={0}
          className="absolute inset-0 overflow-y-auto overscroll-contain"
        >
          <div className="mx-auto flex min-h-full w-full max-w-3xl flex-col px-4 py-6 sm:px-6">
            {empty ? (
              <EmptyChat onPick={(question) => void send(question, false)} t={t} />
            ) : (
              <>
                <h1 className="sr-only">{t("title")}</h1>
                {!isLoaded && !pendingShown ? (
                  <SkeletonRows rows={3} />
                ) : (
                  <div className="space-y-8">
                    {turns.map((turn, i) => (
                      <TurnView
                        key={turn._id}
                        turn={turn}
                        isLast={i === turns.length - 1}
                        onRetry={(question) => void send(question, false)}
                        retryDisabled={waiting || submitting}
                        t={t}
                      />
                    ))}
                    {pendingShown && pending && <PendingTurn question={pending.question} t={t} />}
                  </div>
                )}
              </>
            )}
          </div>
        </div>
        {away && (
          <div className="pointer-events-none absolute inset-x-0 bottom-3 flex justify-center">
            <Button
              variant="secondary"
              size="sm"
              icon={<ArrowDownIcon aria-hidden className="h-4 w-4" />}
              onClick={jumpToLatest}
              className="pointer-events-auto shadow-pop"
            >
              {t("jumpToLatest")}
            </Button>
          </div>
        )}
      </div>
      <p role="status" aria-live="polite" className="sr-only">
        {live.text}
      </p>
      <Composer
        value={draft}
        onChange={setDraft}
        onSend={() => void send(draft, true)}
        canSend={canSend}
        waiting={waiting}
        submitting={submitting}
        error={submitError}
        followUp={turns.length > 0 || pendingShown}
        textareaRef={composerRef}
        t={t}
      />
    </>
  );
}

function announcement(
  last: Turn | null,
  phase: string | null,
  before: { id: string | null; phase: string | null },
  t: AskT,
): string {
  if (last === null || phase === null) return "";
  if (phase === "searching") return t("statusSearching");
  if (phase.startsWith("found:")) return progressText(last, t);
  if (phase === "writing") return t("writing");
  // "Answer ready" only when this session watched the turn finish, not when a finished one opens.
  if (phase === "done" && before.id === last._id && before.phase !== null && before.phase !== "done") return t("answerReady");
  return "";
}

function EmptyChat({ onPick, t }: { onPick: (question: string) => void; t: AskT }) {
  return (
    <div className="my-auto flex flex-col items-center py-8 text-center">
      <DataStore aria-hidden className="mb-4 h-10 w-10 text-ink-3" />
      <h1 className="text-2xl font-semibold tracking-tight text-ink">{t("title")}</h1>
      <p className="mt-2 max-w-md text-base text-ink-2">{t("description")}</p>
      <ul aria-label={t("examplesLabel")} className="mt-6 flex flex-wrap justify-center gap-2">
        {EXAMPLES.map((key) => (
          <li key={key} className="max-w-full">
            <button
              type="button"
              onClick={() => onPick(t(key))}
              className="max-w-full rounded-control border-stroke border-dashed border-line/40 bg-surface px-3 py-1.5 text-left text-sm text-ink-2 transition-colors duration-150 hover:border-flow hover:text-ink"
            >
              {t(key)}
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}

/** A conversation that is missing, someone else's, or not a valid id: say so and offer a fresh start. */
export function Gone() {
  const t = useT("ask");
  return (
    <div className="flex min-h-0 flex-1 items-center justify-center overflow-y-auto px-4 py-8">
      <div className="w-full max-w-md space-y-4 text-center">
        <h1 className="sr-only">{t("title")}</h1>
        <Notice className="text-left">{t("gone")}</Notice>
        <Link href="/ask" scroll={false} prefetch={false} className={buttonClass("secondary")}>
          {t("newChat")}
        </Link>
      </div>
    </div>
  );
}
