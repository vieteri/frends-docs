/**
 * T041 — The Ask core, shared by `ask.answer` (UI) and the eval harness (spec viet/archive/SPEC-best-rag.md).
 * One function, so what the eval measures is exactly what users get.
 *
 * Mode "pipeline" (today's behaviour): one Claude keyword call → BM25 over chunks →
 * up to 8 chunks as citable document blocks → one cited answer.
 */
import { answerLanguageNote } from "./language";
import type Anthropic from "@anthropic-ai/sdk";
import type { ActionCtx } from "../_generated/server";
import { internal } from "../_generated/api";
import type { Doc, Id } from "../_generated/dataModel";
import type { ChunkHit } from "../retrieval";
import { callClaude, messageText, type CallClaudeOptions, type UsageKind } from "./claude";
import { extractQueryKeywords } from "./keywords";
import { mentionedDocs } from "./evalScore";
import { buildIndex, findEntities, renderFacts } from "./graphFacts";
import type { AnswerContext } from "../answerData";
import { answerWithAgent } from "./agent";

export const ASK_MODES = ["pipeline", "pipelinePlus", "agent"] as const;
export type AskMode = (typeof ASK_MODES)[number];

/** Chunks sent to Claude as document blocks. */
export const HIT_LIMIT = 8;
/** pipelinePlus: chunks of a named document put first (per document, at most 2 documents), and the total cap. */
const NAMED_PER_DOC = 4;
const PLUS_LIMIT = 10;
export const GRAPH_SOURCE_NAME = "Connections";
export const GRAPH_SOURCE_TITLE = "Connections graph — dependency facts read from the process exports";
export const NO_MATCH_ANSWER = "En löytänyt aiheeseen liittyviä dokumentteja. (No matching documents found.)";
export const ANSWER_SYSTEM = [
  "You answer questions about Frends integrations and APIs.",
  "Use only the documents provided in the user's message. Do not add facts from outside them.",
  "If the documents do not contain the answer, say so clearly instead of guessing.",
  "Answer in the same language as the question (often Finnish). Be concise and use markdown.",
  "The Connections graph facts are written in English: restate them in the question's language instead of copying their sentences.",
  "When the facts list integrations, name every one of them.",
].join("\n");
/** Round 16: added to ANSWER_SYSTEM only when the question continues a conversation. */
export const CHAT_SYSTEM_NOTE =
  "Earlier turns of this conversation come before the last message. Use them only to understand what the question refers to (for example \"it\" or \"that integration\"); take every fact from the documents in the last message.";

/** Round 16: an earlier finished turn of the same conversation. */
export type ChatTurn = { question: string; answer: string };
/** Earlier turns sent to the answer call as prior messages. */
export const HISTORY_TURNS = 6;
/** Characters kept of each earlier answer (then "…"). */
export const HISTORY_ANSWER_CHARS = 1500;
/** Earlier questions added to the retrieval text, so "and its variables?" finds the same integration. */
export const RETRIEVAL_TURNS = 2;

export type AnswerSource = Doc<"questions">["sources"][number];
export type AnswerCitation = Doc<"questions">["citations"][number];

export type AnswerResult = {
  /** Agent mode: the lookups Claude made. */
  steps?: Array<{ tool: string; input: string; results: number }>;
  keywords: string[];
  sources: AnswerSource[];
  citations: AnswerCitation[];
  /** Final answer with "[n]" citation markers. */
  answer: string;
};

export type AnswerHooks = {
  onKeywords?: (keywords: string[]) => Promise<void>;
  onSources?: (sources: AnswerSource[]) => Promise<void>;
  /** Streamed answer text. */
  onText?: (delta: string) => void;
  /** Agent mode: text streamed before a tool call is discarded. */
  onReset?: () => Promise<void>;
  /** Agent mode: the lookups made so far. */
  onSteps?: (steps: Array<{ tool: string; input: string; results: number }>) => Promise<void>;
};

/** The mode Ask uses: `ASK_MODE` env when it names a known mode, else "pipelinePlus" (eval winner, T046). */
export function defaultAskMode(): AskMode {
  const env = process.env.ASK_MODE;
  return (ASK_MODES as readonly string[]).includes(env ?? "") ? (env as AskMode) : "pipelinePlus";
}

export async function answerQuestion(
  ctx: ActionCtx,
  args: {
    userId: string;
    /** Round 17: the space answered from (the question row's space; null = unscoped). */
    spaceId: Id<"spaces"> | null;
    question: string;
    mode: AskMode;
    /** Usage kinds for the two calls; the eval passes "eval" for both. */
    kinds?: { keywords: UsageKind; answer: UsageKind };
    hooks?: AnswerHooks;
    /** Round 16: earlier turns of the conversation, oldest first. None (the eval) keeps every call as before. */
    history?: ChatTurn[];
  },
): Promise<AnswerResult> {
  const kinds = args.kinds ?? { keywords: "keywords", answer: "answer" };
  const hooks = args.hooks ?? {};
  const history = recentTurns(args.history ?? []);
  const lookup = retrievalText(args.question, history);

  if (args.mode === "agent") {
    // The first turn counts toward the per-minute limit; follow-up turns of the same answer don't.
    return answerWithAgent(ctx, {
      userId: args.userId,
      spaceId: args.spaceId,
      question: args.question,
      kinds: { first: kinds.answer, next: kinds.answer === "eval" ? "eval" : "agent" },
      hooks,
      priorMessages: historyMessages(history),
    });
  }

  const keywords = await extractQueryKeywords(ctx, {
    userId: args.userId,
    spaceId: args.spaceId,
    text: lookup,
    kind: kinds.keywords,
  });
  await hooks.onKeywords?.(keywords);

  const hits: ChunkHit[] = await ctx.runQuery(internal.retrieval.searchChunks, {
    userId: args.userId,
    spaceId: args.spaceId,
    keywords,
    limit: HIT_LIMIT,
  });

  let chunks = hits;
  let facts = "";
  if (args.mode === "pipelinePlus") {
    const data: AnswerContext = await ctx.runQuery(internal.answerData.context, { spaceId: args.spaceId });
    // A question that names a document reads that document first (its overview sections).
    const named = mentionedDocs(lookup, data.docs.map((d) => d.name)).slice(0, 2);
    const namedIds = data.docs.filter((d) => named.includes(d.name)).map((d) => d.documentId);
    const namedChunks: ChunkHit[] = namedIds.length
      ? await ctx.runQuery(internal.answerData.docChunks, { documentIds: namedIds, perDoc: NAMED_PER_DOC, spaceId: args.spaceId })
      : [];
    const seen = new Set<string>();
    chunks = [...namedChunks, ...hits].filter((h) => !seen.has(h._id) && Boolean(seen.add(h._id))).slice(0, PLUS_LIMIT);
    // Relational facts from the dependency graph for the entities the question is about.
    const index = buildIndex(data.docs, data.edges, data.systems);
    facts = renderFacts(findEntities(lookup, index), index);
  }

  if (chunks.length === 0 && !facts) return { keywords, sources: [], citations: [], answer: NO_MATCH_ANSWER };

  const sources: AnswerSource[] = [
    ...(facts ? [graphSource()] : []),
    ...chunks.map((h) => ({
      chunkId: h._id,
      sourceType: h.sourceType,
      sourceId: h.sourceId,
      sourceName: h.sourceName,
      heading: h.heading,
    })),
  ];
  await hooks.onSources?.(sources);

  const message = await callClaude(ctx, {
    userId: args.userId,
    kind: kinds.answer,
    spaceId: args.spaceId,
    params: answerParams(args.question, chunks, facts, history),
    ...(hooks.onText ? { onText: hooks.onText } : {}),
  });
  return { keywords, sources, citations: citationsOf(message), answer: answerWithMarkers(message) };
}

export function graphSource(): AnswerSource {
  return { sourceType: "document", sourceId: "graph", sourceName: GRAPH_SOURCE_NAME, heading: "", origin: "graph" };
}

/** The last HISTORY_TURNS turns that have an answer, oldest first. */
function recentTurns(history: ChatTurn[]): ChatTurn[] {
  return history.filter((turn) => turn.question.trim() !== "" && turn.answer.trim() !== "").slice(-HISTORY_TURNS);
}

/**
 * What retrieval reads: the question itself, then (in a conversation) the last RETRIEVAL_TURNS earlier
 * questions, newest first, so a follow-up like "which variables does it use?" finds the same integration.
 * Without history it is the question unchanged.
 */
export function retrievalText(question: string, history: ChatTurn[]): string {
  const earlier = history.slice(-RETRIEVAL_TURNS).reverse().map((turn) => turn.question.trim());
  return earlier.length === 0 ? question : `${question}\n\nEarlier in this conversation: ${earlier.join(" / ")}`;
}

/** Earlier turns as alternating user/assistant messages: citation markers stripped, long answers cut. */
export function historyMessages(history: ChatTurn[]): Anthropic.MessageParam[] {
  return history.flatMap((turn): Anthropic.MessageParam[] => {
    const answer = turn.answer.replace(/\[\d+\]/g, "").trim();
    const cut = answer.length > HISTORY_ANSWER_CHARS ? `${answer.slice(0, HISTORY_ANSWER_CHARS).trimEnd()}…` : answer;
    return [
      { role: "user", content: turn.question.trim() },
      { role: "assistant", content: cut },
    ];
  });
}

/** The explicit answer-language instruction as a trailing text block, when the question's language is clear. */
function languageBlock(question: string) {
  const note = answerLanguageNote(question);
  return note ? [{ type: "text" as const, text: note }] : [];
}

/** One document block per hit (in hit order, so citation document_index maps to sources), then the question. */
function answerParams(question: string, hits: ChunkHit[], facts = "", history: ChatTurn[] = []): CallClaudeOptions["params"] {
  return {
    max_tokens: 4096,
    output_config: { effort: "low" },
    system: history.length === 0 ? ANSWER_SYSTEM : `${ANSWER_SYSTEM}\n${CHAT_SYSTEM_NOTE}`,
    messages: [
      ...historyMessages(history),
      {
        role: "user",
        content: [
          ...(facts
            ? [
                {
                  type: "document" as const,
                  source: { type: "text" as const, media_type: "text/plain" as const, data: facts },
                  title: GRAPH_SOURCE_TITLE,
                  citations: { enabled: true },
                },
              ]
            : []),
          ...hits.map((h) => ({
            type: "document" as const,
            source: { type: "text" as const, media_type: "text/plain" as const, data: h.text },
            title: `${h.sourceName} — ${h.heading}`,
            // The API rejects an empty context (400), and some chunks have no summary.
            ...(h.summary.trim() ? { context: h.summary } : {}),
            citations: { enabled: true },
          })),
          { type: "text" as const, text: question },
          ...languageBlock(question),
        ],
      },
    ],
  };
}

/**
 * The final answer text with numbered citation markers: after each cited text block,
 * "[n]" for every distinct source it cites (1-based, the order of `sources`).
 * The page turns the markers into links to the numbered source rows.
 */
export function answerWithMarkers(message: Anthropic.Message): string {
  let out = "";
  for (const block of message.content) {
    if (block.type !== "text") continue;
    const indices = new Set<number>();
    for (const c of block.citations ?? []) {
      if ("document_index" in c) indices.add(c.document_index);
    }
    if (indices.size === 0) {
      out += block.text;
      continue;
    }
    const markers = [...indices].sort((a, b) => a - b).map((i) => `[${i + 1}]`).join("");
    // Put the marker before any trailing whitespace so it hugs the cited sentence.
    const trailing = block.text.match(/\s*$/)?.[0] ?? "";
    out += block.text.slice(0, block.text.length - trailing.length) + markers + trailing;
  }
  return out || messageText(message);
}

export function citationsOf(message: Anthropic.Message): AnswerCitation[] {
  const out: AnswerCitation[] = [];
  for (const block of message.content) {
    if (block.type !== "text" || !block.citations) continue;
    for (const c of block.citations) {
      if ("document_index" in c && "cited_text" in c) {
        out.push({ sourceIndex: c.document_index, citedText: c.cited_text });
      }
    }
  }
  return out;
}

