/**
 * T133 — `documentSummaries` stays in step with `documents` on every write path, the backfill fills it and flips the
 * readers, and `documents.list` returns the same rows from either table (round 20, S6/S7).
 */
import { convexTest } from "convex-test";
import type { TestConvex } from "convex-test";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { api, internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import schema from "./schema";
import { modules } from "./test.setup";
import { readySpaces, useSpace } from "./lib/space.testkit";
import { SUMMARY_MIGRATION, summaryFields, syncDocumentSummary } from "./lib/documentSummary";
import { BACKFILL_BATCH } from "./documentSummaries";

type T = TestConvex<typeof schema>;

const backfill = internal.documentSummaries.backfill;
const backfillStep = internal.documentSummaries.backfillStep;
const status = internal.documentSummaries.status;

const ME = { subject: "user1|s1" };

// Fake timers: the backfill and a move's children go through the scheduler, and a test drives them with runAllTimers.
beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

const drain = (t: T) => t.finishAllScheduledFunctions(vi.runAllTimers);

type DocRow = Omit<Doc<"documents">, "_id" | "_creationTime">;
const docRow = (name: string, over: Partial<DocRow> = {}): DocRow => ({
  name,
  description: `About ${name}`,
  bpmn: "{}",
  document: `# ${name}`,
  rank: 5,
  updatedAt: 1000,
  updatedBy: "user1",
  indexStatus: "indexed",
  ...over,
});
const addDoc = (t: T, name: string, over: Partial<DocRow> = {}): Promise<Id<"documents">> =>
  t.run((ctx) => ctx.db.insert("documents", docRow(name, over)));

const summariesFor = (t: T, documentId: Id<"documents">) =>
  t.run((ctx) =>
    ctx.db
      .query("documentSummaries")
      .withIndex("by_document", (q) => q.eq("documentId", documentId))
      .collect(),
  );
const allSummaries = (t: T) => t.run((ctx) => ctx.db.query("documentSummaries").collect());
const readDoc = (t: T, id: Id<"documents">) => t.run((ctx) => ctx.db.get(id));
const migrations = (t: T) => t.run((ctx) => ctx.db.query("migrations").collect());

/** The one summary of a document, which must equal what its row says (what "in step" means). */
async function expectInStep(t: T, id: Id<"documents">): Promise<Doc<"documentSummaries">> {
  const doc = await readDoc(t, id);
  const rows = await summariesFor(t, id);
  expect(doc).not.toBeNull();
  expect(rows).toHaveLength(1);
  const { _id, _creationTime, ...fields } = rows[0]!;
  void _id;
  void _creationTime;
  expect(fields).toEqual(summaryFields(doc!));
  return rows[0]!;
}

const input = (over: { name?: string; description?: string; document?: string; rank?: number } = {}) => ({
  name: "Order sync",
  description: "Syncs orders",
  bpmn: "{}",
  document: "# Order sync",
  ...over,
});

describe("the write paths keep the summary in step (S6)", () => {
  it("a new document gets a summary with its name, description, rank, stamp and pending status", async () => {
    const t = convexTest(schema, modules);
    const { id } = await t.withIdentity(ME).mutation(api.documents.upsert, input({ rank: 7 }));
    const summary = await expectInStep(t, id);
    expect(summary).toMatchObject({ name: "Order sync", description: "Syncs orders", rank: 7, indexStatus: "pending" });
    expect("spaceId" in summary).toBe(false);
  });

  it("a new document in a space has the space on its summary", async () => {
    const t = convexTest(schema, modules);
    const { byName } = await readySpaces(t, ["B"]);
    await useSpace(t, "user1", byName.B!);
    const { id } = await t.withIdentity(ME).mutation(api.documents.upsert, input());
    expect((await expectInStep(t, id)).spaceId).toBe(byName.B);
  });

  it("a changed save updates the summary (description, rank, stamp, status back to pending)", async () => {
    const t = convexTest(schema, modules);
    const user = t.withIdentity(ME);
    const { id } = await user.mutation(api.documents.upsert, input({ rank: 4 }));
    await t.mutation(internal.documents.setIndexStatus, { documentId: id, indexStatus: "indexed" });
    expect((await expectInStep(t, id)).indexStatus).toBe("indexed");

    vi.setSystemTime(Date.now() + 5000);
    await user.mutation(api.documents.upsert, input({ description: "Syncs orders and invoices", document: "# Changed", rank: 9 }));
    const summary = await expectInStep(t, id);
    expect(summary).toMatchObject({ description: "Syncs orders and invoices", rank: 9, indexStatus: "pending" });
    expect(await summariesFor(t, id)).toHaveLength(1);
  });

  it("a rank-only save of an indexed document updates rank and stamp and keeps the indexed status", async () => {
    const t = convexTest(schema, modules);
    const user = t.withIdentity(ME);
    const { id } = await user.mutation(api.documents.upsert, input({ rank: 3 }));
    await t.mutation(internal.documents.setIndexStatus, { documentId: id, indexStatus: "indexed" });
    const first = await expectInStep(t, id);

    vi.setSystemTime(Date.now() + 5000);
    await user.mutation(api.documents.upsert, input({ rank: 8 }));
    const summary = await expectInStep(t, id);
    expect(summary).toMatchObject({ rank: 8, indexStatus: "indexed" });
    expect(summary.updatedAt).toBeGreaterThan(first.updatedAt);
  });

  it("an unchanged save of an indexed document leaves the document and its summary as they were", async () => {
    const t = convexTest(schema, modules);
    const user = t.withIdentity(ME);
    const { id } = await user.mutation(api.documents.upsert, input());
    await t.mutation(internal.documents.setIndexStatus, { documentId: id, indexStatus: "indexed" });
    const summaryBefore = await expectInStep(t, id);
    const docBefore = await readDoc(t, id);

    vi.setSystemTime(Date.now() + 5000);
    await user.mutation(api.documents.upsert, input());
    expect(await readDoc(t, id)).toEqual(docBefore);
    expect(await summariesFor(t, id)).toEqual([summaryBefore]);
  });

  it("an index status change updates the summary, and for a deleted document writes nothing", async () => {
    const t = convexTest(schema, modules);
    const { id } = await t.withIdentity(ME).mutation(api.documents.upsert, input());
    for (const indexStatus of ["indexed", "error", "pending"] as const) {
      await t.mutation(internal.documents.setIndexStatus, { documentId: id, indexStatus });
      expect((await expectInStep(t, id)).indexStatus).toBe(indexStatus);
    }
    await t.withIdentity(ME).mutation(api.documents.remove, { name: "Order sync" });
    await t.mutation(internal.documents.setIndexStatus, { documentId: id, indexStatus: "indexed" });
    expect(await allSummaries(t)).toHaveLength(0);
  });

  it("removing a document removes its summary and only its own", async () => {
    const t = convexTest(schema, modules);
    const user = t.withIdentity(ME);
    const gone = await user.mutation(api.documents.upsert, input({ name: "Gone" }));
    const kept = await user.mutation(api.documents.upsert, input({ name: "Kept" }));
    await user.mutation(api.documents.remove, { name: "Gone" });
    expect(await summariesFor(t, gone.id)).toHaveLength(0);
    await expectInStep(t, kept.id);
  });

  it("moving a document to another space moves its summary with it", async () => {
    const t = convexTest(schema, modules);
    const { def, byName } = await readySpaces(t, ["B"]);
    const user = t.withIdentity(ME);
    const { id } = await user.mutation(api.documents.upsert, input());
    expect((await expectInStep(t, id)).spaceId).toBe(def);

    const moved = await user.mutation(api.spaceMove.moveDocuments, { ids: [id], toSpaceId: byName.B! });
    expect(moved.moved).toEqual([id]);
    expect((await expectInStep(t, id)).spaceId).toBe(byName.B);
    // A move that is blocked leaves the summary alone.
    await useSpace(t, "user1", byName.B!);
    const other = await user.mutation(api.documents.upsert, input({ name: "Other" }));
    await useSpace(t, "user1", def);
    const blocked = await user.mutation(api.spaceMove.moveDocuments, { ids: [other.id], toSpaceId: byName.B! });
    expect(blocked.moved).toEqual([]);
    expect((await expectInStep(t, other.id)).spaceId).toBe(byName.B);
  });

  it("an import that updates only the export (runNext) refreshes the stamp on the summary", async () => {
    const t = convexTest(schema, modules);
    const id = await addDoc(t, "Sample Items API", { updatedAt: 1, bpmn: "old" });
    await syncSummaryInRun(t, id);
    const before = await expectInStep(t, id);

    const jobId = await t.run(async (ctx) => {
      const jobId = await ctx.db.insert("importJobs", { userId: "user1", status: "running", createdAt: 1 });
      await ctx.db.insert("importItems", {
        jobId,
        userId: "user1",
        ordinal: 0,
        name: "Sample Items API",
        processJson: "{}",
        replace: false,
        update: true,
        status: "queued",
      });
      return jobId;
    });
    await t.mutation(internal.processImport.runNext, { jobId });
    const summary = await expectInStep(t, id);
    expect(summary.updatedAt).toBeGreaterThan(before.updatedAt);
    expect((await readDoc(t, id))?.bpmn).toBe("{}");
  });

  it("refreshArchivedExport refreshes the stamp on the summary", async () => {
    const t = convexTest(schema, modules);
    const id = await addDoc(t, "Sample Items API", { updatedAt: 1, bpmn: "old" });
    await syncSummaryInRun(t, id);
    const refreshed = await t.mutation(internal.processImport.refreshArchivedExport, {
      name: "Sample Items API",
      processJson: "{}",
      updatedBy: "operator",
      spaceId: null,
    });
    expect(refreshed).toBe(true);
    const summary = await expectInStep(t, id);
    expect(summary.updatedAt).toBeGreaterThan(1);
  });

  it("the spaces backfill tags each document's summary with Default", async () => {
    const t = convexTest(schema, modules);
    const a = await addDoc(t, "A", { updatedAt: 1 });
    const b = await addDoc(t, "B", { updatedAt: 2 });
    // One has a summary already (untagged), one has none: both end up tagged.
    await syncSummaryInRun(t, a);
    await t.mutation(internal.spaces.backfill, {});
    await drain(t);

    const def = (await t.run((ctx) => ctx.db.query("spaces").collect())).find((s) => s.isDefault)!;
    expect(def.ready).toBe(true);
    for (const id of [a, b]) expect((await expectInStep(t, id)).spaceId).toBe(def._id);
  });
});

/** Sync one document's summary in its own mutation, as the code under test would have done when it wrote it. */
const syncSummaryInRun = (t: T, id: Id<"documents">) => t.run((ctx) => syncDocumentSummary(ctx, id));

describe("syncDocumentSummary", () => {
  it("inserts a missing summary, replaces a stale one, and deletes it when the document is gone", async () => {
    const t = convexTest(schema, modules);
    const id = await addDoc(t, "Orders", { rank: 3 });
    expect(await summariesFor(t, id)).toHaveLength(0);

    await syncSummaryInRun(t, id);
    await expectInStep(t, id);

    await t.run((ctx) => ctx.db.patch(id, { name: "Orders v2", description: "New", rank: 9, updatedAt: 2000, indexStatus: "error" }));
    await syncSummaryInRun(t, id);
    const summary = await expectInStep(t, id);
    expect(summary).toMatchObject({ name: "Orders v2", description: "New", rank: 9, updatedAt: 2000, indexStatus: "error" });

    await t.run((ctx) => ctx.db.delete(id));
    await syncSummaryInRun(t, id);
    expect(await summariesFor(t, id)).toHaveLength(0);
  });

  it("keeps one row per document: strays are deleted, and the kept row is brought in line", async () => {
    const t = convexTest(schema, modules);
    const id = await addDoc(t, "Orders");
    await t.run(async (ctx) => {
      const doc = (await ctx.db.get(id))!;
      await ctx.db.insert("documentSummaries", { ...summaryFields(doc), name: "stale" });
      await ctx.db.insert("documentSummaries", { ...summaryFields(doc), name: "stale too" });
    });
    await syncSummaryInRun(t, id);
    expect((await expectInStep(t, id)).name).toBe("Orders");
  });

  it("drops a stale space from the summary when the document has none", async () => {
    const t = convexTest(schema, modules);
    const { byName } = await readySpaces(t, ["B"]);
    const id = await addDoc(t, "Orders");
    await t.run(async (ctx) => {
      await ctx.db.insert("documentSummaries", { ...summaryFields((await ctx.db.get(id))!), spaceId: byName.B! });
    });
    await syncSummaryInRun(t, id);
    const summary = await expectInStep(t, id);
    expect("spaceId" in summary).toBe(false);
  });

  it("writes nothing when the summary already matches", async () => {
    const t = convexTest(schema, modules);
    const id = await addDoc(t, "Orders");
    await syncSummaryInRun(t, id);
    const writes = await t.run(async (ctx) => {
      const insert = vi.spyOn(ctx.db, "insert");
      const replace = vi.spyOn(ctx.db, "replace");
      const patch = vi.spyOn(ctx.db, "patch");
      const remove = vi.spyOn(ctx.db, "delete");
      await syncDocumentSummary(ctx, id);
      return [insert, replace, patch, remove].map((spy) => spy.mock.calls.length);
    });
    expect(writes).toEqual([0, 0, 0, 0]);
  });
});

describe("backfill and status", () => {
  /** Documents in two spaces with distinct stamps, inserted straight into the table (no summaries yet). */
  async function seed(t: T) {
    const { def, byName } = await readySpaces(t, ["B"]);
    const b = byName.B!;
    await addDoc(t, "Alpha", { updatedAt: 100, spaceId: def, rank: 2, indexStatus: "indexed" });
    await addDoc(t, "Bravo", { updatedAt: 300, spaceId: def, rank: 8, indexStatus: "pending" });
    await addDoc(t, "Charlie", { updatedAt: 200, spaceId: def, description: "", indexStatus: "error" });
    await addDoc(t, "Delta", { updatedAt: 250, spaceId: b });
    return { def, b };
  }

  it("lists from the full rows before ready, and the same list from the summaries after the backfill", async () => {
    const t = convexTest(schema, modules);
    const { def, b } = await seed(t);
    const user = t.withIdentity(ME);

    expect(await t.query(status, {})).toEqual({ ready: false, documents: 4, summaries: 0, missing: 4 });
    const beforeDefault = await user.query(api.documents.list, {});
    expect(beforeDefault.map((d) => d.name)).toEqual(["Bravo", "Charlie", "Alpha"]);
    await useSpace(t, "user1", b);
    const beforeB = await user.query(api.documents.list, {});
    expect(beforeB.map((d) => d.name)).toEqual(["Delta"]);

    await t.mutation(backfill, {});
    await drain(t);
    expect(await t.query(status, {})).toEqual({ ready: true, documents: 4, summaries: 4, missing: 0 });
    expect(await migrations(t)).toMatchObject([{ name: SUMMARY_MIGRATION }]);

    expect(await user.query(api.documents.list, {})).toEqual(beforeB);
    await useSpace(t, "user1", def);
    expect(await user.query(api.documents.list, {})).toEqual(beforeDefault);
  });

  it("the list entries have exactly the documented fields, with the document id as _id", async () => {
    const t = convexTest(schema, modules);
    const { def } = await seed(t);
    const full = await t.withIdentity(ME).query(api.documents.list, {});
    await t.mutation(backfill, {});
    await drain(t);
    const slim = await t.withIdentity(ME).query(api.documents.list, {});
    expect(slim).toHaveLength(3);
    expect(slim.map((d) => Object.keys(d).sort())).toEqual(full.map((d) => Object.keys(d).sort()));
    expect(Object.keys(slim[0]!).sort()).toEqual(["_id", "description", "indexStatus", "name", "rank", "updatedAt"]);
    const rows = await t.run((ctx) => ctx.db.query("documents").withIndex("by_space_name", (q) => q.eq("spaceId", def)).collect());
    expect(slim.map((d) => d._id).sort()).toEqual(rows.map((r) => r._id).sort());
  });

  it("reads the summaries once ready, not the documents", async () => {
    const t = convexTest(schema, modules);
    await seed(t);
    await t.mutation(backfill, {});
    await drain(t);
    // A summary edited behind the document's back shows up: the list is read from the summaries.
    await t.run(async (ctx) => {
      const s = (await ctx.db.query("documentSummaries").collect()).find((r) => r.name === "Alpha")!;
      await ctx.db.patch(s._id, { name: "From the summary" });
    });
    const names = (await t.withIdentity(ME).query(api.documents.list, {})).map((d) => d.name);
    expect(names).toContain("From the summary");
    expect(names).not.toContain("Alpha");
  });

  it("before ready the list reads the full rows: summaries without a migration row are ignored", async () => {
    const t = convexTest(schema, modules);
    const { def } = await seed(t);
    const id = (await t.run((ctx) => ctx.db.query("documents").collect())).find((d) => d.name === "Alpha")!._id;
    await t.run((ctx) =>
      ctx.db.insert("documentSummaries", { ...summaryFields({ ...docRow("Alpha"), _id: id, _creationTime: 0, spaceId: def }), name: "Never shown" }),
    );
    const names = (await t.withIdentity(ME).query(api.documents.list, {})).map((d) => d.name);
    expect(names).toEqual(["Bravo", "Charlie", "Alpha"]);
  });

  it("pages through more documents than one step takes, then flips ready on the last page", async () => {
    const t = convexTest(schema, modules);
    const total = BACKFILL_BATCH * 2 + 30;
    await t.run(async (ctx) => {
      for (let i = 0; i < total; i++) await ctx.db.insert("documents", docRow(`Doc ${String(i).padStart(3, "0")}`, { updatedAt: 1000 + i }));
    });
    const before = await t.withIdentity(ME).query(api.documents.list, {});

    // One step by hand: it syncs the first page and does not flip the readers.
    await t.mutation(backfillStep, {});
    const afterOne = await t.query(status, {});
    expect(afterOne.ready).toBe(false);
    expect(afterOne.summaries).toBe(BACKFILL_BATCH);
    expect(await migrations(t)).toHaveLength(0);

    await t.mutation(backfill, {});
    await drain(t);
    expect(await t.query(status, {})).toEqual({ ready: true, documents: total, summaries: total, missing: 0 });
    expect(await t.withIdentity(ME).query(api.documents.list, {})).toEqual(before);
  });

  it("runs again after it is ready without a second migration row or duplicate summaries", async () => {
    const t = convexTest(schema, modules);
    await seed(t);
    await t.mutation(backfill, {});
    await drain(t);
    expect(await t.mutation(backfill, {})).toMatch(/already marked ready/);
    await drain(t);
    expect(await migrations(t)).toHaveLength(1);
    expect(await t.query(status, {})).toEqual({ ready: true, documents: 4, summaries: 4, missing: 0 });
  });

  it("repairs a document whose summary drifted, which status counts as missing until then", async () => {
    const t = convexTest(schema, modules);
    await seed(t);
    await t.mutation(backfill, {});
    await drain(t);
    // A document written behind the mutations' back (for example `convex import`): no summary, and one stale.
    const stray = await addDoc(t, "Echo", { updatedAt: 400 });
    const alpha = (await t.run((ctx) => ctx.db.query("documents").collect())).find((d) => d.name === "Alpha")!;
    await t.run((ctx) => ctx.db.patch(alpha._id, { rank: 10 }));
    expect(await t.query(status, {})).toEqual({ ready: true, documents: 5, summaries: 4, missing: 2 });

    await t.mutation(backfill, {});
    await drain(t);
    expect(await t.query(status, {})).toEqual({ ready: true, documents: 5, summaries: 5, missing: 0 });
    await expectInStep(t, stray);
    await expectInStep(t, alpha._id);
  });

  it("writes before and after ready keep syncing (nothing is missed between the backfill and the flip)", async () => {
    const t = convexTest(schema, modules);
    const user = t.withIdentity(ME);
    // Before ready: a save is synced even though nothing reads the summaries yet.
    const early = await user.mutation(api.documents.upsert, input({ name: "Early" }));
    await expectInStep(t, early.id);
    expect((await t.query(status, {})).ready).toBe(false);

    // One page covers the one document, so this step flips the readers (called directly: no scheduled indexing runs).
    await t.mutation(backfillStep, {});
    expect(await t.query(status, {})).toEqual({ ready: true, documents: 1, summaries: 1, missing: 0 });

    // After ready: every write path still syncs, and the list agrees with the table.
    const late = await user.mutation(api.documents.upsert, input({ name: "Late" }));
    await expectInStep(t, late.id);
    await t.mutation(internal.documents.setIndexStatus, { documentId: early.id, indexStatus: "indexed" });
    expect((await expectInStep(t, early.id)).indexStatus).toBe("indexed");
    expect((await user.query(api.documents.list, {})).map((d) => d.name).sort()).toEqual(["Early", "Late"]);

    await user.mutation(api.documents.remove, { name: "Early" });
    expect(await summariesFor(t, early.id)).toHaveLength(0);
    expect((await user.query(api.documents.list, {})).map((d) => d.name)).toEqual(["Late"]);
  });
});
