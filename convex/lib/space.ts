import { userError } from "./userError";
import { v } from "convex/values";
import type { Doc, Id } from "../_generated/dataModel";
import type { ActionCtx, MutationCtx, QueryCtx } from "../_generated/server";
import { internal } from "../_generated/api";
import { requireUserId } from "./auth";

/**
 * Client spaces (round 17, viet/SPEC-spaces.md).
 *
 * The app has three space states, decided by the Default space row:
 *  - "none": no Default space yet. Everything runs unscoped, exactly as before spaces: every row has
 *    `spaceId` undefined, and readers match `spaceId === undefined` (the same index, the same query).
 *  - "migrating": the backfill has created Default (ready: false) and is tagging rows. Public writes are
 *    refused for these few seconds; reads stay unscoped and may briefly miss already-tagged rows.
 *  - "ready": every row has a space. Readers match the user's current space, writers set it.
 *
 * `SpaceScope` is what readers filter on: an id, or undefined in "none"/"migrating".
 * Index queries use it as-is: `.withIndex("by_space_name", (q) => q.eq("spaceId", scope).eq("name", name))`.
 * The search index skips the spaceId filter when the scope is undefined (see `searchSpaceFilter`).
 */
export type SpaceScope = Id<"spaces"> | undefined;
export type SpaceState = "none" | "migrating" | "ready";

export const MIGRATING_MESSAGE = "Spaces are being set up. Try again in a minute.";
export const DEFAULT_SPACE_NAME = "Default";

type ReadCtx = Pick<QueryCtx, "db">;

/** The Default space row, or null before the backfill created it. */
export async function defaultSpace(ctx: ReadCtx): Promise<Doc<"spaces"> | null> {
  const all = await ctx.db.query("spaces").collect();
  return all.find((s) => s.isDefault) ?? null;
}

export async function spaceState(ctx: ReadCtx): Promise<SpaceState> {
  const def = await defaultSpace(ctx);
  if (!def) return "none";
  return def.ready ? "ready" : "migrating";
}

/**
 * The space `userId` works in: their `userSettings.currentSpaceId` when that space still exists, else Default.
 * Undefined unless spaces are ready.
 */
export async function scopeForUser(ctx: ReadCtx, userId: string): Promise<SpaceScope> {
  const def = await defaultSpace(ctx);
  if (!def || !def.ready) return undefined;
  const settings = await ctx.db
    .query("userSettings")
    .withIndex("by_user", (q) => q.eq("userId", userId))
    .unique();
  if (settings?.currentSpaceId) {
    const chosen = await ctx.db.get(settings.currentSpaceId);
    if (chosen) return chosen._id;
  }
  return def._id;
}

/** Public queries: the signed-in user and the space they read. Throws "Not signed in". */
export async function requireSpace(ctx: QueryCtx): Promise<{ userId: string; spaceId: SpaceScope }> {
  const userId = await requireUserId(ctx);
  return { userId, spaceId: await scopeForUser(ctx, userId) };
}

/**
 * Public mutations: like `requireSpace`, but refuses while the backfill runs, so no new untagged row is written
 * after the backfill passed its table.
 */
export async function requireSpaceForWrite(ctx: MutationCtx): Promise<{ userId: string; spaceId: SpaceScope }> {
  const userId = await requireUserId(ctx);
  if ((await spaceState(ctx)) === "migrating") throw userError("spacesMigrating", MIGRATING_MESSAGE);
  return { userId, spaceId: await scopeForUser(ctx, userId) };
}

/**
 * Public actions: the signed-in user and their space, through `internal.spaces.scopeFor`.
 * An action that writes must pass this spaceId on to the mutation that inserts, or better, let that mutation
 * take the space from a parent row it reads (see `spaceOfParent`).
 */
export async function requireSpaceInAction(ctx: ActionCtx): Promise<{ userId: string; spaceId: SpaceScope }> {
  const userId = await requireUserId(ctx);
  const { spaceId } = await ctx.runQuery(internal.spaces.scopeFor, { userId });
  return { userId, spaceId };
}

/** By-id reads: true when `row` exists and belongs to `scope`. Use it on every public `db.get` of a spaced table. */
export function inSpace(row: { spaceId?: Id<"spaces"> } | null | undefined, scope: SpaceScope): boolean {
  return !!row && row.spaceId === scope;
}

/**
 * Internal writers copy the space from the parent row they read at write time (a chunk from its document or spec,
 * a graph edge from its document, a draft from its spec, a turn from its chat). Throws when spaces are ready but
 * the parent has no space: such a row would be invisible in every space (re-run `spaces.backfill` first).
 */
export async function spaceOfParent(
  ctx: ReadCtx,
  parent: { spaceId?: Id<"spaces"> } | null | undefined,
): Promise<SpaceScope> {
  const scope = parent?.spaceId;
  if (scope === undefined && (await spaceState(ctx)) === "ready") {
    throw new Error("Spaces are ready but the parent row has no space; run spaces.backfill");
  }
  return scope;
}

/**
 * Search filter for the `chunks.search_text` index: `{ spaceId }` when scoped, nothing when unscoped
 * (before spaces every chunk is in the one pool). Usage:
 *   .withSearchIndex("search_text", (q) => {
 *     let s = q.search("searchText", text).eq("visibility", v);
 *     if (scope !== undefined) s = s.eq("spaceId", scope);
 *     return s;
 *   })
 */
export function scopedSearch<T extends { eq(field: "spaceId", value: Id<"spaces">): T }>(s: T, scope: SpaceScope): T {
  return scope === undefined ? s : s.eq("spaceId", scope);
}

/**
 * Internal function args carry the space as `spaceId: spaceArg` — required, null meaning unscoped — so TypeScript
 * makes every caller pass it (an optional arg forgotten in the "ready" state would search every space).
 * Pass `argOf(scope)` in, and read it back with `scopeOf(arg)`.
 */
export const spaceArg = v.union(v.id("spaces"), v.null());
export const argOf = (scope: SpaceScope): Id<"spaces"> | null => scope ?? null;
export const scopeOf = (arg: Id<"spaces"> | null | undefined): SpaceScope => arg ?? undefined;

/** Insert fields for a row's space: `{ spaceId }`, or nothing when unscoped (no `spaceId: undefined` field). */
export const withSpace = (scope: SpaceScope): { spaceId?: Id<"spaces"> } => (scope === undefined ? {} : { spaceId: scope });
