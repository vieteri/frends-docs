import { v } from "convex/values";
import { userError } from "./lib/userError";
import { internalMutation, mutation, query } from "./_generated/server";
import type { MutationCtx, QueryCtx } from "./_generated/server";
import type { Doc, Id } from "./_generated/dataModel";
import { internal } from "./_generated/api";
import { requireSpace, requireSpaceForWrite } from "./lib/space";
import type { SpaceScope } from "./lib/space";
import { syncDocumentSummary } from "./lib/documentSummary";

/**
 * Round 17 — Move to space (T109) and "this lives in another space" lookups (S4–S6).
 *
 * A moved row takes its new `spaceId` at once. Its children (chunks, graph edges, API links, drafts) follow in
 * scheduled batches (`moveChildren`). A child job reads its parent when it runs and moves the children to the
 * parent's space at that moment, so a document moved twice before its children drain still ends up whole.
 */

export type MoveResult = {
  moved: string[];
  /** `reason` is the English text; `code`/`params` let the client translate it (serverErrors namespace). */
  blocked: { name: string; reason: string; code?: string; params?: Record<string, string | number> }[];
};
export type Elsewhere = { spaceId: Id<"spaces">; spaceName: string } | null;

/** Most ids one `moveDocuments` call takes. */
export const MAX_MOVE_IDS = 100;
/** Child rows one `moveChildren` run patches, across all child tables. */
export const MOVE_BATCH = 200;

const NOT_SET_UP = "Spaces are not set up yet.";
const NOT_IN_SPACE = "not in this space";

/** Checks the move's two ends: the current space must be set up, and the target must exist and differ from it. */
async function resolveMove(
  ctx: MutationCtx,
  current: SpaceScope,
  toSpaceId: Id<"spaces">,
): Promise<{ fromSpaceId: Id<"spaces">; target: Doc<"spaces"> }> {
  if (current === undefined) throw userError("spacesNotSetUp", NOT_SET_UP);
  const target = await ctx.db.get(toSpaceId);
  if (!target) throw userError("spaceGone", "That space no longer exists.");
  if (toSpaceId === current)
    throw userError("spaceSame", "Pick another space to move to.");
  return { fromSpaceId: current, target };
}

/**
 * Move archived documents from the current space to `toSpaceId`. Each document carries its chunks, graph edges
 * and the apiLinks naming it (children move in scheduled batches). A same-named document in the target blocks
 * that one move (reported in `blocked`); nothing is overwritten. `moved` holds the ids of the documents that moved.
 */
export const moveDocuments = mutation({
  args: { ids: v.array(v.id("documents")), toSpaceId: v.id("spaces") },
  handler: async (ctx, { ids, toSpaceId }): Promise<MoveResult> => {
    const { spaceId } = await requireSpaceForWrite(ctx);
    const { fromSpaceId, target } = await resolveMove(ctx, spaceId, toSpaceId);
    if (ids.length > MAX_MOVE_IDS)
      throw userError("moveTooMany", `Move at most ${MAX_MOVE_IDS} documents at a time.`, { max: MAX_MOVE_IDS });
    const result: MoveResult = { moved: [], blocked: [] };
    // Sequential on purpose: each patch is visible to the name check of the next document.
    for (const id of Array.from(new Set(ids))) {
      const doc = await ctx.db.get(id);
      if (!doc) {
        result.blocked.push({ name: id, reason: NOT_IN_SPACE, code: "notInSpace" });
        continue;
      }
      if (doc.spaceId !== fromSpaceId) {
        result.blocked.push({ name: doc.name, reason: NOT_IN_SPACE, code: "notInSpace" });
        continue;
      }
      const clash = await ctx.db
        .query("documents")
        .withIndex("by_space_name", (q) =>
          q.eq("spaceId", target._id).eq("name", doc.name),
        )
        .first();
      if (clash) {
        result.blocked.push({
          name: doc.name,
          reason: `A document named "${doc.name}" already exists in ${target.name}.`,
          code: "docNameTaken",
          params: { name: doc.name, space: target.name },
        });
        continue;
      }
      await ctx.db.patch(doc._id, { spaceId: target._id });
      await syncDocumentSummary(ctx, doc._id);
      await ctx.scheduler.runAfter(0, internal.spaceMove.moveChildren, {
        job: { kind: "document", id: doc._id, fromSpaceId },
      });
      result.moved.push(doc._id);
    }
    return result;
  },
});

/**
 * Move one API spec (the caller's own) with its chunks, apiLinks and processDrafts to `toSpaceId`. A spec that is
 * missing or not the caller's is "Spec not found" (as in specs.ts); the caller's own spec in another space is
 * blocked. `moved` holds the spec id when it moved. Spec names need not be unique, so there is no collision check.
 */
export const moveSpec = mutation({
  args: { specId: v.id("specs"), toSpaceId: v.id("spaces") },
  handler: async (ctx, { specId, toSpaceId }): Promise<MoveResult> => {
    const { userId, spaceId } = await requireSpaceForWrite(ctx);
    const { fromSpaceId, target } = await resolveMove(ctx, spaceId, toSpaceId);
    const spec = await ctx.db.get(specId);
    if (!spec || spec.userId !== userId)
      throw userError("specNotFound", "Spec not found");
    if (spec.spaceId !== fromSpaceId) {
      return {
        moved: [],
        blocked: [{ name: spec.specName, reason: NOT_IN_SPACE, code: "notInSpace" }],
      };
    }
    await ctx.db.patch(spec._id, { spaceId: target._id });
    await ctx.scheduler.runAfter(0, internal.spaceMove.moveChildren, {
      job: { kind: "spec", id: spec._id },
    });
    return { moved: [spec._id], blocked: [] };
  },
});

/** Each move patches up to `limit` rows and returns how many it patched. */
type Move = (limit: number) => Promise<number>;

/** Runs the moves in order, each with what is left of the budget. Returns what is left. */
async function spend(budget: number, moves: Move[]): Promise<number> {
  let left = budget;
  for (const move of moves) {
    if (left === 0) break;
    left -= await move(left);
  }
  return left;
}

/* The per-table moves below take rows that are not yet in `to`, so a row moved in an earlier run drops out. */

async function moveChunks(
  ctx: MutationCtx,
  sourceType: "document" | "spec",
  sourceId: string,
  to: Id<"spaces">,
  limit: number,
): Promise<number> {
  const rows = await ctx.db
    .query("chunks")
    .withIndex("by_source", (q) =>
      q.eq("sourceType", sourceType).eq("sourceId", sourceId),
    )
    .filter((q) => q.neq(q.field("spaceId"), to))
    .take(limit);
  for (const row of rows) await ctx.db.patch(row._id, { spaceId: to });
  return rows.length;
}

async function moveGraphEdges(
  ctx: MutationCtx,
  sourceId: Id<"documents">,
  to: Id<"spaces">,
  limit: number,
): Promise<number> {
  const rows = await ctx.db
    .query("graphEdges")
    .withIndex("by_source", (q) => q.eq("sourceId", sourceId))
    .filter((q) => q.neq(q.field("spaceId"), to))
    .take(limit);
  for (const row of rows) await ctx.db.patch(row._id, { spaceId: to });
  return rows.length;
}

/** The links that name the document in its old space. Patched rows leave that index range, so no filter is needed. */
async function moveLinksNaming(
  ctx: MutationCtx,
  fromSpaceId: Id<"spaces">,
  documentName: string,
  to: Id<"spaces">,
  limit: number,
): Promise<number> {
  const rows = await ctx.db
    .query("apiLinks")
    .withIndex("by_space_document", (q) =>
      q.eq("spaceId", fromSpaceId).eq("documentName", documentName),
    )
    .take(limit);
  for (const row of rows) await ctx.db.patch(row._id, { spaceId: to });
  return rows.length;
}

async function moveSpecLinks(
  ctx: MutationCtx,
  specId: Id<"specs">,
  to: Id<"spaces">,
  limit: number,
): Promise<number> {
  const rows = await ctx.db
    .query("apiLinks")
    .withIndex("by_spec_endpoint", (q) => q.eq("specId", specId))
    .filter((q) => q.neq(q.field("spaceId"), to))
    .take(limit);
  for (const row of rows) await ctx.db.patch(row._id, { spaceId: to });
  return rows.length;
}

async function moveDrafts(
  ctx: MutationCtx,
  specId: Id<"specs">,
  to: Id<"spaces">,
  limit: number,
): Promise<number> {
  const rows = await ctx.db
    .query("processDrafts")
    .withIndex("by_spec", (q) => q.eq("specId", specId))
    .filter((q) => q.neq(q.field("spaceId"), to))
    .take(limit);
  for (const row of rows) await ctx.db.patch(row._id, { spaceId: to });
  return rows.length;
}

/**
 * Moves the children of one document or spec, up to MOVE_BATCH rows per run, and reschedules itself while the
 * budget runs out. A run that patches fewer rows than the budget found every table drained, so it stops.
 * Internal: only the move mutations above schedule it.
 */
export const moveChildren = internalMutation({
  args: {
    job: v.union(
      v.object({
        kind: v.literal("document"),
        id: v.id("documents"),
        fromSpaceId: v.id("spaces"),
      }),
      v.object({ kind: v.literal("spec"), id: v.id("specs") }),
    ),
  },
  handler: async (ctx, { job }): Promise<void> => {
    const moves: Move[] = [];
    if (job.kind === "document") {
      const documentId = job.id;
      const fromSpaceId = job.fromSpaceId;
      const doc = await ctx.db.get(documentId);
      // Gone, or without a space: nothing to follow.
      if (!doc || doc.spaceId === undefined) return;
      const to = doc.spaceId;
      moves.push(
        (limit) => moveChunks(ctx, "document", documentId, to, limit),
        (limit) => moveGraphEdges(ctx, documentId, to, limit),
      );
      // Links are taken from the space the document left; nothing to do when it has come back to that space.
      if (fromSpaceId !== to) {
        moves.push((limit) =>
          moveLinksNaming(ctx, fromSpaceId, doc.name, to, limit),
        );
      }
    } else {
      const specId = job.id;
      const spec = await ctx.db.get(specId);
      if (!spec || spec.spaceId === undefined) return;
      const to = spec.spaceId;
      moves.push(
        (limit) => moveChunks(ctx, "spec", specId, to, limit),
        (limit) => moveSpecLinks(ctx, specId, to, limit),
        (limit) => moveDrafts(ctx, specId, to, limit),
      );
    }
    const left = await spend(MOVE_BATCH, moves);
    if (left === 0)
      await ctx.scheduler.runAfter(0, internal.spaceMove.moveChildren, { job });
  },
});

/** True when the space already holds a document with this name. */
async function holdsName(
  ctx: QueryCtx,
  spaceId: Id<"spaces">,
  name: string,
): Promise<boolean> {
  const row = await ctx.db
    .query("documents")
    .withIndex("by_space_name", (q) =>
      q.eq("spaceId", spaceId).eq("name", name),
    )
    .first();
  return row !== null;
}

/**
 * S6: the other space holding a document with this name, when the current space has none. Null while spaces are
 * not ready (there is only one pool then).
 */
export const whereIsDocument = query({
  args: { name: v.string() },
  handler: async (ctx, { name }): Promise<Elsewhere> => {
    const { spaceId } = await requireSpace(ctx);
    if (spaceId === undefined) return null;
    if (await holdsName(ctx, spaceId, name)) return null;
    for (const space of await ctx.db.query("spaces").collect()) {
      if (space._id === spaceId) continue;
      if (await holdsName(ctx, space._id, name))
        return { spaceId: space._id, spaceName: space.name };
    }
    return null;
  },
});

/**
 * The space of one of the caller's chats, when it is not the current space (Ask `?c=` links). Null for another
 * user's chat, for a chat in the current space, and for a chat without a space.
 */
export const whereIsChat = query({
  args: { chatId: v.id("chats") },
  handler: async (ctx, { chatId }): Promise<Elsewhere> => {
    const { userId, spaceId } = await requireSpace(ctx);
    // Not ready (migrating or none): the scope is undefined while the backfill tags chats, so there is no "elsewhere" yet.
    if (spaceId === undefined) return null;
    const chat = await ctx.db.get(chatId);
    if (!chat || chat.userId !== userId) return null;
    if (chat.spaceId === undefined || chat.spaceId === spaceId) return null;
    const space = await ctx.db.get(chat.spaceId);
    return space ? { spaceId: space._id, spaceName: space.name } : null;
  },
});
