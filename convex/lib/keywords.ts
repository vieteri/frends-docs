/**
 * Claude-normalized keywords. Convex full-text search has no stemming, so both
 * indexed chunks and queries are reduced to lowercase base forms by Claude.
 */
import { z } from "zod";
import { zodOutputFormat } from "@anthropic-ai/sdk/helpers/zod";
import type { ActionCtx } from "../_generated/server";
import type { Id } from "../_generated/dataModel";
import { callClaude, messageText, type UsageKind } from "./claude";

/** Convex search accepts at most 16 terms per query. */
export const MAX_QUERY_TERMS = 16;

const QueryKeywords = z.object({ keywords: z.array(z.string()) });

export const KEYWORD_RULES = `Write search keywords as lowercase base forms (dictionary form / nominative singular, infinitive for verbs).
Finnish example: "tilauksia", "tilauksen" -> "tilaus"; "järjestelmästä" -> "järjestelmä"; "lähetetään" -> "lähettää".
Split compounds into parts too: "laskutusjärjestelmä" -> "laskutusjärjestelmä", "laskutus", "järjestelmä".
Include English equivalents of key terms (e.g. "tilaus" -> "order") and keep identifiers, system names, API paths and acronyms as written but lowercase (e.g. "sap", "/orders", "sftp").
No stopwords, no duplicates.`;

/** Lowercases, trims, drops empties/duplicates, removes inner whitespace-only tokens. */
export function normalizeKeywords(raw: string[], max = Infinity): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  for (const k of raw) {
    for (const token of k.toLowerCase().split(/\s+/)) {
      const t = token.trim();
      if (!t || seen.has(t)) continue;
      seen.add(t);
      out.push(t);
      if (out.length >= max) return out;
    }
  }
  return out;
}

/** Turns a question (or any text) into ≤16 base-form keywords with one Claude call. */
export async function extractQueryKeywords(
  ctx: ActionCtx,
  args: {
    userId: string;
    /** The space the call works in (null = spaces not set up). Recorded on the usage row. */
    spaceId: Id<"spaces"> | null;
    text: string;
    kind?: UsageKind;
  },
): Promise<string[]> {
  const { userId, spaceId, text, kind = "keywords" } = args;
  const message = await callClaude(ctx, {
    userId,
    kind,
    spaceId,
    params: {
      max_tokens: 1024,
      output_config: { effort: "low", format: zodOutputFormat(QueryKeywords) },
      system: `You turn a user's question about Frends integrations and APIs into search keywords.\n${KEYWORD_RULES}\nReturn at most ${MAX_QUERY_TERMS} keywords, most important first.`,
      messages: [{ role: "user", content: text }],
    },
  });
  const parsed = QueryKeywords.safeParse(safeJson(messageText(message)));
  if (!parsed.success) return normalizeKeywords(text.split(/[^\p{L}\p{N}/._-]+/u), MAX_QUERY_TERMS);
  return normalizeKeywords(parsed.data.keywords, MAX_QUERY_TERMS);
}

function safeJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}
