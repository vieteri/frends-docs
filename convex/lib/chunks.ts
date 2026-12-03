import type { MutationCtx } from "../_generated/server";

/** Deletes every chunk of one source. Usable from any mutation. */
export async function deleteChunksForSource(
  ctx: MutationCtx,
  sourceType: "document" | "spec",
  sourceId: string,
): Promise<number> {
  const rows = await ctx.db
    .query("chunks")
    .withIndex("by_source", (q) => q.eq("sourceType", sourceType).eq("sourceId", sourceId))
    .collect();
  for (const row of rows) await ctx.db.delete(row._id);
  return rows.length;
}
