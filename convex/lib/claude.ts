/**
 * The only place the app talks to Claude. Every call:
 *   1. runs the budget + rate-limit preflight (internal.usage.preflight),
 *   2. calls the Anthropic API (streaming when `onText` is given),
 *   3. records tokens and cost (internal.usage.record),
 *   4. throws ConvexError on a refusal.
 *
 * Haiku 5.5 rules: no temperature/top_p/top_k (400), no assistant prefill,
 * adaptive thinking is on by default, effort defaults to "medium".
 */
import Anthropic from "@anthropic-ai/sdk";
import { ConvexError } from "convex/values";
import type { ActionCtx } from "../_generated/server";
import type { Id } from "../_generated/dataModel";
import { internal } from "../_generated/api";

export const CLAUDE_MODEL = "claude-haiku-5-5";

export type UsageKind = "keywords" | "index" | "answer" | "generate" | "evaluate" | "eval" | "graph" | "agent" | "draft" | "import";

/** USD per million tokens. `high` applies when the prompt exceeds 100K tokens. */
const PRICING: Record<
  string,
  { low: Rates; high: Rates; tierThreshold: number }
> = {
  "claude-haiku-5-5": {
    tierThreshold: 100_000,
    low: { input: 0.1, output: 0.5, cacheRead: 0.01, cacheWrite: 0.125 },
    high: { input: 0.5, output: 2.5, cacheRead: 0.05, cacheWrite: 0.625 },
  },
};
type Rates = { input: number; output: number; cacheRead: number; cacheWrite: number };

export type TokenUsage = {
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;
};

export function usageFromMessage(message: Anthropic.Message): TokenUsage {
  const u = message.usage;
  return {
    inputTokens: u.input_tokens ?? 0,
    outputTokens: u.output_tokens ?? 0,
    cacheReadTokens: u.cache_read_input_tokens ?? 0,
    cacheWriteTokens: u.cache_creation_input_tokens ?? 0,
  };
}

/** Cost in USD of one call. Unknown models are priced as the most expensive known tier. */
/**
 * Cost split of one call in USD. Input = uncached input + cache reads + cache writes
 * (everything Claude was sent); output = generated tokens. Above 100K prompt tokens the
 * whole call moves to the higher tier.
 */
export function costBreakdown(model: string, usage: TokenUsage): { inputUsd: number; outputUsd: number } {
  const p = PRICING[model] ?? PRICING[CLAUDE_MODEL]!;
  const prompt = usage.inputTokens + usage.cacheReadTokens + usage.cacheWriteTokens;
  const r = prompt > p.tierThreshold ? p.high : p.low;
  return {
    inputUsd: (usage.inputTokens * r.input + usage.cacheReadTokens * r.cacheRead + usage.cacheWriteTokens * r.cacheWrite) / 1_000_000,
    outputUsd: (usage.outputTokens * r.output) / 1_000_000,
  };
}

/** Cost in USD of one call. Unknown models are priced as the default model. */
export function costUsd(model: string, usage: TokenUsage): number {
  const { inputUsd, outputUsd } = costBreakdown(model, usage);
  return inputUsd + outputUsd;
}

/** The subset of the Anthropic client this app uses; tests swap in a fake. */
export interface ClaudeClient {
  messages: {
    create(params: Anthropic.MessageCreateParamsNonStreaming): Promise<Anthropic.Message>;
    stream(params: Anthropic.MessageStreamParams): {
      on(event: "text", listener: (delta: string) => void): unknown;
      finalMessage(): Promise<Anthropic.Message>;
    };
  };
}

let testClient: ClaudeClient | null = null;

/** Tests only: replace the Anthropic client (pass null to restore). */
export function setClaudeClientForTests(client: ClaudeClient | null): void {
  testClient = client;
}

function getClient(): ClaudeClient {
  if (testClient) return testClient;
  const apiKey = process.env.ANTHROPIC_API_KEY;
  if (!apiKey) {
    throw new ConvexError(
      "ANTHROPIC_API_KEY is not set on the Convex deployment (npx convex env set ANTHROPIC_API_KEY …)",
    );
  }
  return new Anthropic({ apiKey }) as unknown as ClaudeClient;
}

export type CallClaudeOptions = {
  userId: string;
  kind: UsageKind;
  /** The client space the call works in (round 19); null before spaces are set up. Recorded on the usage row. */
  spaceId: Id<"spaces"> | null;
  /** Everything except `model` and `stream`. Never pass temperature/top_p/top_k. */
  params: Omit<Anthropic.MessageCreateParamsNonStreaming, "model" | "stream">;
  /** When given, the call streams and each text delta is passed here. */
  onText?: (delta: string) => void;
};

/**
 * Calls Claude with the budget guard and usage recording.
 * Throws ConvexError when the budget/rate limit blocks the call or Claude refuses.
 */
export async function callClaude(
  ctx: ActionCtx,
  { userId, kind, spaceId, params, onText }: CallClaudeOptions,
): Promise<Anthropic.Message> {
  const preflight = await ctx.runQuery(internal.usage.preflight, { userId, kind });
  if (!preflight.ok) throw new ConvexError(preflight.reason);

  const client = getClient();
  const request = { ...params, model: CLAUDE_MODEL };
  const startedAt = Date.now();
  let message: Anthropic.Message;
  if (onText) {
    const stream = client.messages.stream(request);
    stream.on("text", onText);
    message = await stream.finalMessage();
  } else {
    message = await client.messages.create(request);
  }

  const durationMs = Date.now() - startedAt;
  const usage = usageFromMessage(message);
  const logStorageId = await storeCallLog(ctx, { kind, request, message, durationMs, startedAt });
  await ctx.runMutation(internal.usage.record, {
    userId,
    kind,
    model: message.model || CLAUDE_MODEL,
    ...usage,
    costUsd: costUsd(message.model || CLAUDE_MODEL, usage),
    ...(logStorageId ? { logStorageId } : {}),
    inputPreview: inputPreview(request),
    outputPreview: preview(messageText(message)),
    ...(message.stop_reason ? { stopReason: message.stop_reason } : {}),
    durationMs,
    ...(spaceId ? { spaceId } : {}),
  });

  if (message.stop_reason === "refusal") {
    throw new ConvexError("Claude declined this request. Try rephrasing it.");
  }
  return message;
}

const PREVIEW_CHARS = 280;

function preview(text: string): string {
  const t = text.replace(/\s+/g, " ").trim();
  return t.length > PREVIEW_CHARS ? `${t.slice(0, PREVIEW_CHARS)}…` : t;
}

/** Plain-text preview of the last user message: text blocks as-is, documents by title. */
function inputPreview(request: { messages: Anthropic.MessageParam[] }): string {
  const last = [...request.messages].reverse().find((m) => m.role === "user");
  if (!last) return "";
  if (typeof last.content === "string") return preview(last.content);
  const parts = last.content.map((b) => {
    if (b.type === "text") return b.text;
    if (b.type === "document") return `[${b.title ?? "document"}]`;
    return `[${b.type}]`;
  });
  return preview(parts.join(" "));
}

/**
 * Saves the full request and response as one JSON file (File Storage: inputs can be
 * close to the 1 MiB row limit). Never throws: a logging failure must not fail the call.
 */
export async function storeCallLog(
  ctx: ActionCtx,
  entry: { kind: UsageKind; request: unknown; message: Anthropic.Message; durationMs: number; startedAt: number },
): Promise<Id<"_storage"> | null> {
  try {
    const body = JSON.stringify({
      version: 1,
      kind: entry.kind,
      startedAt: new Date(entry.startedAt).toISOString(),
      durationMs: entry.durationMs,
      request: entry.request,
      response: entry.message,
    });
    return await ctx.storage.store(new Blob([body], { type: "application/json" }));
  } catch (e) {
    console.warn("AI call log not stored:", e instanceof Error ? e.message : e);
    return null;
  }
}

/** Concatenated text of all text blocks. */
export function messageText(message: Anthropic.Message): string {
  return message.content
    .filter((b): b is Anthropic.TextBlock => b.type === "text")
    .map((b) => b.text)
    .join("");
}

/**
 * Batches streamed text so an action writes to the DB at most every `intervalMs`.
 * Call `push(delta)` from `onText`, then `await done()` before finishing.
 */
/** How often streamed text is written (createTextBuffer default). */
export const STREAM_FLUSH_MS = 1500;

export function createTextBuffer(
  flush: (text: string) => Promise<void>,
  // Round 20: each flush rewrites the streamed row and re-runs every subscriber, so it costs database I/O.
  // 1.5 s still reads as live text and writes about a quarter as often as the old 400 ms.
  intervalMs = STREAM_FLUSH_MS,
): { push(delta: string): void; done(): Promise<void> } {
  let pending = "";
  let chain: Promise<void> = Promise.resolve();
  let timer: ReturnType<typeof setTimeout> | null = null;
  const drain = () => {
    timer = null;
    if (!pending) return;
    const text = pending;
    pending = "";
    chain = chain.then(() => flush(text));
  };
  return {
    push(delta) {
      pending += delta;
      if (!timer) timer = setTimeout(drain, intervalMs);
    },
    async done() {
      if (timer) clearTimeout(timer);
      drain();
      await chain;
    },
  };
}
