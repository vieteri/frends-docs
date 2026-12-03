/**
 * T004 — Splits docs/specs into chunks, asks Claude (kind "index") for base-form
 * keywords + a one-sentence summary per chunk, and replaces the source's chunks.
 * Docs: visibility "shared". Specs: visibility = spec.userId.
 *
 * Round 23 (viet/archive/SPEC-stuck-runs.md): every run carries the source's `indexRun` number. A run whose number is no
 * longer the source's (a newer save scheduled another run) writes nothing, and `expireIfStuck` marks a run that
 * never finished as an error. Schedule runs only through `scheduleIndexing`.
 */
import { v, type Infer } from "convex/values";
import { z } from "zod";
import { zodOutputFormat } from "@anthropic-ai/sdk/helpers/zod";
import { internalAction, internalMutation, type ActionCtx, type MutationCtx } from "./_generated/server";
import { internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import { sourceType } from "./schema";
import { chunkMarkdown, chunkOpenApi, type RawChunk } from "./lib/chunking";
import { callClaude, messageText } from "./lib/claude";
import { KEYWORD_RULES, normalizeKeywords } from "./lib/keywords";
import { deleteChunksForSource } from "./lib/chunks";
import { argOf, spaceOfParent } from "./lib/space";
import { syncDocumentSummary } from "./lib/documentSummary";
import { STUCK_AFTER_MS, STUCK_INDEX } from "./lib/watchdog";

export const chunkInput = v.object({
  ordinal: v.number(),
  heading: v.string(),
  text: v.string(),
  summary: v.string(),
  keywords: v.array(v.string()),
});

type EnrichedChunk = Infer<typeof chunkInput>;

/** Chunks per Claude call. */
const BATCH_SIZE = 20;

const IndexResult = z.object({
  chunks: z.array(
    z.object({
      index: z.number(),
      summary: z.string(),
      keywords: z.array(z.string()),
    }),
  ),
});

const INDEX_SYSTEM = `You index chunks of API and integration documentation for keyword search.
The user message is a JSON array of chunks, each with "index", "heading" and "text".
For every chunk return:
- "summary": exactly one sentence saying what the chunk covers, in the same language as the chunk.
- "keywords": 8 to 25 search keywords for the chunk.
${KEYWORD_RULES}
Return one entry per chunk and copy each "index" unchanged.`;

/** The next `indexRun` number of a source row (1 for a row that never had one). */
export function nextIndexRun(row: { indexRun?: number } | null): number {
  return (row?.indexRun ?? 0) + 1;
}

/** The optional `run` argument of the status and chunk mutations. */
function runArg(run: number | undefined): { run?: number } {
  return run === undefined ? {} : { run };
}

/** True when a run may write: it has no number (scheduled before round 23) or its number is still the source's. */
export function isCurrentRun(row: { indexRun?: number }, run: number | undefined): boolean {
  return run === undefined || row.indexRun === run;
}

/**
 * Schedules indexing run `run` of a source, plus its stuck-run check. The caller has already stored `run` as the
 * row's `indexRun` (with `nextIndexRun`) in the same mutation, so a run scheduled earlier is now stale.
 */
export async function scheduleIndexing(
  ctx: MutationCtx,
  source: { sourceType: "document"; id: Id<"documents"> } | { sourceType: "spec"; id: Id<"specs"> },
  run: number,
  delayMs = 0,
): Promise<void> {
  if (source.sourceType === "document") {
    await ctx.scheduler.runAfter(delayMs, internal.indexing.indexDocument, { documentId: source.id, run });
  } else {
    await ctx.scheduler.runAfter(delayMs, internal.indexing.indexSpec, { specId: source.id, run });
  }
  await ctx.scheduler.runAfter(delayMs + STUCK_AFTER_MS, internal.indexing.expireIfStuck, {
    sourceType: source.sourceType,
    sourceId: source.id,
    run,
  });
}

export const indexDocument = internalAction({
  args: { documentId: v.id("documents"), run: v.optional(v.number()) },
  handler: async (ctx, { documentId, run }): Promise<null> => {
    const doc: Doc<"documents"> | null = await ctx.runQuery(internal.documents.getById, { documentId });
    // A newer save has scheduled its own run: skip the Claude calls this one would waste.
    if (!doc || !isCurrentRun(doc, run)) return null;
    try {
      const raw = withDescription(chunkMarkdown(doc.document), doc.description);
      await replaceSourceChunks(
        ctx,
        {
          sourceType: "document",
          sourceId: documentId,
          sourceName: doc.name,
          visibility: "shared",
          userId: doc.updatedBy,
          spaceId: argOf(doc.spaceId),
        },
        raw,
        run,
      );
      await ctx.runMutation(internal.documents.setIndexStatus, { documentId, indexStatus: "indexed", ...runArg(run) });
    } catch (err) {
      await ctx.runMutation(internal.documents.setIndexStatus, {
        documentId,
        indexStatus: "error",
        indexError: errorMessage(err),
        ...runArg(run),
      });
    }
    return null;
  },
});

export const indexSpec = internalAction({
  args: { specId: v.id("specs"), run: v.optional(v.number()) },
  handler: async (ctx, { specId, run }): Promise<null> => {
    const spec: { userId: string; specName: string; fullSpec: string; spaceId?: Id<"spaces">; indexRun?: number } | null =
      await ctx.runQuery(internal.specs.getById, { specId });
    if (!spec || !isCurrentRun(spec, run)) return null;
    try {
      await replaceSourceChunks(
        ctx,
        {
          sourceType: "spec",
          sourceId: specId,
          sourceName: spec.specName,
          visibility: spec.userId,
          userId: spec.userId,
          spaceId: argOf(spec.spaceId),
        },
        chunkOpenApi(spec.fullSpec),
        run,
      );
      await ctx.runMutation(internal.specs.setIndexStatus, { specId, indexStatus: "indexed", ...runArg(run) });
    } catch (err) {
      await ctx.runMutation(internal.specs.setIndexStatus, {
        specId,
        indexStatus: "error",
        indexError: errorMessage(err),
        ...runArg(run),
      });
    }
    return null;
  },
});

/**
 * What the search index sees. The source name comes first so questions that name an
 * integration ("INT140.01", "Orders API") find its chunks.
 */
export function buildSearchText(
  sourceName: string,
  c: { keywords: string[]; heading: string; summary: string; text: string },
): string {
  return [sourceName, c.keywords.join(" "), c.heading, c.summary, c.text].join("\n");
}

/**
 * Deletes the source's old chunks and inserts these (searchText built here). Each chunk takes the space of its
 * document or spec row, not the user's current space (T104). A stale run (round 23: `run` is no longer the
 * source's `indexRun`) changes nothing: the newer run writes the chunks.
 */
export const replaceChunks = internalMutation({
  args: {
    sourceType,
    sourceId: v.string(),
    sourceName: v.string(),
    visibility: v.string(),
    chunks: v.array(chunkInput),
    run: v.optional(v.number()),
  },
  handler: async (ctx, { sourceType: type, sourceId, sourceName, visibility, chunks, run }): Promise<null> => {
    const parent = await sourceRow(ctx, type, sourceId);
    if (parent && !isCurrentRun(parent, run)) return null;
    await deleteChunksForSource(ctx, type, sourceId);
    // A source deleted while it was being indexed must not keep searchable chunks.
    if (!parent) return null;
    const spaceId = await spaceOfParent(ctx, parent);
    for (const c of chunks) {
      await ctx.db.insert("chunks", {
        sourceType: type,
        sourceId,
        sourceName,
        visibility,
        ordinal: c.ordinal,
        heading: c.heading,
        text: c.text,
        summary: c.summary,
        keywords: c.keywords,
        searchText: buildSearchText(sourceName, c),
        ...(spaceId === undefined ? {} : { spaceId }),
      });
    }
    return null;
  },
});

type Target = {
  sourceType: "document" | "spec";
  sourceId: string;
  sourceName: string;
  visibility: string;
  /** Owner of the Claude usage record. */
  userId: string;
  /** The space of the document or spec itself (not the user's current space); recorded on the usage row. */
  spaceId: Id<"spaces"> | null;
};

/** Enriches every chunk first, then swaps them in, so a Claude failure keeps the old chunks. */
async function replaceSourceChunks(ctx: ActionCtx, target: Target, raw: RawChunk[], run: number | undefined): Promise<void> {
  const chunks = await enrichChunks(ctx, target, raw);
  await ctx.runMutation(internal.indexing.replaceChunks, {
    sourceType: target.sourceType,
    sourceId: target.sourceId,
    sourceName: target.sourceName,
    visibility: target.visibility,
    chunks,
    ...runArg(run),
  });
}

/** Adds the document description to the first chunk (or makes one when the body is empty). */
function withDescription(chunks: RawChunk[], description: string): RawChunk[] {
  const desc = description.trim();
  if (!desc) return chunks;
  if (chunks.length === 0) return [{ heading: "(intro)", text: desc }];
  const first = chunks[0]!;
  return [{ ...first, text: `${desc}\n\n${first.text}` }, ...chunks.slice(1)];
}

/**
 * One Claude call per batch of ≤ BATCH_SIZE chunks, run in order. Chunks Claude
 * does not return (or a batch whose output does not parse) fall back to
 * keywords from the heading words and an empty summary. Thrown errors propagate.
 */
async function enrichChunks(
  ctx: ActionCtx,
  owner: Pick<Target, "userId" | "spaceId">,
  raw: RawChunk[],
): Promise<EnrichedChunk[]> {
  const out: EnrichedChunk[] = [];
  for (let start = 0; start < raw.length; start += BATCH_SIZE) {
    const batch = raw.slice(start, start + BATCH_SIZE);
    const payload = batch.map((c, i) => ({ index: start + i, heading: c.heading, text: c.text }));
    const message = await callClaude(ctx, {
      userId: owner.userId,
      spaceId: owner.spaceId,
      kind: "index",
      params: {
        max_tokens: 8000,
        output_config: { effort: "low", format: zodOutputFormat(IndexResult) },
        system: INDEX_SYSTEM,
        messages: [{ role: "user", content: JSON.stringify(payload) }],
      },
    });
    const replies = parseReplies(messageText(message));
    batch.forEach((c, i) => {
      const index = start + i;
      const reply = replies.get(index);
      const keywords = normalizeKeywords(reply?.keywords ?? []);
      out.push({
        ordinal: index,
        heading: c.heading,
        text: c.text,
        summary: (reply?.summary ?? "").trim(),
        keywords: keywords.length ? keywords : headingKeywords(c.heading),
      });
    });
  }
  return out;
}

/** Claude's per-chunk entries keyed by chunk index; the first entry wins on duplicates. */
function parseReplies(text: string): Map<number, { summary: string; keywords: string[] }> {
  const replies = new Map<number, { summary: string; keywords: string[] }>();
  let json: unknown = null;
  try {
    json = JSON.parse(text);
  } catch {
    return replies;
  }
  const parsed = IndexResult.safeParse(json);
  if (!parsed.success) return replies;
  for (const item of parsed.data.chunks) {
    if (!replies.has(item.index)) replies.set(item.index, { summary: item.summary, keywords: item.keywords });
  }
  return replies;
}

function headingKeywords(heading: string): string[] {
  return normalizeKeywords(heading.split(/[^\p{L}\p{N}/._-]+/u));
}

/** The document or spec a chunk belongs to (its row carries the space), or null when it was deleted. */
async function sourceRow(
  ctx: MutationCtx,
  type: "document" | "spec",
  id: string,
): Promise<{ spaceId?: Id<"spaces">; indexRun?: number } | null> {
  if (type === "document") {
    const documentId = ctx.db.normalizeId("documents", id);
    return documentId === null ? null : await ctx.db.get(documentId);
  }
  const specId = ctx.db.normalizeId("specs", id);
  return specId === null ? null : await ctx.db.get(specId);
}

function errorMessage(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

/**
 * Schedules indexing for every doc/spec whose indexStatus is not "indexed"
 * (or all of them with `all: true`). Used after `convex import` (scripts/import-supabase.ts).
 * Run: npx convex run indexing:reindexAll '{}'
 */
export const reindexAll = internalMutation({
  args: { all: v.optional(v.boolean()) },
  returns: v.object({ documents: v.number(), specs: v.number() }),
  handler: async (ctx, { all }) => {
    let documents = 0;
    let specs = 0;
    for await (const doc of ctx.db.query("documents")) {
      if (!all && doc.indexStatus === "indexed") continue;
      const run = nextIndexRun(doc);
      await ctx.db.patch(doc._id, { indexRun: run });
      await syncDocumentSummary(ctx, doc._id);
      await scheduleIndexing(ctx, { sourceType: "document", id: doc._id }, run, documents * 2000);
      documents++;
    }
    for await (const spec of ctx.db.query("specs")) {
      if (!all && spec.indexStatus === "indexed") continue;
      if (spec.userId.startsWith("pending:")) continue; // indexed when the owner signs up (users.createUser)
      const run = nextIndexRun(spec);
      await ctx.db.patch(spec._id, { indexRun: run });
      await scheduleIndexing(ctx, { sourceType: "spec", id: spec._id }, run, (documents + specs) * 2000);
      specs++;
    }
    return { documents, specs };
  },
});

/**
 * One-off migration: rebuilds every chunk's searchText with buildSearchText (no Claude calls).
 * Run: npx convex run indexing:rebuildSearchText '{}'   (it schedules itself page by page)
 */
export const rebuildSearchText = internalMutation({
  args: { cursor: v.optional(v.union(v.string(), v.null())) },
  returns: v.object({ updated: v.number(), done: v.boolean() }),
  handler: async (ctx, { cursor }) => {
    const page = await ctx.db.query("chunks").paginate({ numItems: 100, cursor: cursor ?? null });
    let updated = 0;
    for (const c of page.page) {
      const searchText = buildSearchText(c.sourceName, c);
      if (searchText !== c.searchText) {
        await ctx.db.patch(c._id, { searchText });
        updated++;
      }
    }
    if (!page.isDone) await ctx.scheduler.runAfter(0, internal.indexing.rebuildSearchText, { cursor: page.continueCursor });
    return { updated, done: page.isDone };
  },
});

/**
 * Round 23 (S5): scheduled with every indexing run at STUCK_AFTER_MS. If the source is still "pending" on this
 * run's number, the run stopped without writing an end state: record it as an error, so a save retries it.
 * A document is checked through its small summary row when it has one (the full row is ~100 KB).
 */
export const expireIfStuck = internalMutation({
  args: { sourceType, sourceId: v.string(), run: v.number() },
  returns: v.null(),
  handler: async (ctx, { sourceType: type, sourceId, run }): Promise<null> => {
    if (type === "document") {
      const documentId = ctx.db.normalizeId("documents", sourceId);
      if (documentId === null) return null;
      const summary = await ctx.db
        .query("documentSummaries")
        .withIndex("by_document", (q) => q.eq("documentId", documentId))
        .first();
      const row = summary ?? (await ctx.db.get(documentId));
      if (!row || row.indexStatus !== "pending" || row.indexRun !== run) return null;
      // The summary may lag a document written before summaries existed: confirm on the full row.
      const doc = summary ? await ctx.db.get(documentId) : row;
      if (!doc || doc.indexStatus !== "pending" || doc.indexRun !== run) return null;
      await ctx.db.patch(documentId, { indexStatus: "error", indexError: STUCK_INDEX });
      await syncDocumentSummary(ctx, documentId);
      return null;
    }
    const specId = ctx.db.normalizeId("specs", sourceId);
    if (specId === null) return null;
    const spec = await ctx.db.get(specId);
    if (!spec || spec.indexStatus !== "pending" || spec.indexRun !== run) return null;
    await ctx.db.patch(specId, { indexStatus: "error", indexError: STUCK_INDEX });
    return null;
  },
});
