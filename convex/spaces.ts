import { userError } from "./lib/userError";
import { v } from "convex/values";
import { internalMutation, internalQuery, mutation, query } from "./_generated/server";
import type { MutationCtx, QueryCtx } from "./_generated/server";
import type { Id, TableNames } from "./_generated/dataModel";
import { internal } from "./_generated/api";
import { requireUserId } from "./lib/auth";
import { DEFAULT_SPACE_NAME, defaultSpace, scopeForUser, spaceState } from "./lib/space";
import type { SpaceState } from "./lib/space";
import { syncSummaryOfRow } from "./lib/documentSummary";

/** Round 17 — client spaces (viet/SPEC-spaces.md). Management, the current space, and the one-time backfill. */

export const MAX_SPACE_NAME = 60;

export type SpaceListItem = { _id: Id<"spaces">; name: string; isDefault: boolean };
export type SpaceList = { state: SpaceState; current: Id<"spaces"> | null; spaces: SpaceListItem[] };

/** Every space (sorted: Default first, then by name) and the caller's current one. */
export const list = query({
  args: {},
  handler: async (ctx): Promise<SpaceList> => {
    const userId = await requireUserId(ctx);
    const state = await spaceState(ctx);
    const rows = await ctx.db.query("spaces").collect();
    const spaces = rows
      .map((s) => ({ _id: s._id, name: s.name, isDefault: !!s.isDefault }))
      .sort((a, b) => Number(b.isDefault) - Number(a.isDefault) || a.name.localeCompare(b.name));
    const current = (await scopeForUser(ctx, userId)) ?? null;
    return { state, current, spaces };
  },
});

/** Internal: the space a user works in (for actions). */
export const scopeFor = internalQuery({
  args: { userId: v.string() },
  handler: async (ctx, { userId }): Promise<{ spaceId: Id<"spaces"> | undefined }> => ({
    spaceId: await scopeForUser(ctx, userId),
  }),
});

async function requireReady(ctx: QueryCtx): Promise<void> {
  if ((await spaceState(ctx)) !== "ready") throw userError("spacesNotSetUp", "Spaces are not set up yet.");
}

/** Trimmed name, 1–60 characters, unique (case-insensitive) among spaces. */
async function checkName(ctx: QueryCtx, raw: string, except?: Id<"spaces">): Promise<string> {
  const name = raw.trim().replace(/\s+/g, " ");
  if (!name) throw userError("spaceNameEmpty", "Give the space a name.");
  if (name.length > MAX_SPACE_NAME) throw userError("spaceNameTooLong", `A space name is at most ${MAX_SPACE_NAME} characters.`, { max: MAX_SPACE_NAME });
  const all = await ctx.db.query("spaces").collect();
  if (all.some((s) => s._id !== except && s.name.toLowerCase() === name.toLowerCase())) {
    throw userError("spaceNameTaken", `A space named "${name}" already exists.`, { name });
  }
  return name;
}

async function setCurrentFor(ctx: MutationCtx, userId: string, spaceId: Id<"spaces">): Promise<void> {
  const settings = await ctx.db
    .query("userSettings")
    .withIndex("by_user", (q) => q.eq("userId", userId))
    .unique();
  if (settings) await ctx.db.patch(settings._id, { currentSpaceId: spaceId });
  else await ctx.db.insert("userSettings", { userId, currentSpaceId: spaceId });
}

/** Switch the caller's current space. */
export const setCurrent = mutation({
  args: { spaceId: v.id("spaces") },
  handler: async (ctx, { spaceId }) => {
    const userId = await requireUserId(ctx);
    await requireReady(ctx);
    if (!(await ctx.db.get(spaceId))) throw userError("spaceGone", "That space no longer exists.");
    await setCurrentFor(ctx, userId, spaceId);
  },
});

/** Create a space and make it the caller's current one. */
export const create = mutation({
  args: { name: v.string() },
  handler: async (ctx, args): Promise<Id<"spaces">> => {
    const userId = await requireUserId(ctx);
    await requireReady(ctx);
    const name = await checkName(ctx, args.name);
    const id = await ctx.db.insert("spaces", { name, createdAt: Date.now(), createdBy: userId });
    await setCurrentFor(ctx, userId, id);
    return id;
  },
});

export const rename = mutation({
  args: { spaceId: v.id("spaces"), name: v.string() },
  handler: async (ctx, args) => {
    await requireUserId(ctx);
    await requireReady(ctx);
    if (!(await ctx.db.get(args.spaceId))) throw userError("spaceGone", "That space no longer exists.");
    await ctx.db.patch(args.spaceId, { name: await checkName(ctx, args.name, args.spaceId) });
  },
});

/** Tables whose rows belong to a space, with an index whose first field is `spaceId`. */
export const SPACED_TABLES = [
  ["documents", "by_space_name"],
  ["specs", "by_space_user"],
  ["chunks", "by_space"],
  ["questions", "by_space_user"],
  ["chats", "by_space_user"],
  ["generations", "by_space_user"],
  ["apiLinks", "by_space_document"],
  ["processDrafts", "by_space"],
  ["importJobs", "by_space_user"],
  ["graphEdges", "by_space_to"],
  ["graphSystems", "by_space_group"],
  ["evalCases", "by_space_suite"],
  ["evalRuns", "by_space_suite"],
] as const satisfies readonly (readonly [TableNames, string])[];

/** What keeps a space from being deleted: the user-facing material in it. */
const CONTENT_TABLES = ["documents", "specs", "chats", "questions", "generations", "importJobs"] as const;
/** English noun for the not-empty refusal (the client translates by code: serverErrors.spaceNotEmpty_<table>). */
const NOT_EMPTY_NOUN: Record<(typeof CONTENT_TABLES)[number], string> = {
  documents: "documents",
  specs: "APIs",
  chats: "chats",
  questions: "questions",
  generations: "generated documents",
  importJobs: "imports",
};
/** Rows that follow a document or spec when it moves; present in an emptied space only while a move drains. */
const CHILD_TABLES = ["chunks", "graphEdges", "apiLinks", "processDrafts"] as const;
/** Rows that belong to the space itself and are deleted with it. */
const OWNED_TABLES = ["graphSystems", "evalCases", "evalRuns"] as const;

// Dynamic table + index names: Convex's types need a concrete table, so the loop goes through `any` here only.
/* eslint-disable @typescript-eslint/no-explicit-any */
function bySpace(ctx: QueryCtx, table: string, index: string, spaceId: Id<"spaces"> | undefined) {
  return (ctx.db.query(table as any) as any).withIndex(index, (q: any) => q.eq("spaceId", spaceId));
}
/* eslint-enable @typescript-eslint/no-explicit-any */

/** Delete an empty space. Default and spaces with documents, APIs, chats or runs are refused with a reason. */
export const remove = mutation({
  args: { spaceId: v.id("spaces") },
  handler: async (ctx, { spaceId }) => {
    const userId = await requireUserId(ctx);
    await requireReady(ctx);
    const space = await ctx.db.get(spaceId);
    if (!space) return;
    if (space.isDefault) throw userError("defaultUndeletable", "The Default space can't be deleted.");
    for (const table of CONTENT_TABLES) {
      const index = SPACED_TABLES.find(([t]) => t === table)![1];
      if (await bySpace(ctx, table, index, spaceId).first()) {
        throw userError(`spaceNotEmpty_${table}`, `"${space.name}" isn't empty. Move or delete its ${NOT_EMPTY_NOUN[table]} first.`, { space: space.name });
      }
    }
    // Drafts without an endpoint (round 18) belong to no spec: they are content of the space itself.
    const standalone = await ctx.db
      .query("processDrafts")
      .withIndex("by_space", (q) => q.eq("spaceId", spaceId))
      .filter((q) => q.eq(q.field("specId"), undefined))
      .first();
    if (standalone)
      throw userError("spaceNotEmpty_drafts", `"${space.name}" isn't empty. Move or delete its drafts first.`, { space: space.name });
    // Children of moved documents and specs drain in scheduled batches (spaceMove): never delete them in transit.
    for (const table of CHILD_TABLES) {
      const index = SPACED_TABLES.find(([t]) => t === table)![1];
      if (await bySpace(ctx, table, index, spaceId).first()) {
        throw userError("spaceDraining", `Items are still moving out of "${space.name}". Try again in a minute.`, { space: space.name });
      }
    }
    // What is left belongs to the space alone (system names, eval data) and goes with it.
    for (const table of OWNED_TABLES) {
      const index = SPACED_TABLES.find(([t]) => t === table)![1];
      for (const row of await bySpace(ctx, table, index, spaceId).collect()) await ctx.db.delete(row._id);
    }
    await ctx.db.delete(spaceId);
    const def = await defaultSpace(ctx);
    const settings = await ctx.db
      .query("userSettings")
      .withIndex("by_user", (q) => q.eq("userId", userId))
      .unique();
    if (settings?.currentSpaceId === spaceId && def) await ctx.db.patch(settings._id, { currentSpaceId: def._id });
  },
});

// ---------------------------------------------------------------------------
// Backfill: `npx convex run spaces:backfill` (prod: only with the user's yes).
// ---------------------------------------------------------------------------

export const BACKFILL_BATCH = 100;

/** Runs that would write an untagged row while the backfill passes: the backfill waits until none is left. */
async function inFlight(ctx: QueryCtx): Promise<string[]> {
  const busy: string[] = [];
  const active = (s: string) => s === "pending" || s === "running";
  if ((await ctx.db.query("questions").collect()).some((r) => active(r.status))) busy.push("answers");
  if ((await ctx.db.query("generations").collect()).some((r) => active(r.status))) busy.push("generations");
  if ((await ctx.db.query("importJobs").collect()).some((r) => r.status === "running")) busy.push("imports");
  if ((await ctx.db.query("evalRuns").collect()).some((r) => active(r.status))) busy.push("eval runs");
  if ((await ctx.db.query("documents").collect()).some((r) => r.indexStatus === "pending")) busy.push("document indexing");
  if ((await ctx.db.query("specs").collect()).some((r) => r.indexStatus === "pending")) busy.push("API indexing");
  return busy;
}

/**
 * Create Default (not ready) and start tagging every row without a space. Refuses while runs are in flight.
 * Re-runnable after ready: it then only tags strays and keeps Default ready.
 */
export const backfill = internalMutation({
  args: {},
  handler: async (ctx): Promise<string> => {
    let def = await defaultSpace(ctx);
    if (!def || !def.ready) {
      const busy = await inFlight(ctx);
      if (busy.length) return `Not started: wait for ${busy.join(", ")} to finish.`;
    }
    if (!def) {
      const id = await ctx.db.insert("spaces", {
        name: DEFAULT_SPACE_NAME,
        createdAt: Date.now(),
        createdBy: "backfill",
        isDefault: true,
        ready: false,
      });
      def = (await ctx.db.get(id))!;
    }
    await ctx.scheduler.runAfter(0, internal.spaces.backfillStep, { spaceId: def._id });
    return `Backfill started into "${def.name}".`;
  },
});

export const backfillStep = internalMutation({
  args: { spaceId: v.id("spaces") },
  handler: async (ctx, { spaceId }) => {
    let tagged = 0;
    for (const [table, index] of SPACED_TABLES) {
      const rows = await bySpace(ctx, table, index, undefined).take(BACKFILL_BATCH - tagged);
      for (const row of rows) {
        await ctx.db.patch(row._id, { spaceId });
        // T133: a document's summary mirrors its space. The row is in hand, so it is not read a second time.
        if (table === "documents") await syncSummaryOfRow(ctx, row._id, { ...row, spaceId });
      }
      tagged += rows.length;
      if (tagged >= BACKFILL_BATCH) break;
    }
    if (tagged > 0) {
      await ctx.scheduler.runAfter(0, internal.spaces.backfillStep, { spaceId });
      return;
    }
    const def = await ctx.db.get(spaceId);
    if (def && !def.ready) await ctx.db.patch(spaceId, { ready: true });
  },
});

/** Delivery check: rows still without a space, per table (all 0 once the backfill is done; capped at 1000), the state, and runs in flight. */
export const backfillStatus = internalQuery({
  args: {},
  handler: async (ctx) => {
    const untagged: Record<string, number> = {};
    for (const [table, index] of SPACED_TABLES) {
      untagged[table] = (await bySpace(ctx, table, index, undefined).take(1000)).length;
    }
    // What would make `backfill` wait (orphaned pending/running rows show up here too).
    return { state: await spaceState(ctx), untagged, busy: await inFlight(ctx) };
  },
});
