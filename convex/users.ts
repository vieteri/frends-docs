import { ConvexError, v } from "convex/values";
import { internalMutation, query, type MutationCtx } from "./_generated/server";
import type { Id } from "./_generated/dataModel";
import { getUserId } from "./lib/auth";
import { nextIndexRun, scheduleIndexing } from "./indexing";

/**
 * Convex Auth `createUser` callback: runs once per new account, inside the
 * sign-up mutation (a throw rolls the whole sign-up back). The profile comes
 * from `signUp` in auth.ts: `{ email }`, already normalized.
 */
export const createUser = internalMutation({
  args: { method: v.object({ name: v.string(), profile: v.any() }) },
  returns: v.id("users"),
  handler: async (ctx, { method }): Promise<Id<"users">> => {
    const email: unknown = method.profile?.email;
    if (typeof email !== "string" || email === "") {
      throw new ConvexError("Cannot create a user without an email.");
    }
    const userId = await ctx.db.insert("users", { email });
    await claimImportedSpecs(ctx, email, userId);
    return userId;
  },
});

/** Prefix for specs imported from Supabase before their owner has a Convex account. */
export const PENDING_OWNER_PREFIX = "pending:";

/**
 * Specs imported with `userId = "pending:<email>"` (scripts/import-supabase.ts --owner-email)
 * become this user's on sign-up and are indexed then.
 */
async function claimImportedSpecs(ctx: MutationCtx, email: string, userId: Id<"users">) {
  const pending = await ctx.db
    .query("specs")
    .withIndex("by_user", (q) => q.eq("userId", PENDING_OWNER_PREFIX + email.toLowerCase()))
    .collect();
  for (const spec of pending) {
    const run = nextIndexRun(spec);
    await ctx.db.patch(spec._id, { userId, indexStatus: "pending", indexError: undefined, indexRun: run });
    await scheduleIndexing(ctx, { sourceType: "spec", id: spec._id }, run);
  }
}

/** The signed-in user's email, or null when signed out. */
export const me = query({
  args: {},
  returns: v.union(v.null(), v.object({ email: v.string() })),
  handler: async (ctx): Promise<{ email: string } | null> => {
    const userId = await getUserId(ctx);
    if (userId === null) return null;
    const id = ctx.db.normalizeId("users", userId);
    if (id === null) return null;
    const user = await ctx.db.get(id);
    return user ? { email: user.email } : null;
  },
});
