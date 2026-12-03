import { convexTest } from "convex-test";
import { describe, expect, it } from "vitest";
import { internal } from "./_generated/api";
import schema from "./schema";
import { modules } from "./test.setup";

const chunk = (visibility: string, sourceName: string, searchText: string) => ({
  sourceType: (visibility === "shared" ? "document" : "spec") as "document" | "spec",
  sourceId: sourceName,
  sourceName,
  visibility,
  ordinal: 0,
  heading: "h",
  text: searchText,
  summary: "",
  keywords: [],
  searchText,
});

describe("searchChunks", () => {
  it("returns shared chunks and only the caller's own spec chunks", async () => {
    const t = convexTest(schema, modules);
    await t.run(async (ctx) => {
      await ctx.db.insert("chunks", chunk("shared", "doc-a", "tilaus sap order"));
      await ctx.db.insert("chunks", chunk("u1", "spec-u1", "tilaus api orders"));
      await ctx.db.insert("chunks", chunk("u2", "spec-u2", "tilaus secret"));
      await ctx.db.insert("chunks", chunk("shared", "doc-b", "lasku invoice"));
    });
    const hits = await t.query(internal.retrieval.searchChunks, { userId: "u1", spaceId: null, keywords: ["tilaus"], limit: 10 });
    expect(hits.map((h) => h.sourceName).sort()).toEqual(["doc-a", "spec-u1"]);
  });

  it("returns nothing for empty keywords", async () => {
    const t = convexTest(schema, modules);
    expect(await t.query(internal.retrieval.searchChunks, { userId: "u1", spaceId: null, keywords: [], limit: 5 })).toEqual([]);
  });
});
