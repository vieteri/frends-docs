import type { Doc, Id } from "../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../_generated/server";

/**
 * Round 20 — slim document rows for readers that need only names and status (database I/O).
 * Every write to `documents` calls `syncDocumentSummary` in the same mutation; readers switch to
 * `documentSummaries` once `summariesReady` (the backfill has run), and read full rows before that.
 */
export const SUMMARY_MIGRATION = "documentSummaries";

export type DocumentSummary = Doc<"documentSummaries">;

/** The summary fields of a document row. */
export function summaryFields(doc: Doc<"documents">): Omit<DocumentSummary, "_id" | "_creationTime"> {
  return {
    documentId: doc._id,
    ...(doc.spaceId === undefined ? {} : { spaceId: doc.spaceId }),
    name: doc.name,
    description: doc.description,
    rank: doc.rank,
    updatedAt: doc.updatedAt,
    indexStatus: doc.indexStatus,
    ...(doc.indexRun === undefined ? {} : { indexRun: doc.indexRun }),
  };
}

type SummaryFields = ReturnType<typeof summaryFields>;

/** True when the summary row already equals what `summaryFields` makes of the document. */
export function summaryMatches(row: DocumentSummary, doc: Doc<"documents">): boolean {
  return sameSummary(row, summaryFields(doc));
}

function sameSummary(row: DocumentSummary, fields: SummaryFields): boolean {
  return (
    row.documentId === fields.documentId &&
    row.spaceId === fields.spaceId &&
    row.name === fields.name &&
    row.description === fields.description &&
    row.rank === fields.rank &&
    row.updatedAt === fields.updatedAt &&
    row.indexStatus === fields.indexStatus &&
    row.indexRun === fields.indexRun
  );
}

/**
 * Bring the summary of `documentId` in line with `doc` (null = the document is gone): insert it, replace it when a
 * field differs, delete it when the document is gone. Keeps exactly one row per document (strays are deleted) and
 * writes nothing when the row already matches. `doc` must be the row as it stands in this mutation.
 */
export async function syncSummaryOfRow(
  ctx: MutationCtx,
  documentId: Id<"documents">,
  doc: Doc<"documents"> | null,
): Promise<void> {
  const rows = await ctx.db
    .query("documentSummaries")
    .withIndex("by_document", (q) => q.eq("documentId", documentId))
    .collect();
  if (!doc) {
    for (const row of rows) await ctx.db.delete(row._id);
    return;
  }
  const fields = summaryFields(doc);
  const [keep, ...strays] = rows;
  for (const row of strays) await ctx.db.delete(row._id);
  if (!keep) {
    await ctx.db.insert("documentSummaries", fields);
    return;
  }
  // replace, not patch: a summary without a space must not keep a stale spaceId.
  if (!sameSummary(keep, fields)) await ctx.db.replace(keep._id, fields);
}

/** Bring the document's summary in line with its row: insert, replace, or delete when the document is gone. T133. */
export async function syncDocumentSummary(ctx: MutationCtx, documentId: Id<"documents">): Promise<void> {
  await syncSummaryOfRow(ctx, documentId, await ctx.db.get(documentId));
}

/** True once the summaries backfill has finished; readers use full rows until then. */
export async function summariesReady(ctx: QueryCtx): Promise<boolean> {
  const row = await ctx.db
    .query("migrations")
    .withIndex("by_name", (q) => q.eq("name", SUMMARY_MIGRATION))
    .first();
  return row !== null;
}
