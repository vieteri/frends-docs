import { v } from "convex/values";
import { internalQuery } from "./_generated/server";
import type { Doc } from "./_generated/dataModel";
import { sourceType } from "./schema";
import { MAX_QUERY_TERMS } from "./lib/keywords";
import { scopeOf, scopedSearch, spaceArg } from "./lib/space";

export type ChunkHit = Pick<
  Doc<"chunks">,
  "_id" | "sourceType" | "sourceId" | "sourceName" | "heading" | "text" | "summary"
>;

const chunkHit = v.object({
  _id: v.id("chunks"),
  sourceType,
  sourceId: v.string(),
  sourceName: v.string(),
  heading: v.string(),
  text: v.string(),
  summary: v.string(),
});

/**
 * Full-text search over chunks the user may see in one space: shared docs + the user's own specs.
 * `keywords` should already be Claude-normalized base forms (lib/keywords.ts).
 * Results from the two visibilities are interleaved, each in relevance order.
 */
export const searchChunks = internalQuery({
  args: {
    userId: v.string(),
    /** Round 17: the space searched (null = unscoped, before spaces). */
    spaceId: spaceArg,
    keywords: v.array(v.string()),
    limit: v.number(),
    sourceType: v.optional(sourceType),
  },
  returns: v.array(chunkHit),
  handler: async (ctx, { userId, spaceId, keywords, limit, sourceType: onlyType }) => {
    const scope = scopeOf(spaceId);
    const terms = keywords.slice(0, MAX_QUERY_TERMS).join(" ").trim();
    if (!terms || limit <= 0) return [];
    const search = (visibility: string) =>
      ctx.db
        .query("chunks")
        .withSearchIndex("search_text", (q) => {
          const base = scopedSearch(q.search("searchText", terms).eq("visibility", visibility), scope);
          return onlyType ? base.eq("sourceType", onlyType) : base;
        })
        .take(limit);
    const [shared, mine] = await Promise.all([search("shared"), search(userId)]);
    const merged: Doc<"chunks">[] = [];
    for (let i = 0; merged.length < limit && (i < shared.length || i < mine.length); i++) {
      if (i < shared.length) merged.push(shared[i]!);
      if (merged.length < limit && i < mine.length) merged.push(mine[i]!);
    }
    return merged.map(({ _id, sourceType, sourceId, sourceName, heading, text, summary }) => ({
      _id,
      sourceType,
      sourceId,
      sourceName,
      heading,
      text,
      summary,
    }));
  },
});
