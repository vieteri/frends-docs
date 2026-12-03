/**
 * T045 — Agentic Ask (spec viet/archive/SPEC-best-rag.md): Claude decides what to look up with three
 * read-only tools and answers from `search_result` blocks, which keeps citations working.
 *
 * Tools take no user id from Claude: the server passes the caller's id, so spec visibility
 * rules hold. Caps: MAX_TOOL_TURNS lookups rounds, then one forced final answer turn.
 */
import { answerLanguageNote } from "./language";
import type Anthropic from "@anthropic-ai/sdk";
import type { ActionCtx } from "../_generated/server";
import { internal } from "../_generated/api";
import type { Id } from "../_generated/dataModel";
import type { ChunkHit } from "../retrieval";
import type { AnswerContext } from "../answerData";
import { callClaude, messageText, type UsageKind } from "./claude";
import { KEYWORD_RULES, MAX_QUERY_TERMS, normalizeKeywords } from "./keywords";
import { buildIndex, findEntities, renderFacts, type GraphIndex } from "./graphFacts";
import { idOf } from "./evalScore";
import type { AnswerCitation, AnswerHooks, AnswerResult, AnswerSource } from "./answer";

const MAX_TOOL_TURNS = 3;
const SEARCH_LIMIT = 6;
const READ_CHUNKS = 8;
const READ_CHARS = 16000;
const MAX_SOURCES = 12;
const CATALOG_LIMIT = 300;

type Step = { tool: string; input: string; results: number };
type Sent = AnswerSource;

const TOOLS: Anthropic.Tool[] = [
  {
    name: "search_archive",
    description:
      "Full-text search over the archived integration documents and the user's OpenAPI specs. " +
      "Returns the best-matching sections. Use it for how/what/why questions.\n" +
      KEYWORD_RULES,
    strict: true,
    input_schema: {
      type: "object",
      properties: { keywords: { type: "array", items: { type: "string" }, description: `1-${MAX_QUERY_TERMS} lowercase base-form keywords, most important first` } },
      required: ["keywords"],
      additionalProperties: false,
    },
  },
  {
    name: "read_document",
    description: "Reads one archived integration document by its name or integration id (e.g. \"INT140.02\"). Use it when the question names an integration.",
    strict: true,
    input_schema: {
      type: "object",
      properties: { name: { type: "string", description: "Document name or integration id from the catalog" } },
      required: ["name"],
      additionalProperties: false,
    },
  },
  {
    name: "graph_lookup",
    description:
      "Exact facts from the dependency graph built from the process exports: which integrations use an environment group / system, " +
      "call a subprocess or host, and an integration's triggers, environment groups, subprocesses, outbound calls and callers. " +
      "Use it first for 'which integrations use/call/connect X' and 'what is affected if X changes'.",
    strict: true,
    input_schema: {
      type: "object",
      properties: { about: { type: "string", description: "An environment group, system, subprocess, host or integration name" } },
      required: ["about"],
      additionalProperties: false,
    },
  },
];

function systemPrompt(data: AnswerContext, index: GraphIndex): string {
  const catalog = data.docs
    .slice(0, CATALOG_LIMIT)
    .map((d) => `- ${d.name}${d.description ? ` — ${d.description.replace(/\s+/g, " ").slice(0, 160)}` : ""}`)
    .join("\n");
  const groups = index.groups
    .map((g) => {
      const s = index.systems.get(g);
      return s?.status === "confirmed" && s.name ? `${g} (${s.name})` : g;
    })
    .join(", ");
  const subs = index.subprocesses.map((s) => s.label).join("; ");
  return [
    "You answer questions about a team's Frends integration archive (integration documents in Finnish, plus OpenAPI specs).",
    "Look things up with the tools before answering; never answer from memory. Don't write anything before your tool calls.",
    "- Question names an integration → read_document.",
    "- 'Which integrations use / call / connect X', 'what breaks if X changes' → graph_lookup first (exact), then search_archive for details if needed.",
    "- Other questions → search_archive with base-form keywords in Finnish and English.",
    `Use at most ${MAX_TOOL_TURNS} rounds of lookups.`,
    "Answer only from the tool results and cite them. If they don't contain the answer, say clearly that the archive doesn't cover it.",
    "Answer in the same language as the question. Be concise and use markdown. When listing integrations, list every one the results name.",
    "",
    "Archived integrations:",
    catalog,
    "",
    `Environment groups: ${groups || "(none)"}`,
    `Shared subprocesses: ${subs || "(none)"}`,
  ].join("\n");
}

function chunkResult(h: ChunkHit): Anthropic.SearchResultBlockParam {
  return {
    type: "search_result",
    source: `chunk:${h._id}`,
    title: `${h.sourceName} — ${h.heading}`,
    content: [{ type: "text", text: h.text || h.summary || h.heading }],
    citations: { enabled: true },
  };
}

function chunkSource(h: ChunkHit): Sent {
  return { chunkId: h._id, sourceType: h.sourceType, sourceId: h.sourceId, sourceName: h.sourceName, heading: h.heading };
}

/** Resolves a document by exact name, integration id, or a unique case-insensitive substring. */
export function resolveDocument(name: string, docs: AnswerContext["docs"]): AnswerContext["docs"][number] | null {
  const n = name.trim().toLowerCase();
  if (!n) return null;
  const exact = docs.find((d) => d.name.toLowerCase() === n);
  if (exact) return exact;
  const byId = docs.filter((d) => idOf(d.name)?.toLowerCase() === (idOf(name)?.toLowerCase() ?? n));
  if (byId.length > 0) return byId.sort((a, b) => b.name.length - a.name.length)[0]!;
  const partial = docs.filter((d) => d.name.toLowerCase().includes(n) || n.includes(d.name.toLowerCase()));
  return partial.length === 1 ? partial[0]! : null;
}

type ToolOutcome = { content: NonNullable<Anthropic.ToolResultBlockParam["content"]>; sent: Sent[]; step: Step; keywords?: string[] };

async function runTool(
  ctx: ActionCtx,
  userId: string,
  spaceId: Id<"spaces"> | null,
  data: AnswerContext,
  index: GraphIndex,
  block: Anthropic.ToolUseBlock,
): Promise<ToolOutcome> {
  const input = (block.input ?? {}) as Record<string, unknown>;
  if (block.name === "search_archive") {
    const keywords = normalizeKeywords(Array.isArray(input.keywords) ? input.keywords.map(String) : [], MAX_QUERY_TERMS);
    const hits: ChunkHit[] = keywords.length
      ? await ctx.runQuery(internal.retrieval.searchChunks, { userId, spaceId, keywords, limit: SEARCH_LIMIT })
      : [];
    const step = { tool: "search_archive", input: keywords.join(" "), results: hits.length };
    if (hits.length === 0) return { content: [{ type: "text", text: "No matching sections." }], sent: [], step, keywords };
    return { content: hits.map(chunkResult), sent: hits.map(chunkSource), step, keywords };
  }
  if (block.name === "read_document") {
    const name = String(input.name ?? "");
    const doc = resolveDocument(name, data.docs);
    const step = { tool: "read_document", input: doc?.name ?? name, results: 0 };
    if (!doc) {
      return { content: [{ type: "text", text: `No archived document matches "${name}". Use a name from the catalog.` }], sent: [], step };
    }
    const chunks: ChunkHit[] = await ctx.runQuery(internal.answerData.docChunks, { documentIds: [doc.documentId as Id<"documents">], perDoc: READ_CHUNKS, spaceId });
    let chars = 0;
    const kept = chunks.filter((c) => (chars += c.text.length) <= READ_CHARS || chars === c.text.length);
    step.results = kept.length;
    if (kept.length === 0) return { content: [{ type: "text", text: `"${doc.name}" has no indexed text yet.` }], sent: [], step };
    return { content: kept.map(chunkResult), sent: kept.map(chunkSource), step };
  }
  if (block.name === "graph_lookup") {
    const about = String(input.about ?? "");
    const entities = findEntities(about, index);
    const step = { tool: "graph_lookup", input: about, results: entities.length };
    if (entities.length === 0) {
      return {
        content: [{ type: "text", text: `Nothing in the dependency graph matches "${about}". Known environment groups: ${index.groups.join(", ")}.` }],
        sent: [],
        step,
      };
    }
    const results: Anthropic.SearchResultBlockParam[] = entities.map((e) => ({
      type: "search_result",
      source: `graph:${e.key}`,
      title: `Connections — ${e.label}`,
      content: [{ type: "text", text: renderFacts([e], index) }],
      citations: { enabled: true },
    }));
    const sent: Sent[] = entities.map((e) => ({ sourceType: "document", sourceId: "graph", sourceName: "Connections", heading: e.label, origin: "graph" }));
    return { content: results, sent, step };
  }
  return { content: [{ type: "text", text: `Unknown tool ${block.name}.` }], sent: [], step: { tool: block.name, input: "", results: 0 } };
}

export async function answerWithAgent(
  ctx: ActionCtx,
  args: {
    userId: string;
    /** Round 17: the space answered from (null = unscoped). */
    spaceId: Id<"spaces"> | null;
    question: string;
    kinds: { first: UsageKind; next: UsageKind };
    hooks: AnswerHooks & { onReset?: () => Promise<void>; onSteps?: (steps: Step[]) => Promise<void> };
    /** Round 16: earlier conversation turns as user/assistant messages, before this question. */
    priorMessages?: Anthropic.MessageParam[];
  },
): Promise<AnswerResult & { steps: Step[] }> {
  const data: AnswerContext = await ctx.runQuery(internal.answerData.context, { spaceId: args.spaceId });
  const index = buildIndex(data.docs, data.edges, data.systems);
  const system = systemPrompt(data, index);
  const note = answerLanguageNote(args.question);
  const messages: Anthropic.MessageParam[] = [
    ...(args.priorMessages ?? []),
    { role: "user", content: note ? [{ type: "text", text: args.question }, { type: "text", text: note }] : args.question },
  ];
  const sent: Sent[] = [];
  const steps: Step[] = [];
  const keywords: string[] = [];

  let final: Anthropic.Message | null = null;
  for (let turn = 0; turn <= MAX_TOOL_TURNS; turn++) {
    const lastTurn = turn === MAX_TOOL_TURNS;
    const message = await callClaude(ctx, {
      userId: args.userId,
      kind: turn === 0 ? args.kinds.first : args.kinds.next,
      spaceId: args.spaceId,
      params: {
        max_tokens: 4096,
        output_config: { effort: "low" },
        system: [{ type: "text", text: system, cache_control: { type: "ephemeral" } }],
        tools: TOOLS,
        ...(lastTurn ? { tool_choice: { type: "none" as const } } : {}),
        messages,
      },
      ...(args.hooks.onText ? { onText: args.hooks.onText } : {}),
    });
    const toolUses = message.content.filter((b): b is Anthropic.ToolUseBlock => b.type === "tool_use");
    if (message.stop_reason !== "tool_use" || toolUses.length === 0) {
      final = message;
      break;
    }
    // Text streamed before the tool calls isn't the answer.
    await args.hooks.onReset?.();
    const outcomes = await Promise.all(toolUses.map((b) => runTool(ctx, args.userId, args.spaceId, data, index, b)));
    messages.push({ role: "assistant", content: message.content });
    messages.push({
      role: "user",
      content: toolUses.map(
        (b, i): Anthropic.ToolResultBlockParam => ({ type: "tool_result", tool_use_id: b.id, content: outcomes[i]!.content }),
      ),
    });
    for (const o of outcomes) {
      // search_result_index counts search_result blocks in request order; text-only results add none.
      sent.push(...o.sent);
      steps.push(o.step);
      for (const k of o.keywords ?? []) if (!keywords.includes(k)) keywords.push(k);
    }
    await args.hooks.onKeywords?.(keywords);
    await args.hooks.onSteps?.(steps);
  }
  if (!final) throw new Error("No answer.");

  // Sources: cited ones first (first-citation order), then other retrieved ones, capped.
  const order: number[] = [];
  for (const b of final.content) {
    if (b.type !== "text") continue;
    for (const c of b.citations ?? []) {
      if (c.type === "search_result_location" && !order.includes(c.search_result_index)) order.push(c.search_result_index);
    }
  }
  const rest = sent.map((_, i) => i).filter((i) => !order.includes(i));
  const picked = [...order, ...rest].filter((i) => sent[i]).slice(0, Math.max(MAX_SOURCES, order.length));
  const remap = new Map(picked.map((orig, i) => [orig, i]));
  const sources = picked.map((i) => sent[i]!);

  let answer = "";
  const citations: AnswerCitation[] = [];
  for (const b of final.content) {
    if (b.type !== "text") continue;
    const marks = new Set<number>();
    for (const c of b.citations ?? []) {
      if (c.type !== "search_result_location") continue;
      const idx = remap.get(c.search_result_index);
      if (idx === undefined) continue;
      marks.add(idx);
      citations.push({ sourceIndex: idx, citedText: c.cited_text });
    }
    if (marks.size === 0) {
      answer += b.text;
      continue;
    }
    const trailing = b.text.match(/\s*$/)?.[0] ?? "";
    answer += b.text.slice(0, b.text.length - trailing.length) + [...marks].sort((a, z) => a - z).map((i) => `[${i + 1}]`).join("") + trailing;
  }
  return { keywords, sources, citations, answer: answer || messageText(final), steps };
}
