/** T036/T038 — graph write on save/delete and the forDocument / overview queries (S3, S4, S5, S7). */
import { convexTest } from "convex-test";
import { afterEach, describe, expect, it, vi } from "vitest";
import { api, internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import schema from "./schema";
import { modules } from "./test.setup";
import { summaryFields } from "./lib/documentSummary";
import { writeGraphForDocument } from "./lib/graph";

const SIGNED_IN = { subject: "user1|session1" };
const newTest = () => convexTest(schema, modules);
type TestClient = ReturnType<typeof newTest>;

const SUB_ID = "aaaaaaaa-0000-4000-8000-000000000001";
const MAIN_ID = "bbbbbbbb-0000-4000-8000-000000000002";
const OTHER_ID = "cccccccc-0000-4000-8000-000000000003";
const TOP_ID = "dddddddd-0000-4000-8000-000000000004";

type El = Record<string, unknown>;

function exportJson(uniqueIdentifier: string, name: string, elements: El[], isSubprocess = false): string {
  return JSON.stringify({ name, description: "", uniqueIdentifier, isSubprocess, bpmn: "<xml/>", elementParameters: elements });
}

const manual: El = { id: "Start_1", type: "Start", name: "Manual", selectedTypeId: "ManualTrigger", parameters: {} };

function http(id: string, url: string, method = "GET"): El {
  return {
    id,
    type: "Task",
    name: `Call ${id}`,
    selectedTypeId: "/ProcessTask/11111111-1111-4111-8111-111111111111/v4",
    parameters: { input: { Method: { mode: "text", value: method }, Url: { mode: "csharp", value: url } }, options: {} },
  };
}

function sftp(id: string, address: string): El {
  return {
    id,
    type: "Task",
    name: `Transfer ${id}`,
    selectedTypeId: "/ProcessTask/22222222-2222-4222-8222-222222222222/v8",
    parameters: { connection: { Address: { mode: "csharp", value: address } }, source: {}, destination: {} },
  };
}

function call(id: string, guid: string, name: string): El {
  return { id, type: "CallActivity", name, selectedTypeId: guid, parameters: {} };
}

const SUB = exportJson(SUB_ID, "SP01 Check account", [manual, http("Task_a", "#env.Accounts.baseURL + \"accounts\"")], true);
const MAIN = exportJson(MAIN_ID, "INT1 Main", [
  manual,
  http("Task_1", "#env.Accounts.baseURL + \"x\"", "POST"),
  sftp("Task_2", "#env.Files.host"),
  call("Call_1", SUB_ID, "Check account"),
]);
const OTHER = exportJson(OTHER_ID, "INT2 Other", [manual, http("Task_9", "{{#env.Accounts.apiKey}}")]);
const TOP = exportJson(TOP_ID, "INT3 Top", [manual, call("Call_7", MAIN_ID, "Run main")]);

async function save(t: TestClient, name: string, bpmn: string): Promise<Id<"documents">> {
  const { id } = await t
    .withIdentity(SIGNED_IN)
    .mutation(api.documents.upsert, { name, description: "", bpmn, document: `# ${name}` });
  return id;
}

async function edgesOf(t: TestClient, id: Id<"documents">) {
  return t.run((ctx) => ctx.db.query("graphEdges").withIndex("by_source", (q) => q.eq("sourceId", id)).collect());
}

describe("graph on save", () => {
  it("writes edges from the export without any Claude call (S1 wiring)", async () => {
    const t = newTest();
    const id = await save(t, "INT1 Main", MAIN);
    const edges = await edgesOf(t, id);
    const keys = edges.map((e) => `${e.rel} ${e.toKey}`);
    expect(keys).toContain("USES_ENV_GROUP envg:Accounts");
    expect(keys).toContain("CALLS_SFTP envg:Files");
    expect(keys).toContain(`CALLS_SUBPROCESS process:${SUB_ID}`);
    expect(edges.every((e) => e.processKey === `process:${MAIN_ID}`)).toBe(true);
    const usage = await t.run((ctx) => ctx.db.query("usage").collect());
    expect(usage.filter((u) => u.kind !== "index")).toEqual([]);
  });

  it("re-save replaces edges and delete removes them (S5)", async () => {
    const t = newTest();
    const id = await save(t, "INT1 Main", MAIN);
    expect((await edgesOf(t, id)).some((e) => e.rel === "CALLS_SFTP")).toBe(true);

    const withoutSftp = exportJson(MAIN_ID, "INT1 Main", [
      manual,
      http("Task_1", "#env.Accounts.baseURL + \"x\"", "POST"),
      call("Call_1", SUB_ID, "Check account"),
    ]);
    await save(t, "INT1 Main", withoutSftp);
    const after = await edgesOf(t, id);
    expect(after.some((e) => e.rel === "CALLS_SFTP")).toBe(false);
    expect(after.some((e) => e.rel === "CALLS_SUBPROCESS")).toBe(true);

    await t.withIdentity(SIGNED_IN).mutation(api.documents.remove, { name: "INT1 Main" });
    expect(await edgesOf(t, id)).toEqual([]);
  });

  it("an unreadable export saves fine and shows as empty (S6)", async () => {
    const t = newTest();
    const id = await save(t, "Plain", "not json at all");
    expect(await edgesOf(t, id)).toEqual([]);
    const res = await t.withIdentity(SIGNED_IN).query(api.graph.forDocument, { documentId: id });
    expect(res).toEqual({ status: "empty" });
  });
});

describe("graph.forDocument", () => {
  it("requires sign-in", async () => {
    const t = newTest();
    const id = await save(t, "INT1 Main", MAIN);
    await expect(t.query(api.graph.forDocument, { documentId: id })).rejects.toThrow();
  });

  it("resolves subprocess calls both ways (S3)", async () => {
    const t = newTest();
    const subId = await save(t, "SP01 Check account", SUB);
    const mainId = await save(t, "INT1 Main", MAIN);
    const user = t.withIdentity(SIGNED_IN);

    const main = await user.query(api.graph.forDocument, { documentId: mainId });
    if (main.status !== "ok") throw new Error("expected ok");
    const callEdge = main.edges.find((e) => e.rel === "CALLS_SUBPROCESS");
    expect(callEdge?.resolved).toEqual([{ documentId: subId, name: "SP01 Check account" }]);

    const sub = await user.query(api.graph.forDocument, { documentId: subId });
    if (sub.status !== "ok") throw new Error("expected ok");
    expect(sub.calledBy).toEqual([
      { documentId: mainId, name: "INT1 Main", rel: "CALLS_SUBPROCESS", elementNames: ["Check account"] },
    ]);
  });

  it("lists other processes sharing a target, and twins separately (S4)", async () => {
    const t = newTest();
    const mainId = await save(t, "INT1 Main", MAIN);
    const otherId = await save(t, "INT2 Other", OTHER);
    const twinId = await save(t, "INT1", MAIN); // same process archived twice
    const user = t.withIdentity(SIGNED_IN);

    const main = await user.query(api.graph.forDocument, { documentId: mainId });
    if (main.status !== "ok") throw new Error("expected ok");
    expect(main.twins).toEqual([{ documentId: twinId, name: "INT1" }]);
    const group = main.edges.find((e) => e.toKey === "envg:Accounts");
    expect(group?.alsoUsedBy).toEqual([{ documentId: otherId, name: "INT2 Other" }]);
    // Triggers are not "shared" targets.
    expect(main.edges.find((e) => e.rel === "TRIGGERED_BY")?.alsoUsedBy).toEqual([]);
  });

  it("says which way data flows on each outbound call, and leaves other edges without a direction (D1, D2)", async () => {
    const t = newTest();
    const named = (el: El, name: string): El => ({ ...el, name });
    const DIRECTIONS = exportJson(OTHER_ID, "INT5 Directions", [
      manual,
      named(http("T1", "#env.PlannerAPI.baseURL + \"plan\"", "GET"), "Get plan"),
      named(http("T2", "#env.D365.baseURL + \"invoices\"", "POST"), "Post invoices"),
      named(http("T3", "#env.D365.TokenUrl", "POST"), "POST Token"),
      named(sftp("T4", "#env.Files.host"), "SFTP DownloadFiles"),
      http("T5", "#var.target", "GET"),
      http("T6", "\"https://api.partner.example/v1\"", "?"),
    ]);
    const id = await save(t, "INT5 Directions", DIRECTIONS);
    const res = await t.withIdentity(SIGNED_IN).query(api.graph.forDocument, { documentId: id });
    if (res.status !== "ok") throw new Error("expected ok");

    const direction = (rel: string, toKey: string) => res.edges.find((e) => e.rel === rel && e.toKey === toKey)?.direction;
    expect(direction("CALLS_HTTP", "envg:PlannerAPI")).toBe("reads");
    expect(direction("CALLS_HTTP", "envg:D365")).toBe("writes"); // the token call does not count
    expect(direction("CALLS_SFTP", "envg:Files")).toBe("reads");
    expect(direction("CALLS_HTTP", "dynamic:http")).toBe("reads");
    expect(direction("CALLS_HTTP", "host:api.partner.example")).toBe("unknown");

    const others = res.edges.filter((e) => e.rel !== "CALLS_HTTP" && e.rel !== "CALLS_SFTP");
    expect(others.length).toBeGreaterThan(0);
    expect(others.every((e) => !("direction" in e))).toBe(true);
  });
});

describe("graph.overview", () => {
  it("lists env groups and subprocesses with direct and indirect impact (S7)", async () => {
    const t = newTest();
    const subId = await save(t, "SP01 Check account", SUB);
    const mainId = await save(t, "INT1 Main", MAIN);
    const otherId = await save(t, "INT2 Other", OTHER);
    const topId = await save(t, "INT3 Top", TOP);
    const res = await t.withIdentity(SIGNED_IN).query(api.graph.overview, {});

    expect(res.totals).toEqual({ documents: 4, processes: 4, edges: expect.any(Number) });
    const accounts = res.envGroups.find((g) => g.key === "envg:Accounts");
    expect(accounts?.direct.map((d) => d.documentId).sort()).toEqual([subId, mainId, otherId].sort());
    expect(accounts?.direct.find((d) => d.documentId === otherId)?.detail).toEqual(["Accounts.apiKey"]);
    // INT3 calls INT1, which uses Accounts directly.
    expect(accounts?.indirect).toEqual([{ documentId: topId, name: "INT3 Top", via: "INT1 Main" }]);

    const sub = res.subprocesses.find((s) => s.key === `process:${SUB_ID}`);
    expect(sub?.label).toBe("SP01 Check account");
    expect(sub?.resolved).toEqual([{ documentId: subId, name: "SP01 Check account" }]);
    expect(sub?.direct.map((d) => d.documentId)).toEqual([mainId]);
    expect(sub?.indirect).toEqual([{ documentId: topId, name: "INT3 Top", via: "INT1 Main" }]);
    expect(res.truncated).toBe(false);
  });
});

describe("internal.graph.rebuildAll", () => {
  afterEach(() => vi.useRealTimers());

  it("rebuilds edges for documents written without them (import path)", async () => {
    vi.useFakeTimers();
    const t = newTest();
    const id = await t.run((ctx) =>
      ctx.db.insert("documents", {
        name: "Imported",
        description: "",
        bpmn: MAIN,
        document: "# x",
        rank: 5,
        updatedAt: 1,
        updatedBy: "import",
        indexStatus: "indexed",
      }),
    );
    expect(await edgesOf(t, id)).toEqual([]);
    const { scheduled } = await t.mutation(internal.graph.rebuildAll, {});
    expect(scheduled).toBe(1);
    await t.finishAllScheduledFunctions(vi.runAllTimers);
    expect((await edgesOf(t, id)).length).toBeGreaterThan(0);
  });
});

describe("writeGraphForDocument reports whether the edges changed (T130)", () => {
  it("an unchanged export writes nothing: the edge ids stay and changed is false", async () => {
    const t = newTest();
    const id = await save(t, "INT1 Main", MAIN);
    const before = await edgesOf(t, id);
    expect(before.length).toBeGreaterThan(0);

    const result = await t.run((ctx) => writeGraphForDocument(ctx, id, MAIN));
    expect(result).toEqual({ edges: before.length, changed: false });
    expect((await edgesOf(t, id)).map((e) => e._id)).toEqual(before.map((e) => e._id));
  });

  it("a changed export replaces every edge and reports changed", async () => {
    const t = newTest();
    const id = await save(t, "INT1 Main", MAIN);
    const before = await edgesOf(t, id);
    const withoutSftp = exportJson(MAIN_ID, "INT1 Main", [
      manual,
      http("Task_1", "#env.Accounts.baseURL + \"x\"", "POST"),
      call("Call_1", SUB_ID, "Check account"),
    ]);

    const result = await t.run((ctx) => writeGraphForDocument(ctx, id, withoutSftp));
    expect(result.changed).toBe(true);
    const after = await edgesOf(t, id);
    expect(after.some((e) => e.rel === "CALLS_SFTP")).toBe(false);
    expect(after.some((e) => before.some((old) => old._id === e._id))).toBe(false);
  });

  it("an unreadable export with no stored edges changes nothing; with stored edges it clears them and reports changed", async () => {
    const t = newTest();
    const plain = await save(t, "Plain", "not json at all");
    expect(await t.run((ctx) => writeGraphForDocument(ctx, plain, "still not json"))).toEqual({
      edges: 0,
      reason: "not_json",
      changed: false,
    });

    const id = await save(t, "INT1 Main", MAIN);
    expect(await t.run((ctx) => writeGraphForDocument(ctx, id, "not json"))).toEqual({
      edges: 0,
      reason: "not_json",
      changed: true,
    });
    expect(await edgesOf(t, id)).toEqual([]);
  });
});

/**
 * Round 20 (S6, S7): the readers take document names and times from `documentSummaries` once the backfill's `migrations`
 * row exists, and read full rows before that. Both paths must return the same result.
 */
function summaryKit(t: TestClient) {
  return {
    /** One summary per document, replacing any the app wrote. The ready flag is not set. */
    copy: () =>
      t.run(async (ctx) => {
        for (const row of await ctx.db.query("documentSummaries").collect()) await ctx.db.delete(row._id);
        for (const doc of await ctx.db.query("documents").collect()) await ctx.db.insert("documentSummaries", summaryFields(doc));
      }),
    ready: () => t.run((ctx) => ctx.db.insert("migrations", { name: "documentSummaries", doneAt: 1 })),
    /** The heavy rows are gone: only the summaries still know the documents. */
    dropDocuments: () =>
      t.run(async (ctx) => {
        for (const doc of await ctx.db.query("documents").collect()) await ctx.db.delete(doc._id);
      }),
  };
}

describe("graph readers on document summaries (round 20, S6, S7)", () => {
  /** The five-process archive, with distinct update times so the newest twin is unambiguous. */
  async function seedArchive(t: TestClient) {
    const ids = {
      sub: await save(t, "SP01 Check account", SUB),
      main: await save(t, "INT1 Main", MAIN),
      other: await save(t, "INT2 Other", OTHER),
      top: await save(t, "INT3 Top", TOP),
      twin: await save(t, "INT1 Main twin", MAIN),
    };
    const times = { sub: 100, main: 200, other: 300, top: 400, twin: 500 };
    await t.run(async (ctx) => {
      for (const [key, id] of Object.entries(ids)) await ctx.db.patch(id, { updatedAt: times[key as keyof typeof times] });
    });
    return ids;
  }

  async function readAll(t: TestClient, ids: Record<string, Id<"documents">>) {
    const user = t.withIdentity(SIGNED_IN);
    return {
      main: await user.query(api.graph.forDocument, { documentId: ids.main! }),
      sub: await user.query(api.graph.forDocument, { documentId: ids.sub! }),
      twin: await user.query(api.graph.forDocument, { documentId: ids.twin! }),
      overview: await user.query(api.graph.overview, {}),
    };
  }

  it("forDocument and overview return the same on both paths", async () => {
    const t = newTest();
    const ids = await seedArchive(t);
    const kit = summaryKit(t);
    const expected = await readAll(t, ids);

    // Not a vacuous comparison: twins, callers, resolved subprocesses and impact are all there.
    if (expected.main.status !== "ok" || expected.sub.status !== "ok") throw new Error("expected ok");
    expect(expected.main.twins).toEqual([{ documentId: ids.twin, name: "INT1 Main twin" }]);
    expect(expected.sub.calledBy.map((c) => c.name)).toEqual(["INT1 Main twin"]);
    expect(expected.overview.totals).toMatchObject({ documents: 5, processes: 4 });

    await kit.copy();
    expect(await readAll(t, ids)).toEqual(expected); // summaries exist, flag not set: full rows
    await kit.ready();
    expect(await readAll(t, ids)).toEqual(expected); // flag set: summaries
  });

  it("once ready, no document row is needed; before that, the summaries are ignored", async () => {
    const t = newTest();
    const ids = await seedArchive(t);
    const kit = summaryKit(t);
    const expected = await readAll(t, ids);

    await kit.copy();
    await kit.dropDocuments();
    // Not ready: the readers still go to the (now missing) documents, so the summaries are not used early.
    expect(await readAll(t, ids)).toMatchObject({ main: { status: "empty" }, overview: { totals: { documents: 0 } } });

    await kit.ready();
    expect(await readAll(t, ids)).toEqual(expected);
  });

  it("a document without a summary reads as missing once ready", async () => {
    const t = newTest();
    const ids = await seedArchive(t);
    const kit = summaryKit(t);
    await kit.copy();
    await kit.ready();
    await t.run(async (ctx) => {
      const row = await ctx.db.query("documentSummaries").withIndex("by_document", (q) => q.eq("documentId", ids.main)).unique();
      if (row) await ctx.db.delete(row._id);
    });
    const user = t.withIdentity(SIGNED_IN);
    expect(await user.query(api.graph.forDocument, { documentId: ids.main })).toEqual({ status: "empty" });
    const sub = await user.query(api.graph.forDocument, { documentId: ids.sub });
    if (sub.status !== "ok") throw new Error("expected ok");
    // The calling process still resolves, to its other document (the twin).
    expect(sub.calledBy.map((c) => c.name)).toEqual(["INT1 Main twin"]);
  });
});
