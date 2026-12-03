/** T043 — the drawn process map: the document's process (ego) and the whole archive (graphMap.map). */
import { convexTest } from "convex-test";
import { describe, expect, it } from "vitest";
import { api } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import type { ProcessMapData } from "./graphMap";
import { summaryFields } from "./lib/documentSummary";
import schema from "./schema";
import { modules } from "./test.setup";

const SIGNED_IN = { subject: "user1|session1" };
const newTest = () => convexTest(schema, modules);
type TestClient = ReturnType<typeof newTest>;

const SUB_ID = "aaaaaaaa-0000-4000-8000-000000000001";
const MAIN_ID = "bbbbbbbb-0000-4000-8000-000000000002";
const OTHER_ID = "cccccccc-0000-4000-8000-000000000003";
const TOP_ID = "dddddddd-0000-4000-8000-000000000004";
const API_ID = "eeeeeeee-0000-4000-8000-000000000005";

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

const schedule: El = { id: "Start_s", type: "Start", name: "Daily", selectedTypeId: "ScheduleTrigger", parameters: {} };

const SUB = exportJson(SUB_ID, "SP01 Check account", [http("Task_a", "#env.Accounts.baseURL + \"accounts\"")], true);
// Calls the subprocess, uses two env groups (one by HTTP, one by SFTP), a literal host and a dynamic URL.
const MAIN = exportJson(MAIN_ID, "INT1 Main", [
  schedule,
  http("Task_1", "#env.Accounts.baseURL + \"x\"", "POST"),
  sftp("Task_2", "#env.Files.host"),
  call("Call_1", SUB_ID, "Check account"),
  http("Task_3", "#var.target"),
  http("Task_4", "\"https://api.partner.example:8443/v1\""),
]);
const OTHER = exportJson(OTHER_ID, "INT2 Other", [
  { id: "Start_o", type: "Start", name: "Manual", selectedTypeId: "ManualTrigger", parameters: {} },
  http("Task_9", "{{#env.Accounts.apiKey}}"),
]);
const TOP = exportJson(TOP_ID, "INT3 Top", [call("Call_7", MAIN_ID, "Run main")]);
const API = exportJson(API_ID, "INT4 Api", [
  { id: "Start_api", type: "Start", name: "Items", selectedTypeId: "HttpTrigger", parameters: { routeTemplate: "items", httpMethod: "post" } },
  http("Task_a", "\"https://api.partner.example/v1\""),
]);

// Reads and writes the same env group: a GET over HTTP and an SFTP upload.
const BOTH_ID = "ffffffff-0000-4000-8000-000000000006";
const BOTH = exportJson(BOTH_ID, "INT5 Both", [
  schedule,
  http("Task_r", "#env.Files.baseURL + \"list\"", "GET"),
  { ...sftp("Task_w", "#env.Files.host"), name: "SFTP UploadFiles" },
]);

async function save(t: TestClient, name: string, bpmn: string): Promise<Id<"documents">> {
  const { id } = await t
    .withIdentity(SIGNED_IN)
    .mutation(api.documents.upsert, { name, description: "", bpmn, document: `# ${name}` });
  return id;
}

function mapOf(t: TestClient, documentId?: Id<"documents">): Promise<ProcessMapData> {
  const user = t.withIdentity(SIGNED_IN);
  return documentId ? user.query(api.graphMap.map, { documentId }) : user.query(api.graphMap.map, {});
}

function nodeOf(res: ProcessMapData, id: string) {
  return res.nodes.find((n) => n.id === id);
}

/** Edges as "source rel target", sorted, so assertions read as the drawn graph. */
function edgeList(res: ProcessMapData): string[] {
  return res.edges.map((e) => `${e.source} ${e.rel} ${e.target}`).sort();
}

describe("graphMap.map — the document's process", () => {
  it("draws the process with its trigger, env groups, host, archived subprocess and caller", async () => {
    const t = newTest();
    const subId = await save(t, "SP01 Check account", SUB);
    const mainId = await save(t, "INT1 Main", MAIN);
    const topId = await save(t, "INT3 Top", TOP);
    const res = await mapOf(t, mainId);

    const P = `process:${MAIN_ID}`;
    expect(nodeOf(res, P)).toEqual({ id: P, kind: "process", label: "INT1 Main", documentId: mainId, focus: true });
    expect(nodeOf(res, `${P}|trigger:schedule`)).toEqual({ id: `${P}|trigger:schedule`, kind: "trigger", label: "Schedule" });
    expect(nodeOf(res, "envg:Accounts")).toEqual({ id: "envg:Accounts", kind: "envGroup", label: "Accounts" });
    expect(nodeOf(res, "envg:Files")).toEqual({ id: "envg:Files", kind: "envGroup", label: "Files" });
    expect(nodeOf(res, "host:api.partner.example")).toEqual({
      id: "host:api.partner.example",
      kind: "host",
      label: "api.partner.example",
    });
    // The archived subprocess resolves to its process node, with its document.
    expect(nodeOf(res, `process:${SUB_ID}`)).toEqual({
      id: `process:${SUB_ID}`,
      kind: "process",
      label: "SP01 Check account",
      documentId: subId,
    });
    // The caller comes in as caller → this process.
    expect(nodeOf(res, `process:${TOP_ID}`)).toEqual({
      id: `process:${TOP_ID}`,
      kind: "process",
      label: "INT3 Top",
      documentId: topId,
    });

    expect(edgeList(res)).toEqual(
      [
        `${P}|trigger:schedule TRIGGERED_BY ${P}`,
        `${P} CALLS_HTTP envg:Accounts`,
        `${P} CALLS_SFTP envg:Files`,
        `${P} CALLS_HTTP host:api.partner.example`,
        `${P} CALLS_SUBPROCESS process:${SUB_ID}`,
        `process:${TOP_ID} CALLS_SUBPROCESS ${P}`,
      ].sort(),
    );
    expect(res.truncated).toBe(false);
  });

  it("leaves out variable-level env edges and dynamic targets", async () => {
    const t = newTest();
    const mainId = await save(t, "INT1 Main", MAIN);
    const res = await mapOf(t, mainId);
    expect(res.nodes.some((n) => n.id.startsWith("env:") || n.id.startsWith("dynamic:"))).toBe(false);
    expect(res.edges.some((e) => e.rel === "USES_ENV")).toBe(false);
  });

  it("shows a subprocess that is not archived as a subprocess node without a document", async () => {
    const t = newTest();
    const mainId = await save(t, "INT1 Main", MAIN);
    const res = await mapOf(t, mainId);
    expect(nodeOf(res, `process:${SUB_ID}`)).toEqual({ id: `process:${SUB_ID}`, kind: "subprocess", label: "Check account" });
  });

  it("draws an exposed endpoint and the trigger that starts the process", async () => {
    const t = newTest();
    const apiId = await save(t, "INT4 Api", API);
    const res = await mapOf(t, apiId);
    const P = `process:${API_ID}`;
    expect(nodeOf(res, "ep:POST /items")).toEqual({ id: "ep:POST /items", kind: "endpoint", label: "POST /items" });
    expect(nodeOf(res, `${P}|trigger:http`)).toEqual({ id: `${P}|trigger:http`, kind: "trigger", label: "Http" });
    expect(edgeList(res)).toEqual(
      [`ep:POST /items EXPOSES ${P}`, `${P}|trigger:http TRIGGERED_BY ${P}`, `${P} CALLS_HTTP host:api.partner.example`].sort(),
    );
  });

  it("names the newest twin on the focus node, whichever twin is asked for", async () => {
    const t = newTest();
    const older = await save(t, "INT1 Main", MAIN);
    const newer = await save(t, "INT1", MAIN); // same process, archived twice
    // Saves can land in the same millisecond: fix the order explicitly.
    await t.run(async (ctx) => {
      await ctx.db.patch(older, { updatedAt: 1000 });
      await ctx.db.patch(newer, { updatedAt: 2000 });
    });

    const res = await mapOf(t, older);
    const P = `process:${MAIN_ID}`;
    expect(res.nodes.filter((n) => n.id === P)).toHaveLength(1);
    expect(nodeOf(res, P)).toMatchObject({ label: "INT1", documentId: newer, focus: true });
  });

  it("is empty for a document with no connections", async () => {
    const t = newTest();
    const id = await save(t, "Plain", "not json at all");
    expect(await mapOf(t, id)).toEqual({ nodes: [], edges: [], truncated: false });
  });

  it("requires sign-in", async () => {
    const t = newTest();
    const id = await save(t, "INT1 Main", MAIN);
    await expect(t.query(api.graphMap.map, { documentId: id })).rejects.toThrow();
    await expect(t.query(api.graphMap.map, {})).rejects.toThrow();
  });
});

describe("graphMap.map — data direction", () => {
  const directionOf = (res: ProcessMapData, source: string, target: string) =>
    res.edges.find((e) => e.source === source && e.target === target)?.direction;

  it("marks each outbound call on the document's map; other edges carry none (D2)", async () => {
    const t = newTest();
    const mainId = await save(t, "INT1 Main", MAIN);
    const res = await mapOf(t, mainId);
    const P = `process:${MAIN_ID}`;
    expect(directionOf(res, P, "envg:Accounts")).toBe("writes"); // POST
    expect(directionOf(res, P, "envg:Files")).toBe("unknown"); // "Transfer Task_2" says nothing
    expect(directionOf(res, P, "host:api.partner.example")).toBe("reads"); // GET
    const plain = res.edges.filter((e) => e.rel === "TRIGGERED_BY" || e.rel === "CALLS_SUBPROCESS");
    expect(plain.length).toBeGreaterThan(0);
    expect(plain.every((e) => !("direction" in e))).toBe(true);
  });

  it("combines HTTP and SFTP calls to the same env group into both", async () => {
    const t = newTest();
    const id = await save(t, "INT5 Both", BOTH);
    const res = await mapOf(t, id);
    expect(directionOf(res, `process:${BOTH_ID}`, "envg:Files")).toBe("both");
  });

  it("gives the archive map's env group and host edges a direction without changing their rel", async () => {
    const t = newTest();
    await save(t, "SP01 Check account", SUB);
    await save(t, "INT1 Main", MAIN);
    await save(t, "INT2 Other", OTHER);
    await save(t, "INT5 Both", BOTH);
    const res = await mapOf(t);
    const relOf = (source: string, target: string) => res.edges.find((e) => e.source === source && e.target === target)?.rel;

    expect(directionOf(res, `process:${MAIN_ID}`, "envg:Accounts")).toBe("writes");
    expect(directionOf(res, `process:${SUB_ID}`, "envg:Accounts")).toBe("reads");
    expect(directionOf(res, `process:${OTHER_ID}`, "envg:Accounts")).toBe("reads");
    expect(directionOf(res, `process:${BOTH_ID}`, "envg:Files")).toBe("both");
    expect(directionOf(res, `process:${MAIN_ID}`, "host:api.partner.example")).toBe("reads");
    expect(relOf(`process:${MAIN_ID}`, "envg:Accounts")).toBe("USES_ENV_GROUP");
    expect(relOf(`process:${BOTH_ID}`, "envg:Files")).toBe("USES_ENV_GROUP");
    // Subprocess calls say nothing about data direction.
    expect(res.edges.filter((e) => e.rel === "CALLS_SUBPROCESS").every((e) => !("direction" in e))).toBe(true);
  });
});

describe("graphMap.map — the whole archive", () => {
  it("merges archived subprocesses into process nodes and draws one edge per pair", async () => {
    const t = newTest();
    await save(t, "SP01 Check account", SUB);
    await save(t, "INT1 Main", MAIN);
    await save(t, "INT2 Other", OTHER);
    await save(t, "INT3 Top", TOP);
    const res = await mapOf(t);

    expect(res.nodes.map((n) => `${n.kind} ${n.id}`).sort()).toEqual(
      [
        `envGroup envg:Accounts`,
        `envGroup envg:Files`,
        `host host:api.partner.example`,
        `process process:${MAIN_ID}`,
        `process process:${OTHER_ID}`,
        `process process:${SUB_ID}`,
        `process process:${TOP_ID}`,
      ].sort(),
    );
    expect(nodeOf(res, `process:${SUB_ID}`)).toMatchObject({ label: "SP01 Check account" });
    expect(edgeList(res)).toEqual(
      [
        `process:${MAIN_ID} USES_ENV_GROUP envg:Accounts`,
        `process:${MAIN_ID} USES_ENV_GROUP envg:Files`,
        `process:${MAIN_ID} CALLS_SUBPROCESS process:${SUB_ID}`,
        `process:${MAIN_ID} CALLS_HTTP host:api.partner.example`,
        `process:${SUB_ID} USES_ENV_GROUP envg:Accounts`,
        `process:${OTHER_ID} USES_ENV_GROUP envg:Accounts`,
        `process:${TOP_ID} CALLS_SUBPROCESS process:${MAIN_ID}`,
      ].sort(),
    );
    expect(res.truncated).toBe(false);
  });

  it("keeps the more specific rel when a call and an error handler name the same subprocess", async () => {
    const t = newTest();
    const mainId = await save(t, "INT1 Main", MAIN);
    await save(t, "SP01 Check account", SUB);
    await t.run((ctx) =>
      ctx.db.insert("graphEdges", {
        sourceId: mainId,
        processKey: `process:${MAIN_ID}`,
        processLabel: "INT1 Main",
        rel: "ERROR_HANDLER",
        toKey: `process:${SUB_ID}`,
        toType: "process",
        toLabel: "Check account",
        uses: [],
      }),
    );
    const res = await mapOf(t);
    const pair = res.edges.filter((e) => e.source === `process:${MAIN_ID}` && e.target === `process:${SUB_ID}`);
    expect(pair.map((e) => e.rel)).toEqual(["ERROR_HANDLER"]);
  });

  it("draws a subprocess that is not archived as a subprocess node", async () => {
    const t = newTest();
    await save(t, "INT1 Main", MAIN);
    const res = await mapOf(t);
    expect(nodeOf(res, `process:${SUB_ID}`)).toEqual({ id: `process:${SUB_ID}`, kind: "subprocess", label: "Check account" });
  });

  it("is empty when nothing is archived", async () => {
    const t = newTest();
    expect(await mapOf(t)).toEqual({ nodes: [], edges: [], truncated: false });
  });

  it("caps the map at 400 nodes and says so, keeping every edge's ends", async () => {
    const t = newTest();
    const mainId = await save(t, "INT1 Main", MAIN);
    await t.run(async (ctx) => {
      for (let i = 0; i < 450; i++) {
        await ctx.db.insert("graphEdges", {
          sourceId: mainId,
          processKey: `process:${MAIN_ID}`,
          processLabel: "INT1 Main",
          rel: "USES_ENV_GROUP",
          toKey: `envg:G${i}`,
          toType: "envGroup",
          toLabel: `G${i}`,
          group: `G${i}`,
          uses: [],
        });
      }
    });
    const res = await mapOf(t);
    expect(res.truncated).toBe(true);
    expect(res.nodes).toHaveLength(400);
    const kept = new Set(res.nodes.map((n) => n.id));
    expect(res.edges.every((e) => kept.has(e.source) && kept.has(e.target))).toBe(true);
  });

  it("caps the edges at 1200 and says so", async () => {
    const t = newTest();
    const mainId = await save(t, "INT1 Main", MAIN);
    await t.run(async (ctx) => {
      for (let i = 0; i < 40; i++) {
        for (let j = 0; j < 40; j++) {
          await ctx.db.insert("graphEdges", {
            sourceId: mainId,
            processKey: `process:p${i}`,
            processLabel: `P${i}`,
            rel: "USES_ENV_GROUP",
            toKey: `envg:H${j}`,
            toType: "envGroup",
            toLabel: `H${j}`,
            group: `H${j}`,
            uses: [],
          });
        }
      }
    });
    const res = await mapOf(t);
    expect(res.truncated).toBe(true);
    expect(res.edges).toHaveLength(1200);
  });

  it("labels an env group with its confirmed system name and the group as sublabel", async () => {
    const t = newTest();
    await save(t, "INT1 Main", MAIN);
    await t.run(async (ctx) => {
      await ctx.db.insert("graphSystems", {
        group: "Accounts",
        name: "Accounting API",
        status: "confirmed",
        updatedAt: 1,
        updatedBy: "test",
      });
      await ctx.db.insert("graphSystems", {
        group: "Files",
        name: "Suggested file server",
        status: "suggested",
        updatedAt: 1,
        updatedBy: "test",
      });
    });
    const res = await mapOf(t);
    // A confirmed name is drawn; a suggestion is not.
    expect(nodeOf(res, "envg:Accounts")).toEqual({
      id: "envg:Accounts",
      kind: "envGroup",
      label: "Accounting API",
      sublabel: "Accounts",
    });
    expect(nodeOf(res, "envg:Files")).toEqual({ id: "envg:Files", kind: "envGroup", label: "Files" });
  });
});

/**
 * Round 20 (S6, S7): the maps take document names and times from `documentSummaries` once the backfill's `migrations`
 * row exists, and read full rows before that. Both paths must return the same map.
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

describe("graphMap.map on document summaries (round 20, S6, S7)", () => {
  /** Subprocess, main, a newer twin of main, a caller, and an API process: distinct update times pick the twin. */
  async function seedArchive(t: TestClient) {
    const ids = {
      sub: await save(t, "SP01 Check account", SUB),
      main: await save(t, "INT1 Main", MAIN),
      top: await save(t, "INT3 Top", TOP),
      twin: await save(t, "INT1 Main twin", MAIN),
      api: await save(t, "INT4 Api", API),
    };
    const times = { sub: 100, main: 200, top: 300, twin: 400, api: 500 };
    await t.run(async (ctx) => {
      for (const [key, id] of Object.entries(ids)) await ctx.db.patch(id, { updatedAt: times[key as keyof typeof times] });
    });
    return ids;
  }

  async function readAll(t: TestClient, ids: Record<string, Id<"documents">>) {
    return {
      archive: await mapOf(t),
      main: await mapOf(t, ids.main),
      sub: await mapOf(t, ids.sub),
      api: await mapOf(t, ids.api),
    };
  }

  it("the archive map and the process map are the same on both paths", async () => {
    const t = newTest();
    const ids = await seedArchive(t);
    const kit = summaryKit(t);
    const expected = await readAll(t, ids);

    // Not a vacuous comparison: the newest twin names the process, and the caller and the subprocess are drawn.
    expect(nodeOf(expected.main, `process:${MAIN_ID}`)).toMatchObject({ label: "INT1 Main twin", documentId: ids.twin, focus: true });
    expect(nodeOf(expected.main, `process:${TOP_ID}`)).toMatchObject({ label: "INT3 Top", documentId: ids.top });
    expect(nodeOf(expected.main, `process:${SUB_ID}`)).toMatchObject({ label: "SP01 Check account", documentId: ids.sub });
    expect(nodeOf(expected.archive, `process:${API_ID}`)).toMatchObject({ label: "INT4 Api", documentId: ids.api });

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
    // Not ready: the maps still go to the (now missing) documents, so the summaries are not used early.
    const early = await readAll(t, ids);
    expect(early.main).toEqual({ nodes: [], edges: [], truncated: false });
    expect(early.archive.nodes.every((n) => n.documentId === undefined)).toBe(true);

    await kit.ready();
    expect(await readAll(t, ids)).toEqual(expected);
  });
});
