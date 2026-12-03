/** Test-only helpers for scoped (spaces ready) tests. Convex skips this file (two dots). */
import type { TestConvex } from "convex-test";
import type schema from "../schema";
import type { Id } from "../_generated/dataModel";

type T = TestConvex<typeof schema>;

/** Spaces in the "ready" state: a ready Default plus one space per extra name. */
export async function readySpaces(
  t: T,
  names: string[] = ["B"],
): Promise<{ def: Id<"spaces">; byName: Record<string, Id<"spaces">> }> {
  return t.run(async (ctx) => {
    const now = Date.now();
    const def = await ctx.db.insert("spaces", {
      name: "Default",
      createdAt: now,
      createdBy: "test",
      isDefault: true,
      ready: true,
    });
    const byName: Record<string, Id<"spaces">> = { Default: def };
    for (const name of names) byName[name] = await ctx.db.insert("spaces", { name, createdAt: now, createdBy: "test" });
    return { def, byName };
  });
}

/** Make `spaceId` the current space of `userId` (the part of a test subject before "|"). */
export async function useSpace(t: T, userId: string, spaceId: Id<"spaces">): Promise<void> {
  await t.run(async (ctx) => {
    const row = await ctx.db
      .query("userSettings")
      .withIndex("by_user", (q) => q.eq("userId", userId))
      .unique();
    if (row) await ctx.db.patch(row._id, { currentSpaceId: spaceId });
    else await ctx.db.insert("userSettings", { userId, currentSpaceId: spaceId });
  });
}
