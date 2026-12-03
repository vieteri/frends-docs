import { convexTest } from "convex-test";
import { afterEach, describe, expect, it, vi } from "vitest";
import { api, internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import schema from "./schema";
import { modules } from "./test.setup";
import { installFakeClaude } from "./lib/claude.fake";

const SIGNED_IN = { subject: "user1|session1" };
const OTHER_USER = { subject: "user2|session2" };

type DocInput = {
  name?: string;
  description?: string;
  bpmn?: string;
  document?: string;
  rank?: number | undefined;
};

function input(over: DocInput = {}) {
  const { rank, ...rest } = over;
  return {
    name: "Order sync",
    description: "Syncs orders",
    bpmn: "{}",
    document: "# Order sync",
    ...rest,
    // Omit rank entirely when unset: the mutation's `rank` is optional, not undefined-able
    ...(rank === undefined ? {} : { rank }),
  };
}

/** Inserts a documents row directly, for tests that need explicit timestamps. */
async function insertDoc(
  t: ReturnType<typeof convexTest>,
  name: string,
  updatedAt: number,
): Promise<Id<"documents">> {
  return t.run((ctx) =>
    ctx.db.insert("documents", {
      name,
      description: `description of ${name}`,
      bpmn: "{}",
      document: `# ${name}`,
      rank: 5,
      updatedAt,
      updatedBy: "user1",
      indexStatus: "indexed",
    }),
  );
}

describe("auth (S2)", () => {
  it("rejects every public function when signed out and writes nothing", async () => {
    const t = convexTest(schema, modules);
    await expect(t.query(api.documents.list, {})).rejects.toThrow(/Not signed in/);
    await expect(t.query(api.documents.get, { name: "x" })).rejects.toThrow(/Not signed in/);
    await expect(t.mutation(api.documents.upsert, input())).rejects.toThrow(/Not signed in/);
    await expect(t.mutation(api.documents.remove, { name: "x" })).rejects.toThrow(/Not signed in/);

    const rows = await t.run((ctx) => ctx.db.query("documents").collect());
    const jobs = await t.run((ctx) => ctx.db.system.query("_scheduled_functions").collect());
    expect(rows).toHaveLength(0);
    expect(jobs).toHaveLength(0);
  });
});

describe("upsert (S3 save)", () => {
  it("creates, then overwrites the same row by name", async () => {
    const t = convexTest(schema, modules);
    const user = t.withIdentity(SIGNED_IN);

    const first = await user.mutation(api.documents.upsert, input({ rank: 7 }));
    expect(first.created).toBe(true);

    const second = await user.mutation(
      api.documents.upsert,
      input({ description: "Updated", document: "# New", rank: 9 }),
    );
    expect(second).toEqual({ id: first.id, created: false });

    const rows = await t.run((ctx) => ctx.db.query("documents").collect());
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      name: "Order sync",
      description: "Updated",
      document: "# New",
      rank: 9,
      updatedBy: "user1",
      indexStatus: "pending",
    });
  });

  it("stamps updatedAt and updatedBy, and clears a previous index error", async () => {
    const t = convexTest(schema, modules);
    const id = await t.run((ctx) =>
      ctx.db.insert("documents", {
        name: "Order sync",
        description: "",
        bpmn: "",
        document: "",
        rank: 5,
        updatedAt: 1,
        updatedBy: "old-user",
        indexStatus: "error",
        indexError: "boom",
      }),
    );

    const before = Date.now();
    const result = await t.withIdentity(SIGNED_IN).mutation(api.documents.upsert, input());
    const after = Date.now();

    expect(result.id).toBe(id);
    const row = await t.run((ctx) => ctx.db.get(id));
    expect(row!.updatedAt).toBeGreaterThanOrEqual(before);
    expect(row!.updatedAt).toBeLessThanOrEqual(after);
    expect(row).toMatchObject({ updatedBy: "user1", indexStatus: "pending" });
    expect(row!.indexError).toBeUndefined();
  });

  it("trims the name, so a padded name overwrites the trimmed one", async () => {
    const t = convexTest(schema, modules);
    const user = t.withIdentity(SIGNED_IN);
    await user.mutation(api.documents.upsert, input({ name: "  Order sync  " }));
    const again = await user.mutation(api.documents.upsert, input({ name: "Order sync" }));
    expect(again.created).toBe(false);

    const rows = await t.run((ctx) => ctx.db.query("documents").collect());
    expect(rows.map((r) => r.name)).toEqual(["Order sync"]);
  });

  it.each(["", "   ", "\n\t"])("rejects an empty name %j", async (name) => {
    const t = convexTest(schema, modules);
    await expect(t.withIdentity(SIGNED_IN).mutation(api.documents.upsert, input({ name }))).rejects.toThrow(
      "Name is required",
    );
    expect(await t.run((ctx) => ctx.db.query("documents").collect())).toHaveLength(0);
  });

  it.each([
    [undefined, 5],
    [0, 1],
    [-3, 1],
    [0.4, 1],
    [7.4, 7],
    [7.6, 8],
    [10.6, 10],
    [11, 10],
    [Number.NaN, 5],
  ])("rank %s is stored as %s", async (rank, stored) => {
    const t = convexTest(schema, modules);
    await t.withIdentity(SIGNED_IN).mutation(api.documents.upsert, input({ rank }));
    const row = await t.run((ctx) => ctx.db.query("documents").first());
    expect(row!.rank).toBe(stored);
  });

  it("schedules exactly one indexing run per save", async () => {
    const t = convexTest(schema, modules);
    const { id } = await t.withIdentity(SIGNED_IN).mutation(api.documents.upsert, input());

    const jobs = await t.run((ctx) => ctx.db.system.query("_scheduled_functions").collect());
    // The indexing run and its stuck check (round 23).
    expect(jobs.map((job) => job.name).sort()).toEqual(["indexing:expireIfStuck", "indexing:indexDocument"]);
    expect(jobs.find((job) => job.name === "indexing:indexDocument")).toMatchObject({ args: [{ documentId: id, run: 1 }] });
  });
});

describe("list (S3 list)", () => {
  it("returns docs newest updatedAt first with only the summary fields", async () => {
    const t = convexTest(schema, modules);
    await insertDoc(t, "A", 1000);
    await insertDoc(t, "C", 3000);
    await insertDoc(t, "B", 2000);

    const rows = await t.withIdentity(SIGNED_IN).query(api.documents.list, {});
    expect(rows.map((r) => r.name)).toEqual(["C", "B", "A"]);
    expect(Object.keys(rows[0]!).sort()).toEqual(
      ["_id", "description", "indexStatus", "name", "rank", "updatedAt"].sort(),
    );
  });

  it("returns an empty array when there are no docs", async () => {
    const t = convexTest(schema, modules);
    expect(await t.withIdentity(SIGNED_IN).query(api.documents.list, {})).toEqual([]);
  });

  it("shows docs to every signed-in user (docs are shared)", async () => {
    const t = convexTest(schema, modules);
    await insertDoc(t, "Shared", 1000);
    const rows = await t.withIdentity(OTHER_USER).query(api.documents.list, {});
    expect(rows.map((r) => r.name)).toEqual(["Shared"]);
  });
});

describe("get (S3 open)", () => {
  it("returns the full doc by name", async () => {
    const t = convexTest(schema, modules);
    await insertDoc(t, "Order sync", 1000);
    const doc = await t.withIdentity(SIGNED_IN).query(api.documents.get, { name: "Order sync" });
    expect(doc).toMatchObject({ name: "Order sync", bpmn: "{}", document: "# Order sync", rank: 5 });
  });

  it("returns null for a missing name", async () => {
    const t = convexTest(schema, modules);
    expect(await t.withIdentity(SIGNED_IN).query(api.documents.get, { name: "nope" })).toBeNull();
  });
});

describe("remove (S3 delete)", () => {
  it("deletes the doc and its chunks, and leaves other docs' chunks alone", async () => {
    const t = convexTest(schema, modules);
    const user = t.withIdentity(SIGNED_IN);
    const { id } = await user.mutation(api.documents.upsert, input());
    const otherId = await insertDoc(t, "Other", 1000);

    const chunk = {
      sourceType: "document" as const,
      sourceName: "x",
      visibility: "shared",
      ordinal: 0,
      heading: "h",
      text: "t",
      summary: "s",
      keywords: [],
      searchText: "t",
    };
    await t.run(async (ctx) => {
      await ctx.db.insert("chunks", { ...chunk, sourceId: id });
      await ctx.db.insert("chunks", { ...chunk, sourceId: otherId });
    });

    expect(await user.mutation(api.documents.remove, { name: "Order sync" })).toBeNull();

    const docs = await t.run((ctx) => ctx.db.query("documents").collect());
    expect(docs.map((d) => d.name)).toEqual(["Other"]);
    const chunks = await t.run((ctx) => ctx.db.query("chunks").collect());
    expect(chunks.map((c) => c.sourceId)).toEqual([otherId]);
  });

  it("throws Document not found for a missing name", async () => {
    const t = convexTest(schema, modules);
    await expect(t.withIdentity(SIGNED_IN).mutation(api.documents.remove, { name: "nope" })).rejects.toThrow(
      "Document not found",
    );
  });
});

describe("upsert rank on overwrite (lead fix)", () => {
  it("keeps the stored rank when an overwrite omits rank", async () => {
    const t = convexTest(schema, modules).withIdentity({ subject: "user1|session1" });
    await t.mutation(api.documents.upsert, { name: "R", description: "", bpmn: "", document: "x", rank: 9 });
    await t.mutation(api.documents.upsert, { name: "R", description: "", bpmn: "", document: "y" });
    const doc = await t.query(api.documents.get, { name: "R" });
    expect(doc?.rank).toBe(9);
  });
});

const PROCESS_ID = "eeeeeeee-0000-4000-8000-000000000005";

/** A process export with one HTTP call to `#env.<group>.baseURL`, so its edges name that env group. */
function processExport(group: string): string {
  return JSON.stringify({
    name: "INT1 Main",
    description: "",
    uniqueIdentifier: PROCESS_ID,
    isSubprocess: false,
    bpmn: "<xml/>",
    elementParameters: [
      { id: "Start_1", type: "Start", name: "Manual", selectedTypeId: "ManualTrigger", parameters: {} },
      {
        id: "Task_1",
        type: "Task",
        name: "Call accounts",
        selectedTypeId: "/ProcessTask/11111111-1111-4111-8111-111111111111/v4",
        parameters: {
          input: {
            Method: { mode: "text", value: "GET" },
            Url: { mode: "csharp", value: `#env.${group}.baseURL + "x"` },
          },
          options: {},
        },
      },
    ],
  });
}

const newTest = () => convexTest(schema, modules);
type Test = ReturnType<typeof newTest>;

/** Saves with timers frozen, so the scheduled indexing waits in `_scheduled_functions` (as in processImport.test). */
async function saveAs(t: Test, bpmn: string, over: DocInput = {}, who = SIGNED_IN) {
  vi.useFakeTimers();
  try {
    return await t.withIdentity(who).mutation(api.documents.upsert, input({ bpmn, ...over }));
  } finally {
    vi.useRealTimers();
  }
}

/** Saves, then runs the scheduled indexing in the same frozen-timer block (as processImport.test's startAndDrain). */
async function saveAndIndex(t: Test, bpmn: string, over: DocInput = {}) {
  vi.useFakeTimers();
  try {
    const result = await t.withIdentity(SIGNED_IN).mutation(api.documents.upsert, input({ bpmn, ...over }));
    await t.finishAllScheduledFunctions(vi.runAllTimers);
    return result;
  } finally {
    vi.useRealTimers();
  }
}

async function indexJobs(t: Test) {
  const jobs = await t.run((ctx) => ctx.db.system.query("_scheduled_functions").collect());
  return jobs.filter((job) => job.name === "indexing:indexDocument");
}

async function edgesOf(t: Test, id: Id<"documents">) {
  return t.run((ctx) =>
    ctx.db.query("graphEdges").withIndex("by_source", (q) => q.eq("sourceId", id)).collect(),
  );
}

async function chunksOf(t: Test, sourceId: Id<"documents">) {
  const rows = await t.run((ctx) => ctx.db.query("chunks").collect());
  return rows.filter((row) => row.sourceId === sourceId);
}

/** What indexDocument writes when it succeeds. */
function markIndexed(t: Test, documentId: Id<"documents">) {
  return t.mutation(internal.documents.setIndexStatus, { documentId, indexStatus: "indexed" });
}

describe("save of an unchanged, indexed document (T130)", () => {
  let fake: ReturnType<typeof installFakeClaude> | null = null;
  afterEach(() => {
    fake?.restore();
    fake = null;
    vi.useRealTimers();
  });

  it("saving the same document twice schedules indexing once and keeps the edge ids (S3)", async () => {
    const t = newTest();
    const { id } = await saveAs(t, processExport("Accounts"));
    expect(await indexJobs(t)).toHaveLength(1);
    await markIndexed(t, id);
    const before = await edgesOf(t, id);
    expect(before.length).toBeGreaterThan(0);

    const again = await saveAs(t, processExport("Accounts"));
    expect(again).toEqual({ id, created: false });
    expect(await indexJobs(t)).toHaveLength(1);
    expect((await edgesOf(t, id)).map((e) => e._id)).toEqual(before.map((e) => e._id));
    expect(await t.run((ctx) => ctx.db.get(id))).toMatchObject({ indexStatus: "indexed" });
  });

  it("changing the export rewrites the edges and schedules indexing again (S3 negative)", async () => {
    const t = newTest();
    const { id } = await saveAs(t, processExport("Accounts"));
    await markIndexed(t, id);
    const before = await edgesOf(t, id);

    await saveAs(t, processExport("Billing"));
    const after = await edgesOf(t, id);
    expect(after.map((e) => e.toKey)).toContain("envg:Billing");
    expect(after.map((e) => e.toKey)).not.toContain("envg:Accounts");
    expect(after.some((e) => before.some((old) => old._id === e._id))).toBe(false);
    expect(await indexJobs(t)).toHaveLength(2);
  });

  it.each(["pending", "error"] as const)(
    "a document whose status is %s is indexed again when saved unchanged",
    async (status) => {
      const t = newTest();
      const { id } = await saveAs(t, processExport("Accounts"));
      await t.mutation(internal.documents.setIndexStatus, {
        documentId: id,
        indexStatus: status,
        ...(status === "error" ? { indexError: "boom" } : {}),
      });

      await saveAs(t, processExport("Accounts"));
      expect(await indexJobs(t)).toHaveLength(2);
      expect(await t.run((ctx) => ctx.db.get(id))).toMatchObject({ indexStatus: "pending" });
    },
  );

  it.each([{ description: "Now with notes" }, { document: "# Changed" }])(
    "changing an indexed field (%o) schedules indexing",
    async (change) => {
      const t = newTest();
      const { id } = await saveAs(t, processExport("Accounts"));
      await markIndexed(t, id);

      await saveAs(t, processExport("Accounts"), change);
      expect(await indexJobs(t)).toHaveLength(2);
      expect(await t.run((ctx) => ctx.db.get(id))).toMatchObject({ indexStatus: "pending" });
    },
  );

  it("a rank-only change is stored and does not schedule indexing", async () => {
    const t = newTest();
    const { id } = await saveAs(t, processExport("Accounts"), { rank: 5 });
    await markIndexed(t, id);

    await saveAs(t, processExport("Accounts"), { rank: 9 });
    expect(await indexJobs(t)).toHaveLength(1);
    expect(await t.run((ctx) => ctx.db.get(id))).toMatchObject({ rank: 9, indexStatus: "indexed" });
  });

  it("an unchanged re-save by another user keeps updatedAt and updatedBy (nothing stored changes)", async () => {
    const t = newTest();
    const { id } = await saveAs(t, processExport("Accounts"));
    await markIndexed(t, id);
    await t.run((ctx) => ctx.db.patch(id, { updatedAt: 1, updatedBy: "user1" }));

    await saveAs(t, processExport("Accounts"), {}, OTHER_USER);
    expect(await indexJobs(t)).toHaveLength(1);
    expect(await t.run((ctx) => ctx.db.get(id))).toMatchObject({ updatedAt: 1, updatedBy: "user1" });
  });

  it("the chunks are not rewritten and Claude is not called on an unchanged re-save (S3)", async () => {
    const t = newTest();
    const claude = installFakeClaude((params) => ({
      json: {
        chunks: (JSON.parse(params.messages[0]!.content as string) as Array<{ index: number }>).map((c) => ({
          index: c.index,
          summary: "Yhteenveto",
          keywords: ["tilaus", "order"],
        })),
      },
    }));
    fake = claude;
    const change = { document: "# Intro\n\nFirst part.\n\n# Next\n\nSecond part." };

    const { id } = await saveAndIndex(t, processExport("Accounts"), change);
    expect(await t.run((ctx) => ctx.db.get(id))).toMatchObject({ indexStatus: "indexed" });
    const chunksBefore = await chunksOf(t, id);
    const edgesBefore = await edgesOf(t, id);
    const claudeCalls = claude.calls.length;
    expect(chunksBefore.length).toBeGreaterThan(0);
    expect(claudeCalls).toBeGreaterThan(0);

    await saveAndIndex(t, processExport("Accounts"), change);
    expect((await chunksOf(t, id)).map((c) => c._id)).toEqual(chunksBefore.map((c) => c._id));
    expect((await edgesOf(t, id)).map((e) => e._id)).toEqual(edgesBefore.map((e) => e._id));
    expect(claude.calls).toHaveLength(claudeCalls);
  });
});
