/**
 * T003 — Frends docs CRUD. Public functions require sign-in (lib/space: requireSpace / requireSpaceForWrite)
 * and read or write only the user's current space (T104). Internal by-id helpers stay unscoped.
 */
import { ConvexError, v } from "convex/values";
import { internalMutation, internalQuery, mutation, query, type MutationCtx } from "./_generated/server";
import type { Doc, Id } from "./_generated/dataModel";
import { indexStatus } from "./schema";
import { deleteChunksForSource } from "./lib/chunks";
import { requireSpace, requireSpaceForWrite, scopeOf, spaceArg } from "./lib/space";
import type { SpaceScope } from "./lib/space";
import { deleteGraphForDocument, writeGraphForDocument } from "./lib/graph";
import { summariesReady, syncDocumentSummary } from "./lib/documentSummary";
import { isCurrentRun, nextIndexRun, scheduleIndexing } from "./indexing";

const DEFAULT_RANK = 5;

/** Rounds to a whole number in 1..10; missing or NaN means the default. */
function clampRank(rank: number | undefined): number {
  if (rank === undefined || Number.isNaN(rank)) return DEFAULT_RANK;
  return Math.min(10, Math.max(1, Math.round(rank)));
}

/**
 * True when a save leaves the fields that indexing depends on unchanged. indexDocument reads name, description and
 * document; bpmn is compared too, so an edited export is indexed again as before (indexing itself does not read it).
 * updatedBy only names the usage owner of the Claude call, and a save never changes spaceId.
 */
function sameIndexedFields(
  stored: Doc<"documents">,
  next: Pick<Doc<"documents">, "name" | "description" | "document" | "bpmn">,
): boolean {
  return (
    stored.name === next.name &&
    stored.description === next.description &&
    stored.document === next.document &&
    stored.bpmn === next.bpmn
  );
}

/**
 * Newest first, in the current space. Once the `documentSummaries` backfill is done (T133) this reads the slim
 * summary rows (~200 bytes each) instead of every full document (bpmn + markdown); the result is the same.
 */
export const list = query({
  args: {},
  handler: async (ctx): Promise<
    Array<Pick<Doc<"documents">, "_id" | "name" | "description" | "rank" | "updatedAt" | "indexStatus">>
  > => {
    const { spaceId } = await requireSpace(ctx);
    if (await summariesReady(ctx)) {
      const summaries = await ctx.db
        .query("documentSummaries")
        .withIndex("by_space_updatedAt", (q) => q.eq("spaceId", spaceId))
        .order("desc")
        .collect();
      return summaries.map((s) => ({
        _id: s.documentId,
        name: s.name,
        description: s.description,
        rank: s.rank,
        updatedAt: s.updatedAt,
        indexStatus: s.indexStatus,
      }));
    }
    const docs = await ctx.db
      .query("documents")
      .withIndex("by_space_updatedAt", (q) => q.eq("spaceId", spaceId))
      .order("desc")
      .collect();
    return docs.map((d) => ({
      _id: d._id,
      name: d.name,
      description: d.description,
      rank: d.rank,
      updatedAt: d.updatedAt,
      indexStatus: d.indexStatus,
    }));
  },
});

/** By name within the current space; null when missing (a doc in another space counts as missing). */
export const get = query({
  args: { name: v.string() },
  handler: async (ctx, { name }): Promise<Doc<"documents"> | null> => {
    const { spaceId } = await requireSpace(ctx);
    return ctx.db
      .query("documents")
      .withIndex("by_space_name", (q) => q.eq("spaceId", spaceId).eq("name", name.trim()))
      .unique();
  },
});

/**
 * Create or overwrite by `name`; sets indexStatus "pending" and schedules
 * internal.indexing.indexDocument({ documentId, run }) through scheduleIndexing.
 */
export const upsert = mutation({
  args: {
    name: v.string(),
    description: v.string(),
    bpmn: v.string(),
    document: v.string(),
    rank: v.optional(v.number()),
  },
  handler: async (ctx, args): Promise<{ id: Id<"documents">; created: boolean }> => {
    const { userId, spaceId } = await requireSpaceForWrite(ctx);
    return saveDocument(ctx, userId, spaceId, args);
  },
});

/**
 * Create or overwrite by `name` as `userId`; writes the graph and schedules indexing, except when an indexed
 * document's indexed fields are unchanged (T130). Shared by
 * `upsert` and server-side saves (bulk import, T054).
 */
export async function saveDocument(
  ctx: MutationCtx,
  userId: string,
  /** Round 17: the space the document is saved into (name unique per space; undefined = unscoped). */
  spaceId: SpaceScope,
  { name, description, bpmn, document, rank }: { name: string; description: string; bpmn: string; document: string; rank?: number | undefined },
): Promise<{ id: Id<"documents">; created: boolean }> {
  const trimmed = name.trim();
  if (!trimmed) throw new ConvexError("Name is required");

  const existing = await ctx.db
    .query("documents")
    .withIndex("by_space_name", (q) => q.eq("spaceId", spaceId).eq("name", trimmed))
    .unique();

  const fields = {
    name: trimmed,
    description,
    bpmn,
    document,
    // An overwrite without a rank keeps the stored rank.
    rank: rank === undefined && existing ? existing.rank : clampRank(rank),
    updatedAt: Date.now(),
    updatedBy: userId,
  };

  let id: Id<"documents">;
  let reindex: boolean;
  // Round 23: this save's indexing run; an earlier run still in flight becomes stale and writes nothing.
  const run = nextIndexRun(existing);
  if (existing) {
    id = existing._id;
    // T130: an indexed document whose indexed fields are unchanged keeps its chunks, so it is not indexed again.
    reindex = existing.indexStatus !== "indexed" || !sameIndexedFields(existing, fields);
    if (reindex) {
      await ctx.db.patch(id, { ...fields, indexStatus: "pending" as const, indexError: undefined, indexRun: run });
      await syncDocumentSummary(ctx, id);
    } else if (existing.rank !== fields.rank) {
      // Only the rank changed: store it and the stamp; the status and the chunks stay.
      await ctx.db.patch(id, { rank: fields.rank, updatedAt: fields.updatedAt, updatedBy: fields.updatedBy });
      await syncDocumentSummary(ctx, id);
    }
  } else {
    // The space is set on insert only: an overwrite keeps the space the document was saved into.
    id = await ctx.db.insert("documents", {
      ...fields,
      indexStatus: "pending" as const,
      indexRun: run,
      ...(spaceId === undefined ? {} : { spaceId }),
    });
    await syncDocumentSummary(ctx, id);
    reindex = true;
  }

  // Dependency graph: deterministic, no Claude call, so it is written here and can't be skipped by a budget stop.
  // It compares with the stored edges and writes nothing when they match (T130).
  await writeGraphForDocument(ctx, id, bpmn);

  if (reindex) await scheduleIndexing(ctx, { sourceType: "document", id }, run);
  return { id, created: existing === null };
}

/** Deletes the doc, its chunks and its graph edges. Only a doc in the current space can be deleted. */
export const remove = mutation({
  args: { name: v.string() },
  handler: async (ctx, { name }): Promise<null> => {
    const { spaceId } = await requireSpaceForWrite(ctx);
    const doc = await ctx.db
      .query("documents")
      .withIndex("by_space_name", (q) => q.eq("spaceId", spaceId).eq("name", name.trim()))
      .unique();
    if (!doc) throw new ConvexError("Document not found");
    await deleteChunksForSource(ctx, "document", doc._id);
    await deleteGraphForDocument(ctx, doc._id);
    await ctx.db.delete(doc._id);
    await syncDocumentSummary(ctx, doc._id);
    return null;
  },
});

/** For indexing (T004). */
export const getById = internalQuery({
  args: { documentId: v.id("documents") },
  handler: async (ctx, { documentId }) => ctx.db.get(documentId),
});

/** For indexing (T004). No-op if the doc was deleted, or (round 23) if `run` is no longer its indexing run. */
export const setIndexStatus = internalMutation({
  args: { documentId: v.id("documents"), indexStatus, indexError: v.optional(v.string()), run: v.optional(v.number()) },
  returns: v.null(),
  handler: async (ctx, { documentId, indexStatus, indexError, run }) => {
    const doc = await ctx.db.get(documentId);
    if (doc && isCurrentRun(doc, run)) {
      await ctx.db.patch(documentId, { indexStatus, indexError });
      await syncDocumentSummary(ctx, documentId);
    }
    return null;
  },
});

/**
 * Up to `limit` docs by name for generation examples (T007), skipping `excludeName`.
 */
export const getManyByName = internalQuery({
  args: { names: v.array(v.string()), spaceId: spaceArg },
  handler: async (ctx, { names, spaceId }) => {
    const scope = scopeOf(spaceId);
    const out: Doc<"documents">[] = [];
    for (const name of names) {
      const doc = await ctx.db
        .query("documents")
        .withIndex("by_space_name", (q) => q.eq("spaceId", scope).eq("name", name))
        .unique();
      if (doc) out.push(doc);
    }
    return out;
  },
});
