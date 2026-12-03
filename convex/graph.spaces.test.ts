/** Round 17 (S2) — the dependency graph, the process map and the system names read only the current space. */
import { convexTest } from "convex-test";
import { afterEach, describe, expect, it } from "vitest";
import { api, internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import type { DocumentConnections } from "./graph";
import type { ProcessMapData } from "./graphMap";
import { SYSTEM_PROMPT_TITLE, type GroupContext } from "./graphSystems";
import { summaryFields } from "./lib/documentSummary";
import { installFakeClaude, type FakeCall } from "./lib/claude.fake";
import { writeGraphForDocument } from "./lib/graph";
import { readySpaces, useSpace } from "./lib/space.testkit";
import schema from "./schema";
import { modules } from "./test.setup";

const ME = { subject: "user1|session1" };
const newTest = () => convexTest(schema, modules);
type TestClient = ReturnType<typeof newTest>;

type El = Record<string, unknown>;

// Export builders, as in convex/graph.test.ts.
function exportJson(uniqueIdentifier: string, name: string, elements: El[], isSubprocess = false): string {
  return JSON.stringify({ name, description: "", uniqueIdentifier, isSubprocess, bpmn: "<xml/>", elementParameters: elements });
}

function http(id: string, url: string, method = "GET"): El {
  return {
    id,
    type: "Task",
    name: `Call ${id}`,
    selectedTypeId: "/ProcessTask/11111111-1111-4111-8111-111111111111/v4",
    parameters: { input: { Method: { mode: "text", value: method }, Url: { mode: "csharp", value: url } }, options: {} },
  };
}

function call(id: string, guid: string, name: string): El {
  return { id, type: "CallActivity", name, selectedTypeId: guid, parameters: {} };
}

const schedule: El = { id: "Start_s", type: "Start", name: "Daily", selectedTypeId: "ScheduleTrigger", parameters: {} };

const SUB_ID = "aaaaaaaa-0000-4000-8000-000000000001";
const MAIN_ID = "bbbbbbbb-0000-4000-8000-000000000002";
const OTHER_ID = "cccccccc-0000-4000-8000-000000000003";
const BILL_ID = "dddddddd-0000-4000-8000-000000000004";

// Default space: a subprocess, the main process (calls the subprocess, uses Accounts and Files) and another process using Accounts.
const DEFAULT_SUB = exportJson(SUB_ID, "SP01 Check account", [http("Task_a", '#env.Accounts.baseURL + "accounts"')], true);
const DEFAULT_MAIN = exportJson(MAIN_ID, "INT1 Main", [
  schedule,
  http("Task_1", '#env.Accounts.baseURL + "x"', "POST"),
  http("Task_f", '#env.Files.baseURL + "list"'),
  call("Call_1", SUB_ID, "Check account"),
]);
const DEFAULT_OTHER = exportJson(OTHER_ID, "INT2 Other", [http("Task_9", "{{#env.Accounts.apiKey}}")]);

// Space B: a copy of the same process GUID (newer, so an unscoped read would pick it), and a B-only process.
const B_MAIN = exportJson(MAIN_ID, "INT1 Main copy", [
  schedule,
  http("Task_1", '#env.Accounts.baseURL + "x"', "POST"),
  call("Call_1", SUB_ID, "Check account"),
]);
const B_BILL = exportJson(BILL_ID, "INT7 Billing", [
  schedule,
  http("Task_a", '#env.Accounts.baseURL + "invoices"'),
  http("Task_b", '#env.Billing.baseURL + "invoices"'),
]);

/** A document in `spaceId` with its graph, written directly: `upsert` is not scoped yet (T104). */
async function seed(t: TestClient, spaceId: Id<"spaces">, name: string, bpmn: string, updatedAt: number): Promise<Id<"documents">> {
  return t.run(async (ctx) => {
    const id = await ctx.db.insert("documents", {
      name,
      description: "",
      bpmn,
      document: `# ${name}`,
      rank: 5,
      updatedAt,
      updatedBy: "seed",
      indexStatus: "indexed",
      spaceId,
    });
    await writeGraphForDocument(ctx, id, bpmn);
    return id;
  });
}

/** Two ready spaces: Default and "B", with their documents. The user starts in Default. */
async function seedSpaces(t: TestClient) {
  const { def, byName } = await readySpaces(t, ["B"]);
  const b = byName.B!;
  const docs = {
    main: await seed(t, def, "INT1 Main", DEFAULT_MAIN, 100),
    sub: await seed(t, def, "SP01 Check account", DEFAULT_SUB, 100),
    other: await seed(t, def, "INT2 Other", DEFAULT_OTHER, 100),
    bMain: await seed(t, b, "INT1 Main copy", B_MAIN, 500),
    bBill: await seed(t, b, "INT7 Billing", B_BILL, 200),
  };
  return { def, b, docs };
}

function connected(res: DocumentConnections) {
  if (res.status !== "ok") throw new Error("expected the document's connections");
  return res;
}

function processLabels(m: ProcessMapData): string[] {
  return m.nodes.filter((n) => n.kind === "process").map((n) => n.label).sort();
}

// Fake Claude: names every group it is asked about "Suggested <group>".
let fake: { calls: FakeCall[]; restore(): void } | null = null;
afterEach(() => {
  fake?.restore();
  fake = null;
});

function installSuggestFake(): { calls: FakeCall[]; restore(): void } {
  fake = installFakeClaude((params) => {
    if (typeof params.system !== "string" || !params.system.includes(SYSTEM_PROMPT_TITLE)) return { text: "{}" };
    const first = params.messages[0];
    const text = first && typeof first.content === "string" ? first.content : "{}";
    const groups = (JSON.parse(text) as { groups: GroupContext[] }).groups;
    return { json: { systems: groups.map((g) => ({ group: g.group, name: `Suggested ${g.group}`, evidence: "from names" })) } };
  });
  return fake;
}

function sentGroups(call: FakeCall): string[] {
  const first = call.params.messages[0];
  const text = first && typeof first.content === "string" ? first.content : "{}";
  return (JSON.parse(text) as { groups: GroupContext[] }).groups.map((g) => g.group);
}

describe("graph and map — client spaces (S2)", () => {
  it("a document's connections show only its own space: no twin, caller or shared target from another space", async () => {
    const t = newTest();
    const { def, b, docs } = await seedSpaces(t);
    const user = t.withIdentity(ME);

    // Default: the main process is not a twin of the B copy, and its subprocess resolves to the Default document.
    const main = connected(await user.query(api.graph.forDocument, { documentId: docs.main }));
    expect(main.processKey).toBe(`process:${MAIN_ID}`);
    expect(main.twins).toEqual([]);
    expect(main.edges.find((e) => e.rel === "CALLS_SUBPROCESS")?.resolved).toEqual([{ documentId: docs.sub, name: "SP01 Check account" }]);
    expect(main.edges.find((e) => e.rel === "USES_ENV_GROUP" && e.toKey === "envg:Accounts")?.alsoUsedBy.map((p) => p.name)).toEqual([
      "INT2 Other",
      "SP01 Check account",
    ]);

    // Default: the subprocess's callers are the Default main process, not the newer B copy.
    const sub = connected(await user.query(api.graph.forDocument, { documentId: docs.sub }));
    expect(sub.calledBy.map((c) => [c.name, c.documentId, c.rel])).toEqual([["INT1 Main", docs.main, "CALLS_SUBPROCESS"]]);

    // B: the same process, but its subprocess is not archived here and its env group is shared only with B's processes.
    await useSpace(t, "user1", b);
    const copy = connected(await user.query(api.graph.forDocument, { documentId: docs.bMain }));
    expect(copy.twins).toEqual([]);
    expect(copy.edges.find((e) => e.rel === "CALLS_SUBPROCESS")?.resolved).toEqual([]);
    expect(copy.edges.find((e) => e.rel === "USES_ENV_GROUP" && e.toKey === "envg:Accounts")?.alsoUsedBy.map((p) => p.name)).toEqual([
      "INT7 Billing",
    ]);

    // A document of another space behaves like a missing one, both ways.
    expect(await user.query(api.graph.forDocument, { documentId: docs.main })).toEqual({ status: "empty" });
    await useSpace(t, "user1", def);
    expect(await user.query(api.graph.forDocument, { documentId: docs.bBill })).toEqual({ status: "empty" });
  });

  it("overview totals and impact count only the current space", async () => {
    const t = newTest();
    const { b } = await seedSpaces(t);
    const user = t.withIdentity(ME);

    const o = await user.query(api.graph.overview, {});
    expect(o.totals).toMatchObject({ documents: 3, processes: 3 });
    expect(o.envGroups.find((e) => e.key === "envg:Accounts")?.direct.map((d) => d.name)).toEqual([
      "INT1 Main",
      "INT2 Other",
      "SP01 Check account",
    ]);
    expect(o.subprocesses.find((e) => e.key === `process:${SUB_ID}`)).toMatchObject({
      direct: [{ name: "INT1 Main" }],
      resolved: [{ name: "SP01 Check account" }],
    });
    expect(o.envGroups.map((e) => e.key)).not.toContain("envg:Billing");

    await useSpace(t, "user1", b);
    const ob = await user.query(api.graph.overview, {});
    expect(ob.totals).toMatchObject({ documents: 2, processes: 2 });
    expect(ob.envGroups.find((e) => e.key === "envg:Accounts")?.direct.map((d) => d.name)).toEqual(["INT1 Main copy", "INT7 Billing"]);
    expect(ob.envGroups.map((e) => e.key)).toContain("envg:Billing");
    expect(ob.envGroups.map((e) => e.key)).not.toContain("envg:Files");
    expect(ob.subprocesses.find((e) => e.key === `process:${SUB_ID}`)).toMatchObject({
      direct: [{ name: "INT1 Main copy" }],
      resolved: [],
    });
  });

  it("the archive map and the process map show only the current space's processes and documents", async () => {
    const t = newTest();
    const { b, docs } = await seedSpaces(t);
    const user = t.withIdentity(ME);

    const m = await user.query(api.graphMap.map, {});
    expect(processLabels(m)).toEqual(["INT1 Main", "INT2 Other", "SP01 Check account"]);
    expect(m.nodes.find((n) => n.id === `process:${MAIN_ID}`)?.documentId).toBe(docs.main);
    expect(m.nodes.some((n) => n.id === `process:${BILL_ID}`)).toBe(false);

    // The process map around the Default main process: its subprocess is the Default document.
    const ego = await user.query(api.graphMap.map, { documentId: docs.main });
    expect(ego.nodes.find((n) => n.focus)).toMatchObject({ label: "INT1 Main", documentId: docs.main });
    expect(ego.nodes.find((n) => n.id === `process:${SUB_ID}`)).toMatchObject({ label: "SP01 Check account", documentId: docs.sub });

    // The map around the Default subprocess: its caller is the Default main process, not the B copy.
    const subEgo = await user.query(api.graphMap.map, { documentId: docs.sub });
    expect(subEgo.nodes.find((n) => n.id === `process:${MAIN_ID}`)).toMatchObject({ label: "INT1 Main", documentId: docs.main });

    await useSpace(t, "user1", b);
    const mb = await user.query(api.graphMap.map, {});
    expect(processLabels(mb)).toEqual(["INT1 Main copy", "INT7 Billing"]);
    expect(mb.nodes.find((n) => n.id === `process:${MAIN_ID}`)?.documentId).toBe(docs.bMain);
    expect(mb.nodes.some((n) => n.label === "SP01 Check account" || n.documentId === docs.main)).toBe(false);

    const egoB = await user.query(api.graphMap.map, { documentId: docs.bMain });
    expect(egoB.nodes.find((n) => n.focus)).toMatchObject({ label: "INT1 Main copy", documentId: docs.bMain });
    const subNode = egoB.nodes.find((n) => n.id === `process:${SUB_ID}`);
    expect(subNode).toMatchObject({ kind: "subprocess" });
    expect(subNode?.documentId).toBeUndefined();

    // A document of another space draws nothing.
    expect(await user.query(api.graphMap.map, { documentId: docs.main })).toEqual({ nodes: [], edges: [], truncated: false });
  });

  it("system names are per space: a confirm or a reject in one space leaves the other's", async () => {
    const t = newTest();
    const { def, b } = await seedSpaces(t);
    const user = t.withIdentity(ME);

    await user.mutation(api.graphSystems.confirm, { group: "Accounts", name: "Accounting API" });
    await useSpace(t, "user1", b);
    await user.mutation(api.graphSystems.confirm, { group: "Accounts", name: "Billing system" });
    expect(await user.query(api.graphSystems.list, {})).toEqual([{ group: "Accounts", name: "Billing system", status: "confirmed" }]);

    // Each space's map draws its own name for the same group.
    const envLabel = (m: ProcessMapData) => m.nodes.find((n) => n.id === "envg:Accounts")?.label;
    expect(envLabel(await user.query(api.graphMap.map, {}))).toBe("Billing system");
    await useSpace(t, "user1", def);
    expect(await user.query(api.graphSystems.list, {})).toEqual([{ group: "Accounts", name: "Accounting API", status: "confirmed" }]);
    expect(envLabel(await user.query(api.graphMap.map, {}))).toBe("Accounting API");

    // B rejects its name; Default keeps its own.
    await useSpace(t, "user1", b);
    await user.mutation(api.graphSystems.reject, { group: "Accounts" });
    expect(await user.query(api.graphSystems.list, {})).toEqual([]);
    await useSpace(t, "user1", def);
    expect(await user.query(api.graphSystems.list, {})).toEqual([{ group: "Accounts", name: "Accounting API", status: "confirmed" }]);
  });

  it("suggest (G1) sends and stores only the current space's groups; a confirm in B leaves Default's suggestion alone", async () => {
    const t = newTest();
    const { def, b } = await seedSpaces(t);
    const claude = installSuggestFake();
    const user = t.withIdentity(ME);

    // Default: Accounts (three documents) and Files.
    expect(await user.action(api.graphSystems.suggest, {})).toEqual({ suggested: 2, skipped: 0 });
    expect(sentGroups(claude.calls[0]!)).toEqual(["Accounts", "Files"]);

    // B: Accounts (two documents) and Billing.
    await useSpace(t, "user1", b);
    expect(await user.action(api.graphSystems.suggest, {})).toEqual({ suggested: 2, skipped: 0 });
    expect(sentGroups(claude.calls[1]!)).toEqual(["Accounts", "Billing"]);

    const rows = await t.run((ctx) => ctx.db.query("graphSystems").collect());
    const named = (space: Id<"spaces">) =>
      rows
        .filter((r) => r.spaceId === space)
        .map((r) => [r.group, r.name, r.status])
        .sort();
    expect(named(def)).toEqual([
      ["Accounts", "Suggested Accounts", "suggested"],
      ["Files", "Suggested Files", "suggested"],
    ]);
    expect(named(b)).toEqual([
      ["Accounts", "Suggested Accounts", "suggested"],
      ["Billing", "Suggested Billing", "suggested"],
    ]);

    // Confirming in B leaves Default's suggestion alone; B's confirmed group is then skipped by the next run.
    await user.mutation(api.graphSystems.confirm, { group: "Accounts", name: "Billing system" });
    await useSpace(t, "user1", def);
    expect((await user.query(api.graphSystems.list, {})).map((s) => [s.group, s.name, s.status])).toEqual([
      ["Accounts", "Suggested Accounts", "suggested"],
      ["Files", "Suggested Files", "suggested"],
    ]);
    await useSpace(t, "user1", b);
    expect(await user.action(api.graphSystems.suggest, {})).toEqual({ suggested: 1, skipped: 1 });
    expect(sentGroups(claude.calls[2]!)).toEqual(["Billing"]);

    // The internal reader takes the space it is given; unscoped (null) sees nothing once every row is tagged.
    expect(await t.query(internal.graphSystems.groupsToSuggest, { spaceId: null })).toEqual({ groups: [], skipped: 0 });
    const groupsOfB = await t.query(internal.graphSystems.groupsToSuggest, { spaceId: b });
    expect(groupsOfB.groups.map((g) => g.group)).toEqual(["Billing"]);
  });

  it("edges carry their document's space, and a writer refuses a parent without a space once spaces are ready", async () => {
    const t = newTest();
    const { def, b } = await seedSpaces(t);

    const edges = await t.run(async (ctx) => {
      const rows = await ctx.db.query("graphEdges").collect();
      const docOf = new Map<string, { spaceId?: Id<"spaces"> } | null>();
      for (const e of rows) if (!docOf.has(e.sourceId)) docOf.set(e.sourceId, await ctx.db.get(e.sourceId));
      return rows.map((e) => ({ spaceId: e.spaceId, docSpace: docOf.get(e.sourceId)?.spaceId }));
    });
    expect(edges.length).toBeGreaterThan(0);
    expect(edges.filter((e) => e.spaceId !== e.docSpace)).toEqual([]);
    expect(edges.filter((e) => e.spaceId === def).length).toBeGreaterThan(0);
    expect(edges.filter((e) => e.spaceId === b).length).toBeGreaterThan(0);

    await expect(
      t.run(async (ctx) => {
        const id = await ctx.db.insert("documents", {
          name: "Untagged",
          description: "",
          bpmn: DEFAULT_MAIN,
          document: "# Untagged",
          rank: 5,
          updatedAt: 1,
          updatedBy: "seed",
          indexStatus: "indexed",
        });
        return writeGraphForDocument(ctx, id, DEFAULT_MAIN);
      }),
    ).rejects.toThrow(/run spaces\.backfill/);
  });
});

// A plain helper: the lint rule would read a call to `useSpace` inside a named function as a React hook.
const enterSpace = useSpace;

describe("graph and map on document summaries — client spaces (round 20, S6, S7)", () => {
  /** What each space's user sees: own and foreign documents' connections, the overview and both maps. */
  async function readBoth(t: TestClient, def: Id<"spaces">, b: Id<"spaces">, docs: Record<string, Id<"documents">>) {
    const user = t.withIdentity(ME);
    const read = async () => ({
      main: await user.query(api.graph.forDocument, { documentId: docs.main! }),
      bMain: await user.query(api.graph.forDocument, { documentId: docs.bMain! }),
      overview: await user.query(api.graph.overview, {}),
      archive: await user.query(api.graphMap.map, {}),
      egoMain: await user.query(api.graphMap.map, { documentId: docs.main! }),
      egoBMain: await user.query(api.graphMap.map, { documentId: docs.bMain! }),
    });
    await enterSpace(t, "user1", def);
    const inDefault = await read();
    await enterSpace(t, "user1", b);
    const inB = await read();
    await enterSpace(t, "user1", def);
    return { inDefault, inB };
  }

  async function copySummaries(t: TestClient) {
    await t.run(async (ctx) => {
      for (const row of await ctx.db.query("documentSummaries").collect()) await ctx.db.delete(row._id);
      for (const doc of await ctx.db.query("documents").collect()) await ctx.db.insert("documentSummaries", summaryFields(doc));
    });
  }

  it("each space reads only its own documents' summaries, and another space's document reads as missing", async () => {
    const t = newTest();
    const { def, b, docs } = await seedSpaces(t);
    const expected = await readBoth(t, def, b, docs);

    // Not a vacuous comparison: Default sees its own main process, B sees the newer copy, and each sees the other as missing.
    expect(connected(expected.inDefault.main).twins).toEqual([]);
    expect(connected(expected.inB.bMain).twins).toEqual([]);
    expect(expected.inDefault.bMain).toEqual({ status: "empty" });
    expect(expected.inB.main).toEqual({ status: "empty" });
    expect(processLabels(expected.inDefault.archive)).toEqual(["INT1 Main", "INT2 Other", "SP01 Check account"]);
    expect(processLabels(expected.inB.archive)).toEqual(["INT1 Main copy", "INT7 Billing"]);
    expect(expected.inDefault.egoBMain).toEqual({ nodes: [], edges: [], truncated: false });

    await copySummaries(t);
    await t.run((ctx) => ctx.db.insert("migrations", { name: "documentSummaries", doneAt: 1 }));
    expect(await readBoth(t, def, b, docs)).toEqual(expected);

    // And with the heavy rows gone, the summaries alone give the same answers.
    await t.run(async (ctx) => {
      for (const doc of await ctx.db.query("documents").collect()) await ctx.db.delete(doc._id);
    });
    expect(await readBoth(t, def, b, docs)).toEqual(expected);
  });
});
