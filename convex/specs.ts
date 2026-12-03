/**
 * T010 — OpenAPI specs, per user. create/update set indexStatus "pending" and
 * schedule internal.indexing.indexSpec({ specId, run }) through scheduleIndexing; remove deletes chunks too.
 * Every public function requires sign-in (lib/auth.requireUserId).
 * Round 17 (client spaces): a spec belongs to one space and its owner. Lists and by-id reads show only the
 * caller's current space; a spec from another space or another user acts as not found.
 */
import { ConvexError, v } from "convex/values";
import { internalMutation, internalQuery, mutation, query } from "./_generated/server";
import type { MutationCtx } from "./_generated/server";
import type { Doc, Id } from "./_generated/dataModel";
import { indexStatus } from "./schema";
import { inSpace, requireSpace, requireSpaceForWrite, withSpace } from "./lib/space";
import { deleteChunksForSource } from "./lib/chunks";
import { isCurrentRun, nextIndexRun, scheduleIndexing } from "./indexing";

/** Trimmed name; blank names are rejected. */
function cleanName(specName: string): string {
  const trimmed = specName.trim();
  if (!trimmed) throw new ConvexError("Spec name is required");
  return trimmed;
}

/** The text is stored as given; it only has to parse. */
function assertJson(fullSpec: string): void {
  try {
    JSON.parse(fullSpec);
  } catch {
    throw new ConvexError("Spec must be valid JSON");
  }
}

/** Own spec in the caller's current space, or throws "Spec not found" (also for another user's or space's spec). */
async function requireOwnSpec(ctx: MutationCtx, id: Id<"specs">): Promise<Doc<"specs">> {
  const { userId, spaceId } = await requireSpaceForWrite(ctx);
  const spec = await ctx.db.get(id);
  if (!spec || spec.userId !== userId || !inSpace(spec, spaceId)) throw new ConvexError("Spec not found");
  return spec;
}

/** Caller's specs in their current space, newest first. */
export const list = query({
  args: {},
  handler: async (ctx): Promise<Doc<"specs">[]> => {
    const { userId, spaceId } = await requireSpace(ctx);
    return ctx.db
      .query("specs")
      .withIndex("by_space_user", (q) => q.eq("spaceId", spaceId).eq("userId", userId))
      .order("desc")
      .collect();
  },
});

/** Own spec in the current space only; null otherwise. */
export const get = query({
  args: { id: v.id("specs") },
  handler: async (ctx, { id }): Promise<Doc<"specs"> | null> => {
    const { userId, spaceId } = await requireSpace(ctx);
    const spec = await ctx.db.get(id);
    return spec && spec.userId === userId && inSpace(spec, spaceId) ? spec : null;
  },
});

export const create = mutation({
  args: { specName: v.string(), specVersion: v.optional(v.string()), fullSpec: v.string() },
  handler: async (ctx, { specName, specVersion, fullSpec }): Promise<Id<"specs">> => {
    const { userId, spaceId } = await requireSpaceForWrite(ctx);
    const name = cleanName(specName);
    assertJson(fullSpec);

    const id = await ctx.db.insert("specs", {
      userId,
      ...withSpace(spaceId),
      specName: name,
      ...(specVersion === undefined ? {} : { specVersion }),
      fullSpec,
      updatedAt: Date.now(),
      indexStatus: "pending",
      indexRun: 1,
    });
    await scheduleIndexing(ctx, { sourceType: "spec", id }, 1);
    return id;
  },
});

/**
 * Patches the given fields. Re-indexes only when the name or the spec text
 * actually changes; a version-only edit leaves the index alone.
 */
export const update = mutation({
  args: {
    id: v.id("specs"),
    specName: v.optional(v.string()),
    specVersion: v.optional(v.string()),
    fullSpec: v.optional(v.string()),
  },
  handler: async (ctx, { id, specName, specVersion, fullSpec }): Promise<null> => {
    const spec = await requireOwnSpec(ctx, id);

    const name = specName === undefined ? undefined : cleanName(specName);
    if (fullSpec !== undefined) assertJson(fullSpec);

    const nameChanged = name !== undefined && name !== spec.specName;
    const specChanged = fullSpec !== undefined && fullSpec !== spec.fullSpec;
    // A failed index is retried on any save.
    const reindex = nameChanged || specChanged || spec.indexStatus === "error";
    const run = nextIndexRun(spec);

    await ctx.db.patch(id, {
      updatedAt: Date.now(),
      ...(name === undefined ? {} : { specName: name }),
      ...(specVersion === undefined ? {} : { specVersion }),
      ...(fullSpec === undefined ? {} : { fullSpec }),
      ...(reindex ? { indexStatus: "pending" as const, indexError: undefined, indexRun: run } : {}),
    });
    if (reindex) await scheduleIndexing(ctx, { sourceType: "spec", id }, run);
    return null;
  },
});

/** Deletes the spec and its chunks (lib/chunks.deleteChunksForSource). */
export const remove = mutation({
  args: { id: v.id("specs") },
  handler: async (ctx, { id }): Promise<null> => {
    await requireOwnSpec(ctx, id);
    await deleteChunksForSource(ctx, "spec", id);
    // Endpoint links and drafts belong to the spec (T053).
    for (const link of await ctx.db.query("apiLinks").withIndex("by_spec_endpoint", (q) => q.eq("specId", id)).collect()) {
      await ctx.db.delete(link._id);
    }
    for (const draft of await ctx.db.query("processDrafts").withIndex("by_spec", (q) => q.eq("specId", id)).collect()) {
      await ctx.db.delete(draft._id);
    }
    await ctx.db.delete(id);
    return null;
  },
});

/** For indexing (T004). */
export const getById = internalQuery({
  args: { specId: v.id("specs") },
  handler: async (ctx, { specId }) => ctx.db.get(specId),
});

/** For indexing (T004). No-op if the spec was deleted, or (round 23) if `run` is no longer its indexing run. */
export const setIndexStatus = internalMutation({
  args: { specId: v.id("specs"), indexStatus, indexError: v.optional(v.string()), run: v.optional(v.number()) },
  returns: v.null(),
  handler: async (ctx, { specId, indexStatus, indexError, run }) => {
    const spec = await ctx.db.get(specId);
    if (spec && isCurrentRun(spec, run)) await ctx.db.patch(specId, { indexStatus, indexError });
    return null;
  },
});
