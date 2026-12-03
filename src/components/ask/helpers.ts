/**
 * Pure helpers for the Ask chat: citation markers, cited quotes, source links and short dates.
 * No React here, so they stay easy to reason about (and to test, once src/ has a test runner).
 */
import type { useT } from "@/i18n/I18nProvider";
import type { Doc } from "../../../convex/_generated/dataModel";
import type { Conversation } from "../../../convex/ask";

export type Turn = Doc<"questions">;
export type Source = Turn["sources"][number];
export type Step = NonNullable<Turn["steps"]>[number];
export type AskT = ReturnType<typeof useT<"ask">>;
export type { Conversation };

/** The longest question the backend accepts. */
export const MAX_QUESTION_CHARS = 2000;

export function isWorking(turn: Turn): boolean {
  return turn.status === "pending" || turn.status === "running";
}

/** The URL that opens a conversation: a chat, or an older single question shown as a one-turn chat. */
export function conversationHref(c: Conversation): string {
  return c.chatId ? `/ask?c=${c.chatId}` : `/ask?q=${c.questionId}`;
}

/** Identifies the open conversation: "new", "c:<chatId>" or "q:<questionId>". */
export function conversationKey(c: Conversation): string {
  return c.chatId ? `c:${c.chatId}` : `q:${c.questionId}`;
}

/** Where a source opens: documents by name, specs on the APIs page, graph facts on Connections. */
export function sourceHref(s: Source): string {
  if (s.origin === "graph") return "/connections";
  return s.sourceType === "document" ? `/documents/${encodeURIComponent(s.sourceName)}` : "/apis";
}

/** The DOM id of a source row; turn-scoped so two answers never share an anchor. */
export function sourceDomId(turnId: string, n: number): string {
  return `source-${turnId}-${n}`;
}

/** Cited text arrives as raw markdown (table pipes, bold); show it as plain prose. */
export function cleanQuote(text: string): string {
  return text
    .replace(/\|?\s*:?-{3,}:?\s*(\|\s*:?-{3,}:?\s*)*\|?/g, " ")
    .replace(/\*\*|__|`/g, "")
    .replace(/^#{1,6}\s+/gm, "")
    .replace(/\s*\|\s*/g, " · ")
    .replace(/(\s*·\s*)+/g, " · ")
    .replace(/^\s*·\s*|\s*·\s*$/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

/** The distinct cleaned quotes cited from the source at `index` (0-based, as the server stores it). */
export function quotesFor(turn: Turn, index: number): string[] {
  return [...new Set(turn.citations.filter((c) => c.sourceIndex === index).map((c) => cleanQuote(c.citedText)).filter(Boolean))];
}

/** Runs `fn` on the parts of a markdown string that are not code spans or fences. */
function outsideCode(text: string, fn: (part: string) => string): string {
  return text
    .split(/(```[\s\S]*?```|`[^`\n]*`)/g)
    .map((part, i) => (i % 2 === 1 ? part : fn(part)))
    .join("");
}

const MARKER = /\[(\d{1,2})\](?!\()/g;

/** Turns the server's "[n]" markers into `#source-n` links the chat renders as citation pills. */
export function linkCitations(answer: string, sourceCount: number): string {
  return outsideCode(answer, (part) =>
    part.replace(MARKER, (m, n: string) => (Number(n) >= 1 && Number(n) <= sourceCount ? `[${n}](#source-${n})` : m)),
  );
}

/** The answer as plain copyable text: the "[n]" markers (and the space before them) are dropped. */
export function stripCitations(answer: string, sourceCount: number): string {
  return outsideCode(answer, (part) =>
    part.replace(/[ \t]*\[(\d{1,2})\](?!\()/g, (m, n: string) => (Number(n) >= 1 && Number(n) <= sourceCount ? "" : m)),
  );
}

/** True while the markdown ends inside an unterminated code fence (a streaming answer mid-block). */
export function endsInsideFence(text: string): boolean {
  return (text.match(/```/g)?.length ?? 0) % 2 === 1;
}

export function sourcesLabel(count: number, t: AskT): string {
  return count === 1 ? t("sourcesOne") : t("sourcesMany", { count });
}

/** One agent lookup in words. */
export function stepText(s: Step, t: AskT): string {
  if (s.tool === "read_document") return t("stepRead", { name: s.input });
  if (s.tool === "graph_lookup") return t("stepGraph", { about: s.input });
  return t("stepSearch", { keywords: s.input });
}

/** Where a running turn is: the quiet status line under the question. */
export function progressText(turn: Turn, t: AskT): string {
  if (turn.sources.length > 0) return t("statusFound", { sources: sourcesLabel(turn.sources.length, t) });
  const lastStep = turn.steps?.at(-1);
  if (lastStep) return stepText(lastStep, t);
  return t("statusSearching");
}

/**
 * A coarse phase for screen-reader announcements. Streamed text does not change it, so the
 * live region speaks when the phase changes, not on every chunk.
 */
export function phaseOf(turn: Turn): string {
  if (turn.status === "done") return "done";
  if (turn.status === "error") return "error";
  if (turn.answer !== "") return "writing";
  return turn.sources.length > 0 ? `found:${turn.sources.length}` : "searching";
}

/** "now", "5 min ago", "yesterday", then a short date, in the UI language. Pure: `now` is passed in. */
export function shortWhen(ms: number, now: number, tag: string): string {
  const diff = Math.max(0, now - ms);
  const minutes = Math.floor(diff / 60_000);
  const rtf = new Intl.RelativeTimeFormat(tag, { numeric: "auto", style: "narrow" });
  if (minutes < 1) return rtf.format(0, "second");
  if (minutes < 60) return rtf.format(-minutes, "minute");
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return rtf.format(-hours, "hour");
  const days = Math.floor(hours / 24);
  if (days < 7) return rtf.format(-days, "day");
  const sameYear = new Date(ms).getFullYear() === new Date(now).getFullYear();
  return new Intl.DateTimeFormat(tag, { day: "numeric", month: "short", ...(sameYear ? {} : { year: "numeric" }) }).format(ms);
}
