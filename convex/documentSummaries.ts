/**
 * T133 — `documentSummaries` backfill (round 20, database I/O). Operator commands, never public:
 *   npx convex run documentSummaries:backfill     (prod: only with the user's yes)
 *   npx convex run documentSummaries:status       (ready / documents / summaries / missing)
 *
 * Every write to `documents` already keeps its summary in step (lib/documentSummary.syncDocumentSummary), so the
 * backfill only has to cover the documents that existed before this code ran. It is safe to run while the app is
 * in use, and to run again (it re-syncs every document and never adds a second `migrations` row). Readers switch to
 * the summaries only once the `migrations` row exists, i.e. after the last page.
 */
import { v } from "convex/values";
import { internalMutation, internalQuery } from "./_generated/server";
import { internal } from "./_generated/api";
import { SUMMARY_MIGRATION, summariesReady, summaryMatches, syncSummaryOfRow } from "./lib/documentSummary";

/** Documents one `backfillStep` run syncs (each is read once, in full). */
// Each step reads whole document rows (bpmn + markdown can be several hundred KB each): keep a step small.
export const BACKFILL_BATCH = 25;

// Typed by hand: convex/_generated/api.d.ts has no entry for this module until codegen lists it.

/** Start (or restart) the backfill from the first document. Re-runnable, also after it is ready. */
export const backfill = internalMutation({
  args: {},
  handler: async (ctx): Promise<string> => {
    const already = await summariesReady(ctx);
    await ctx.scheduler.runAfter(0, internal.documentSummaries.backfillStep, {});
    return already
      ? "Summaries are already marked ready; re-checking every document."
      : "Summaries backfill started. Check progress with documentSummaries:status.";
  },
});

/**
 * Syncs one page of documents, then schedules the next page; after the last page it records the migration (once),
 * which is what flips the readers to `documentSummaries`.
 */
export const backfillStep = internalMutation({
  args: { cursor: v.optional(v.union(v.string(), v.null())) },
  handler: async (ctx, { cursor }): Promise<null> => {
    const page = await ctx.db.query("documents").paginate({ numItems: BACKFILL_BATCH, cursor: cursor ?? null });
    // The page rows are in hand, so each document is not read a second time.
    for (const doc of page.page) await syncSummaryOfRow(ctx, doc._id, doc);
    if (!page.isDone) {
      await ctx.scheduler.runAfter(0, internal.documentSummaries.backfillStep, { cursor: page.continueCursor });
      return null;
    }
    if (!(await summariesReady(ctx))) await ctx.db.insert("migrations", { name: SUMMARY_MIGRATION, doneAt: Date.now() });
    return null;
  },
});

/**
 * Operator check. `missing` counts documents whose summary is absent or differs from the document, so 0 means every
 * summary is in step. It reads every full document: run it by hand, never from a subscription.
 */
export const status = internalQuery({
  args: {},
  handler: async (ctx): Promise<{ ready: boolean; documents: number; summaries: number; missing: number }> => {
    let documents = 0;
    let missing = 0;
    for await (const doc of ctx.db.query("documents")) {
      documents++;
      const summary = await ctx.db
        .query("documentSummaries")
        .withIndex("by_document", (q) => q.eq("documentId", doc._id))
        .first();
      if (!summary || !summaryMatches(summary, doc)) missing++;
    }
    const summaries = (await ctx.db.query("documentSummaries").collect()).length;
    return { ready: await summariesReady(ctx), documents, summaries, missing };
  },
});
