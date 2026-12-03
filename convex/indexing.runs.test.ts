/**
 * Round 23 (viet/archive/SPEC-stuck-runs.md): indexing runs carry the source's `indexRun`. A stale run writes nothing
 * (S1), a run without a number writes as before (S2), and a run that never finished is marked an error (S5).
 */
import { convexTest } from "convex-test";
import { afterEach, describe, expect, it, vi } from "vitest";
import { internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import schema from "./schema";
import { modules } from "./test.setup";
import { installFakeClaude } from "./lib/claude.fake";
import { saveDocument } from "./documents";
import { STUCK_AFTER_MS, STUCK_INDEX } from "./lib/watchdog";
import { syncDocumentSummary } from "./lib/documentSummary";

let fake: ReturnType<typeof installFakeClaude> | null = null;
afterEach(() => {
  fake?.restore();
  fake = null;
  vi.useRealTimers();
});

const setup = () => convexTest(schema, modules);
type T = ReturnType<typeof setup>;

type IndexItem = { index: number; heading: string; text: string };

/** Answers every indexing call with `keyword` for each chunk. */
function indexReply(keyword: string) {
  return (params: Parameters<Parameters<typeof installFakeClaude>[0]>[0]) => ({
    json: {
      chunks: (JSON.parse(params.messages[0]!.content as string) as IndexItem[]).map((c) => ({
        index: c.index,
        summary: `Summary ${c.index}`,
        keywords: [keyword],
      })),
    },
  });
}

async function insertDocument(t: T, fields: Partial<Doc<"documents">> = {}): Promise<Id<"documents">> {
  return t.run(async (ctx) => {
    const id = await ctx.db.insert("documents", {
      name: "Order sync",
      description: "",
      bpmn: "{}",
      document: "# Old\nalpha",
      rank: 5,
      updatedAt: 1,
      updatedBy: "u1",
      indexStatus: "pending",
      ...fields,
    });
    await syncDocumentSummary(ctx, id);
    return id;
  });
}

async function insertSpec(t: T, fields: Partial<Doc<"specs">> = {}): Promise<Id<"specs">> {
  return t.run((ctx) =>
    ctx.db.insert("specs", {
      userId: "u1",
      specName: "Orders API",
      fullSpec: JSON.stringify({
        openapi: "3.0.3",
        info: { title: "Orders API", version: "1" },
        paths: { "/orders": { get: { summary: "List orders", responses: { "200": { description: "OK" } } } } },
      }),
      updatedAt: 1,
      indexStatus: "pending",
      ...fields,
    }),
  );
}

async function chunksOf(t: T, sourceId: string) {
  const rows = await t.run((ctx) => ctx.db.query("chunks").collect());
  return rows.filter((r) => r.sourceId === sourceId).sort((a, b) => a.ordinal - b.ordinal);
}

const docOf = (t: T, id: Id<"documents">) => t.run((ctx) => ctx.db.get(id));
const summaryOf = (t: T, id: Id<"documents">) =>
  t.run((ctx) => ctx.db.query("documentSummaries").withIndex("by_document", (q) => q.eq("documentId", id)).first());

async function scheduled(t: T) {
  return t.run((ctx) => ctx.db.system.query("_scheduled_functions").collect());
}

describe("S1 — a stale indexing run writes nothing", () => {
  it("two quick saves: only the second save's text is indexed, with one Claude call", async () => {
    vi.useFakeTimers();
    const t = setup();
    fake = installFakeClaude(indexReply("kw"));
    const save = (document: string) =>
      t.run((ctx) => saveDocument(ctx, "u1", undefined, { name: "Order sync", description: "", bpmn: "{}", document }));
    const { id } = await save("# First\nalpha");
    await save("# Second\nbeta");
    expect((await docOf(t, id))?.indexRun).toBe(2);
    expect((await summaryOf(t, id))?.indexRun).toBe(2);

    await t.finishAllScheduledFunctions(vi.runAllTimers);

    expect((await chunksOf(t, id)).map((c) => c.heading)).toEqual(["Second"]);
    expect((await docOf(t, id))?.indexStatus).toBe("indexed");
    // The first run saw it was stale before calling Claude.
    expect(fake.calls).toHaveLength(1);
  });

  it("each save schedules its run and a stuck check STUCK_AFTER_MS later", async () => {
    const t = setup();
    const { id } = await t.run((ctx) =>
      saveDocument(ctx, "u1", undefined, { name: "Order sync", description: "", bpmn: "{}", document: "# A\na" }),
    );
    const jobs = await scheduled(t);
    const index = jobs.find((j) => j.name.includes("indexDocument"));
    const check = jobs.find((j) => j.name.includes("expireIfStuck"));
    expect(index?.args[0]).toEqual({ documentId: id, run: 1 });
    expect(check?.args[0]).toEqual({ sourceType: "document", sourceId: id, run: 1 });
    expect(check!.scheduledTime - index!.scheduledTime).toBeGreaterThanOrEqual(STUCK_AFTER_MS - 1000);
  });

  it("a run that finishes after a newer save keeps the newer chunks and status", async () => {
    const t = setup();
    const documentId = await insertDocument(t, { indexRun: 1 });
    fake = installFakeClaude(indexReply("old"));
    await t.action(internal.indexing.indexDocument, { documentId, run: 1 });
    expect((await chunksOf(t, documentId)).map((c) => c.keywords)).toEqual([["old"]]);

    // A newer save took run 2 and has not finished; run 1 retries its writes late.
    await t.run((ctx) => ctx.db.patch(documentId, { indexRun: 2, indexStatus: "pending", document: "# New\nbeta" }));
    await t.mutation(internal.indexing.replaceChunks, {
      sourceType: "document",
      sourceId: documentId,
      sourceName: "Order sync",
      visibility: "shared",
      chunks: [{ ordinal: 0, heading: "Stale", text: "x", summary: "", keywords: ["stale"] }],
      run: 1,
    });
    await t.mutation(internal.documents.setIndexStatus, { documentId, indexStatus: "indexed", run: 1 });

    expect((await chunksOf(t, documentId)).map((c) => c.heading)).toEqual(["Old"]);
    expect((await docOf(t, documentId))?.indexStatus).toBe("pending");
  });

  it("a stale spec run makes no Claude call and changes nothing", async () => {
    const t = setup();
    const specId = await insertSpec(t, { indexRun: 3 });
    fake = installFakeClaude(indexReply("spec"));
    await t.action(internal.indexing.indexSpec, { specId, run: 2 });
    expect(fake.calls).toHaveLength(0);
    expect(await chunksOf(t, specId)).toHaveLength(0);
    await t.mutation(internal.specs.setIndexStatus, { specId, indexStatus: "error", indexError: "late", run: 2 });
    expect((await t.run((ctx) => ctx.db.get(specId)))?.indexStatus).toBe("pending");

    await t.action(internal.indexing.indexSpec, { specId, run: 3 });
    expect((await t.run((ctx) => ctx.db.get(specId)))?.indexStatus).toBe("indexed");
  });

  it("reindexAll bumps each run it schedules", async () => {
    const t = setup();
    const documentId = await insertDocument(t, { indexRun: 4 });
    const specId = await insertSpec(t);
    await t.mutation(internal.indexing.reindexAll, {});
    expect((await docOf(t, documentId))?.indexRun).toBe(5);
    expect((await t.run((ctx) => ctx.db.get(specId)))?.indexRun).toBe(1);
    const args = (await scheduled(t)).filter((j) => j.name.includes("index")).map((j) => j.args[0]);
    expect(args).toContainEqual({ documentId, run: 5 });
    expect(args).toContainEqual({ specId, run: 1 });
  });
});

describe("S2 — a run without a number writes as before", () => {
  it("indexes and sets the status even though the row has a run number", async () => {
    const t = setup();
    const documentId = await insertDocument(t, { indexRun: 7 });
    fake = installFakeClaude(indexReply("legacy"));
    await t.action(internal.indexing.indexDocument, { documentId });
    expect((await chunksOf(t, documentId)).map((c) => c.keywords)).toEqual([["legacy"]]);
    expect((await docOf(t, documentId))?.indexStatus).toBe("indexed");
  });
});

describe("S5 — a run that never finished becomes an error", () => {
  it("marks a pending document on the current run, and its summary", async () => {
    const t = setup();
    const documentId = await insertDocument(t, { indexRun: 2 });
    await t.mutation(internal.indexing.expireIfStuck, { sourceType: "document", sourceId: documentId, run: 2 });
    const doc = await docOf(t, documentId);
    expect([doc?.indexStatus, doc?.indexError]).toEqual(["error", STUCK_INDEX]);
    expect((await summaryOf(t, documentId))?.indexStatus).toBe("error");
  });

  it("leaves a document alone when a newer run owns it, or the run finished", async () => {
    const t = setup();
    const newer = await insertDocument(t, { indexRun: 3 });
    await t.mutation(internal.indexing.expireIfStuck, { sourceType: "document", sourceId: newer, run: 2 });
    expect((await docOf(t, newer))?.indexStatus).toBe("pending");

    const indexed = await insertDocument(t, { name: "Done", indexRun: 2, indexStatus: "indexed" });
    await t.mutation(internal.indexing.expireIfStuck, { sourceType: "document", sourceId: indexed, run: 2 });
    expect((await docOf(t, indexed))?.indexStatus).toBe("indexed");
  });

  it("checks the full row when the document has no summary yet (before the backfill)", async () => {
    const t = setup();
    const documentId = await t.run((ctx) =>
      ctx.db.insert("documents", {
        name: "No summary",
        description: "",
        bpmn: "{}",
        document: "",
        rank: 5,
        updatedAt: 1,
        updatedBy: "u1",
        indexStatus: "pending",
        indexRun: 1,
      }),
    );
    await t.mutation(internal.indexing.expireIfStuck, { sourceType: "document", sourceId: documentId, run: 1 });
    expect((await docOf(t, documentId))?.indexError).toBe(STUCK_INDEX);
  });

  it("marks a stuck spec, ignores a deleted source", async () => {
    const t = setup();
    const specId = await insertSpec(t, { indexRun: 1 });
    await t.mutation(internal.indexing.expireIfStuck, { sourceType: "spec", sourceId: specId, run: 1 });
    const spec = await t.run((ctx) => ctx.db.get(specId));
    expect([spec?.indexStatus, spec?.indexError]).toEqual(["error", STUCK_INDEX]);

    await t.run((ctx) => ctx.db.delete(specId));
    await expect(
      t.mutation(internal.indexing.expireIfStuck, { sourceType: "spec", sourceId: specId, run: 1 }),
    ).resolves.toBeNull();
  });

  it("a run killed mid-way (never runs) is an error STUCK_AFTER_MS after the save", async () => {
    vi.useFakeTimers();
    const t = setup();
    const { id } = await t.run((ctx) =>
      saveDocument(ctx, "u1", undefined, { name: "Order sync", description: "", bpmn: "{}", document: "# A\na" }),
    );
    // Simulate the killed action: cancel the indexing job, leave the check.
    await t.run(async (ctx) => {
      for (const job of await ctx.db.system.query("_scheduled_functions").collect()) {
        if (job.name.includes("indexDocument")) await ctx.scheduler.cancel(job._id);
      }
    });
    await t.finishAllScheduledFunctions(vi.runAllTimers);
    expect((await docOf(t, id))?.indexStatus).toBe("error");
  });
});
