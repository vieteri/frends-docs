/** T045 — agentic Ask: tool loop, search_result citations remapped to sources, steps, usage kinds. */
import type Anthropic from "@anthropic-ai/sdk";
import { convexTest } from "convex-test";
import { afterEach, describe, expect, it, vi } from "vitest";
import { api } from "../_generated/api";
import schema from "../schema";
import { modules } from "../test.setup";
import { installFakeClaude } from "./claude.fake";
import { resolveDocument } from "./agent";

const newTest = () => convexTest(schema, modules);
const USER = "user1";
let fake: ReturnType<typeof installFakeClaude> | null = null;
afterEach(() => {
  fake?.restore();
  fake = null;
  delete process.env.ASK_MODE;
  vi.useRealTimers();
});

describe("resolveDocument", () => {
  const docs = [
    { documentId: "a" as never, name: "INT140.02 Varastoennusteet", description: "", processKey: null, updatedAt: 1 },
    { documentId: "b" as never, name: "INT140.01 Tuotteet", description: "", processKey: null, updatedAt: 1 },
    { documentId: "c" as never, name: "Generic SFTP", description: "", processKey: null, updatedAt: 1 },
  ];
  it("matches exact names, integration ids and unique substrings", () => {
    expect(resolveDocument("int140.02", docs)?.name).toBe("INT140.02 Varastoennusteet");
    expect(resolveDocument("Generic sftp", docs)?.name).toBe("Generic SFTP");
    expect(resolveDocument("Tuotteet", docs)?.name).toBe("INT140.01 Tuotteet");
    expect(resolveDocument("INT140", docs)).toBeNull();
    expect(resolveDocument("nothing", docs)).toBeNull();
  });
});

describe("ask in agent mode", () => {
  it("runs a tool turn, then answers with citations mapped to the tool's sources", async () => {
    process.env.ASK_MODE = "agent";
    vi.useFakeTimers();
    const t = newTest();
    const docId = await t.withIdentity({ subject: `${USER}|s` }).mutation(api.documents.upsert, {
      name: "INT100.01 Orders",
      description: "Orders to ERP",
      bpmn: "{}",
      document: "# Orders",
    });
    // Let the upsert's background indexing finish first, so it can't replace the chunk inserted below.
    fake = installFakeClaude(() => ({ content: [{ type: "text", text: "[]" }] as unknown as Anthropic.ContentBlock[] }));
    // 10 ms steps: jumping to the 15-minute stuck-run check (round 23) would fire it while a run is still going.
    await t.finishAllScheduledFunctions(() => vi.advanceTimersByTime(10));
    fake.restore();
    await t.run(async (ctx) => {
      for (const c of await ctx.db.query("chunks").collect()) await ctx.db.delete(c._id);
      for (const u of await ctx.db.query("usage").collect()) await ctx.db.delete(u._id);
    });
    await t.run((ctx) =>
      ctx.db.insert("chunks", {
        sourceType: "document",
        sourceId: docId.id,
        sourceName: "INT100.01 Orders",
        visibility: "shared",
        ordinal: 0,
        heading: "Yleiskuvaus",
        text: "Tilaukset siirretään ERP:iin joka yö.",
        summary: "",
        keywords: ["tilaus"],
        searchText: "tilaus erp",
      }),
    );
    fake = installFakeClaude((params, i) => {
      if (i === 0) {
        return {
          stopReason: "tool_use",
          content: [{ type: "tool_use", id: "tu1", name: "read_document", input: { name: "INT100.01" } }] as unknown as Anthropic.ContentBlock[],
        };
      }
      // The tool result went back as search_result blocks.
      const last = (params.messages.at(-1)!.content as Anthropic.ToolResultBlockParam[])[0]!;
      expect((last.content as Anthropic.SearchResultBlockParam[])[0]).toMatchObject({ type: "search_result", title: "INT100.01 Orders — Yleiskuvaus" });
      return {
        content: [
          {
            type: "text",
            text: "Tilaukset siirretään ERP:iin joka yö.",
            citations: [
              { type: "search_result_location", cited_text: "Tilaukset siirretään ERP:iin joka yö.", search_result_index: 0, start_block_index: 0, end_block_index: 1, source: "x", title: "y" },
            ],
          },
        ] as unknown as Anthropic.ContentBlock[],
      };
    });
    const { questionId: id } = await t.withIdentity({ subject: `${USER}|s` }).mutation(api.ask.ask, { question: "Mitä INT100.01 tekee?" });
    // 10 ms steps: jumping to the 15-minute stuck-run check (round 23) would fire it while a run is still going.
    await t.finishAllScheduledFunctions(() => vi.advanceTimersByTime(10));
    const row = await t.run((ctx) => ctx.db.get(id));
    expect(row?.error ?? row?.status).toBe("done");
    expect(row?.answer).toBe("Tilaukset siirretään ERP:iin joka yö.[1]");
    expect(row?.sources[0]).toMatchObject({ sourceName: "INT100.01 Orders", heading: "Yleiskuvaus" });
    expect(row?.citations).toEqual([{ sourceIndex: 0, citedText: "Tilaukset siirretään ERP:iin joka yö." }]);
    expect(row?.steps).toEqual([{ tool: "read_document", input: "INT100.01 Orders", results: 1 }]);
    // Two Claude calls: no keyword call; the follow-up turn isn't per-minute limited.
    const usage = await t.run((ctx) => ctx.db.query("usage").withIndex("by_user", (q) => q.eq("userId", USER)).collect());
    expect(usage.map((u) => u.kind).sort()).toEqual(["agent", "answer"]);
  });
});
