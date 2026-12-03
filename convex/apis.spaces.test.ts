import { convexTest } from "convex-test";
import { afterEach, describe, expect, it, vi } from "vitest";
import { api, internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import schema from "./schema";
import { modules } from "./test.setup";
import { readySpaces, useSpace } from "./lib/space.testkit";
import { installFakeClaude, type FakeReply } from "./lib/claude.fake";
import { writeGraphForDocument } from "./lib/graph";
import { parseFrendsUpload } from "./lib/frendsBundle";
import { referenceBundle } from "./lib/frendsReferenceFixture";
import { portOutline } from "./lib/processPort";

// Round 17 (client spaces): specs, endpoint links and drafts stay in one space, and everything a draft or a
// port reads from the archive comes from the spec's space. Spaces are "ready" here (readySpaces): Default
// (the space "user1" starts in) and a second space "B".

const newTest = () => convexTest(schema, modules);
type Test = ReturnType<typeof newTest>;
const USER = "user1";
const asUser = (t: Test) => t.withIdentity({ subject: `${USER}|session1` });

const SPEC = {
  openapi: "3.0.1",
  info: { title: "Sample API", version: "2.1.0" },
  servers: [{ url: "https://api.example.com/api/v1/sample" }],
  paths: {
    "/items/{id}": {
      get: {
        summary: "Get an item",
        description: "Returns one item by id.",
        responses: { "200": { description: "OK", content: { "application/json": { example: { id: 1 } } } } },
      },
    },
  },
};
const SPEC_TEXT = JSON.stringify(SPEC);

const PROPOSAL = {
  name: "Get item",
  description: "Reads one item from the backend.",
  steps: [
    { name: "Validate item id", description: "Check the id is a number." },
    { name: "Read item from backend", description: "Call the item service." },
  ],
};

/** The archive process of the Ledger tests: an HTTP API start for GET /items/{id}, an env ref and a call of CALC. */
const CALC = "aaaaaaaa-0000-4000-8000-000000000001";
const HTTP_TYPE = "/ProcessTask/11111111-2222-4333-8444-555555555555/v4";
const ENVIRONMENT = { frendsVersion: "9.9.9.1", processExecutionVersion: "9.1.0", targetFramework: "net-sample" };
const LEDGER = "Ledger sync";
function ledgerProcess(name = LEDGER): string {
  return JSON.stringify({
    name,
    uniqueIdentifier: "cccccccc-0000-4000-8000-0000000000bb",
    ...ENVIRONMENT,
    linkedTasks: [],
    linkedSubprocesses: [{ name: "Calculate invoice", uniqueIdentifier: CALC, manualTriggersJson: "[]" }],
    elementParameters: [
      {
        id: "s1",
        type: "Start",
        name: "Start",
        selectedTypeId: "HttpApiTrigger",
        parameters: { routeTemplate: "api/v1/sample/items/{id}", httpMethod: "GET" },
      },
      {
        id: "t1",
        type: "Task",
        name: "Read ledger",
        selectedTypeId: HTTP_TYPE,
        parameters: {
          input: {
            Url: { mode: "text", value: "{{#env.Ledger.Token}}/ledger" },
            Method: { mode: "select", value: "GET" },
            Headers: [],
          },
        },
      },
      { id: "c1", type: "CallActivity", name: "Calculate invoice", selectedTypeId: CALC, parameters: { amount: { mode: "text", value: "1200" } } },
    ],
  });
}

let fake: ReturnType<typeof installFakeClaude> | null = null;
afterEach(() => {
  fake?.restore();
  fake = null;
  vi.unstubAllEnvs();
});

function installClaude(reply: FakeReply = { json: PROPOSAL }) {
  fake = installFakeClaude(() => reply);
  return fake;
}

/** A spec row in `spaceId`, as the owner's own insert would write it. */
async function seedSpec(t: Test, spaceId: Id<"spaces">, specName = "Sample API"): Promise<Id<"specs">> {
  return t.run((ctx) =>
    ctx.db.insert("specs", { userId: USER, spaceId, specName, fullSpec: SPEC_TEXT, updatedAt: Date.now(), indexStatus: "indexed" }),
  );
}

/** An archived document in `spaceId`, with its graph edges in the same space (what an import writes). */
async function seedProcess(t: Test, spaceId: Id<"spaces">, name: string, processJson: string): Promise<Id<"documents">> {
  return t.run(async (ctx) => {
    const id = await ctx.db.insert("documents", {
      name,
      description: "",
      bpmn: processJson,
      document: `# ${name}`,
      rank: 5,
      updatedAt: Date.now(),
      updatedBy: "seed",
      indexStatus: "indexed",
      spaceId,
    });
    await writeGraphForDocument(ctx, id, processJson);
    const edges = await ctx.db
      .query("graphEdges")
      .withIndex("by_source", (q) => q.eq("sourceId", id))
      .collect();
    for (const edge of edges) await ctx.db.patch(edge._id, { spaceId });
    return id;
  });
}

/** A document chunk that a draft's keyword search finds, in `spaceId`. */
async function seedChunk(t: Test, spaceId: Id<"spaces">, name: string): Promise<void> {
  await t.run(async (ctx) => {
    const docId = await ctx.db.insert("documents", {
      name,
      description: "",
      bpmn: "",
      document: `# ${name}`,
      rank: 5,
      updatedAt: Date.now(),
      updatedBy: "seed",
      indexStatus: "indexed",
      spaceId,
    });
    await ctx.db.insert("chunks", {
      sourceType: "document",
      sourceId: docId,
      sourceName: name,
      visibility: "shared",
      ordinal: 0,
      heading: "Yleiskuvaus",
      text: `${name} item items returns.`,
      summary: `${name} summary.`,
      keywords: ["item"],
      searchText: `item items returns ${name}`,
      spaceId,
    });
  });
}

function generate(t: Test, specId: Id<"specs">) {
  return asUser(t).action(api.processDrafts.generate, { specId, method: "GET", path: "/items/{id}" });
}

/** The reference fixture's processes as the archive stores them (the port tests use the same). */
function referenceProcesses() {
  const parsed = parseFrendsUpload(JSON.stringify(referenceBundle()));
  if (!parsed.ok) throw new Error(parsed.reason);
  return parsed.processes;
}

describe("specs in client spaces", () => {
  it("create puts a spec in the current space; list and get show only that space", async () => {
    const t = newTest();
    const { def, byName } = await readySpaces(t, ["B"]);
    const inDefault = await asUser(t).mutation(api.specs.create, { specName: "Default API", fullSpec: SPEC_TEXT });
    await useSpace(t, USER, byName.B);
    const inB = await asUser(t).mutation(api.specs.create, { specName: "B API", fullSpec: SPEC_TEXT });

    expect(await t.run((ctx) => ctx.db.get(inDefault))).toMatchObject({ spaceId: def });
    expect(await t.run((ctx) => ctx.db.get(inB))).toMatchObject({ spaceId: byName.B });
    expect((await asUser(t).query(api.specs.list, {})).map((s) => s._id)).toEqual([inB]);
    expect(await asUser(t).query(api.specs.get, { id: inDefault })).toBeNull();

    await useSpace(t, USER, def);
    expect((await asUser(t).query(api.specs.list, {})).map((s) => s._id)).toEqual([inDefault]);
    expect(await asUser(t).query(api.specs.get, { id: inB })).toBeNull();
  });

  it("a spec id from another space acts as not found while Default is current", async () => {
    const t = newTest();
    const { def, byName } = await readySpaces(t, ["B"]);
    const specB = await seedSpec(t, byName.B, "B only");
    await seedSpec(t, def);

    await expect(asUser(t).mutation(api.specs.update, { id: specB, specName: "Renamed" })).rejects.toThrow(/Spec not found/);
    await expect(asUser(t).mutation(api.specs.remove, { id: specB })).rejects.toThrow(/Spec not found/);
    await expect(asUser(t).query(api.apiLinks.forSpec, { specId: specB })).rejects.toThrow(/Spec not found/);
    await expect(
      asUser(t).mutation(api.apiLinks.link, { specId: specB, method: "GET", path: "/items/{id}", documentName: "x", origin: "manual" }),
    ).rejects.toThrow(/Spec not found/);
    await expect(generate(t, specB)).rejects.toThrow(/Spec not found/);
    await expect(
      asUser(t).action(api.processDrafts.port, { specId: specB, method: "GET", path: "/items/{id}", baseName: "x" }),
    ).rejects.toThrow(/Spec not found/);
    expect(await asUser(t).query(api.processDrafts.listForSpec, { specId: specB })).toEqual([]);
    expect(await asUser(t).query(api.processDrafts.exportsForSpec, { specId: specB })).toEqual([]);

    // Nothing changed: the spec is still there, under its own name, in B.
    expect(await t.run((ctx) => ctx.db.get(specB))).toMatchObject({ specName: "B only", spaceId: byName.B });
  });
});

describe("endpoint links in client spaces", () => {
  it("a link for a B spec carries B and can only name a B document", async () => {
    const t = newTest();
    const { def, byName } = await readySpaces(t, ["B"]);
    await seedProcess(t, def, "Orders", ledgerProcess("Orders"));
    await seedProcess(t, byName.B, "Billing", ledgerProcess("Billing"));
    const specB = await seedSpec(t, byName.B);
    await useSpace(t, USER, byName.B);

    await expect(
      asUser(t).mutation(api.apiLinks.link, { specId: specB, method: "GET", path: "/items/{id}", documentName: "Orders", origin: "manual" }),
    ).rejects.toThrow(/Document not found/);
    await asUser(t).mutation(api.apiLinks.link, { specId: specB, method: "GET", path: "/items/{id}", documentName: "Billing", origin: "manual" });

    const stored = await t.run((ctx) => ctx.db.query("apiLinks").collect());
    expect(stored).toHaveLength(1);
    expect(stored[0]).toMatchObject({ specId: specB, documentName: "Billing", spaceId: byName.B });
    const page = await asUser(t).query(api.apiLinks.forSpec, { specId: specB });
    expect(page.endpoints[0]?.process).toEqual({ documentName: "Billing", origin: "manual" });
  });

  it("route matches come only from the spec's own space", async () => {
    const t = newTest();
    const { def, byName } = await readySpaces(t, ["B"]);
    await seedProcess(t, byName.B, LEDGER, ledgerProcess());
    const specDefault = await seedSpec(t, def);
    const specB = await seedSpec(t, byName.B);

    const inDefault = await asUser(t).query(api.apiLinks.forSpec, { specId: specDefault });
    expect(inDefault.endpoints[0]).toMatchObject({ routeMatches: [], process: null });
    expect(inDefault.coverage).toEqual({ covered: 0, total: 1 });

    await useSpace(t, USER, byName.B);
    const inB = await asUser(t).query(api.apiLinks.forSpec, { specId: specB });
    expect(inB.endpoints[0]).toMatchObject({ routeMatches: [LEDGER], process: { documentName: LEDGER, origin: "route" } });
  });
});

describe("drafts, ports and archive reads in client spaces", () => {
  it("a draft for a B spec carries B and reads B's integrations; it is invisible from Default", async () => {
    const t = newTest();
    const { def, byName } = await readySpaces(t, ["B"]);
    await seedChunk(t, byName.B, "Stock levels");
    await seedProcess(t, byName.B, LEDGER, ledgerProcess());
    const specB = await seedSpec(t, byName.B);
    await useSpace(t, USER, byName.B);
    installClaude();

    const id = await generate(t, specB);

    const draft = await t.run((ctx) => ctx.db.get(id));
    expect(draft).toMatchObject({ specId: specB, spaceId: byName.B });
    // S5 prerequisite: the archive the draft used is B's.
    const messages = fake?.calls[0]?.params.messages ?? [];
    const prompt = String(messages[0]?.content ?? "");
    expect(prompt).toContain("Stock levels");
    expect(prompt).toContain("#env.Ledger.Token");
    expect(prompt).toContain("Calculate invoice");

    expect(await asUser(t).query(api.processDrafts.get, { id })).toMatchObject({ _id: id });
    await useSpace(t, USER, def);
    expect(await asUser(t).query(api.processDrafts.get, { id })).toBeNull();
    expect(await asUser(t).query(api.processDrafts.listForSpec, { specId: specB })).toEqual([]);
    expect(await asUser(t).query(api.processDrafts.exportsForSpec, { specId: specB })).toEqual([]);
    await expect(asUser(t).mutation(api.processDrafts.remove, { id })).rejects.toThrow(/Draft not found/);
    expect(await t.run((ctx) => ctx.db.get(id))).not.toBeNull();
  });

  it("a draft for a Default spec carries Default and never reads a document, chunk or edge from B", async () => {
    const t = newTest();
    const { def, byName } = await readySpaces(t, ["B"]);
    await seedChunk(t, byName.B, "Stock levels");
    await seedProcess(t, byName.B, LEDGER, ledgerProcess());
    const specDefault = await seedSpec(t, def);
    installClaude();

    const id = await generate(t, specDefault);

    const draft = await t.run((ctx) => ctx.db.get(id));
    expect(draft).toMatchObject({ specId: specDefault, spaceId: def });
    expect(draft?.processJson).not.toContain("Ledger");
    // B's build values (the environment its process was written for) must not reach the Default draft either.
    for (const value of Object.values(ENVIRONMENT)) expect(draft?.processJson).not.toContain(value);
    const messages = fake?.calls[0]?.params.messages ?? [];
    const prompt = String(messages[0]?.content ?? "");
    expect(prompt).not.toContain("Stock levels");
    expect(prompt).not.toContain("Ledger");
    expect(prompt).not.toContain("Calculate invoice");
    expect(prompt).not.toContain("Ledger.Token");
  });

  it("the inventory is per space: B's env refs and subprocesses are not listed in Default", async () => {
    const t = newTest();
    const { byName } = await readySpaces(t, ["B"]);
    await seedProcess(t, byName.B, LEDGER, ledgerProcess());

    expect(await asUser(t).query(api.processDrafts.inventory, {})).toEqual({ envRefs: [], subprocesses: [] });
    await useSpace(t, USER, byName.B);
    expect(await asUser(t).query(api.processDrafts.inventory, {})).toEqual({
      envRefs: ["#env.Ledger.Token"],
      subprocesses: [{ name: "Calculate invoice", uniqueIdentifier: CALC }],
    });
  });

  it("templates for a Default spec are not taken from a caller of the subprocess in B", async () => {
    const t = newTest();
    const { def, byName } = await readySpaces(t, ["B"]);
    await seedProcess(t, byName.B, LEDGER, ledgerProcess());
    const base = ["/api/v1/sample"];

    // B's process serves the same route and carries the same build values: Default must not see either.
    const inDefault = await t.query(internal.processDrafts.templatesFor, { subprocessIds: [CALC], basePaths: base, spaceId: def });
    expect(inDefault).toEqual({ templates: { httpTask: null, subprocessCalls: {} }, target: null });
    const inB = await t.query(internal.processDrafts.templatesFor, { subprocessIds: [CALC], basePaths: base, spaceId: byName.B });
    expect(inB.target).toEqual(ENVIRONMENT);
    expect(Object.keys(inB.templates.subprocessCalls)).toEqual([CALC]);
  });

  it("a port from a Default spec copies the Default archived process, not a same-named one in B", async () => {
    const t = newTest();
    const { def, byName } = await readySpaces(t, ["B"]);
    const specDefault = await seedSpec(t, def);
    const base = referenceProcesses().find((process) => process.routes.length > 0)!;
    const expression = portOutline(JSON.parse(base.processJson)).find((item) => item.type === "Expression")!;
    // The same name in B, with a marker on the expression element only B has. B's copy is written first, so a
    // lookup that ignores spaces would find it first.
    const inB = JSON.parse(base.processJson) as { elementParameters: Array<{ id: string; name: string }> };
    inB.elementParameters.find((element) => element.id === expression.id)!.name = "Space B expression";
    await seedProcess(t, byName.B, base.name, JSON.stringify(inB));
    await seedProcess(t, def, base.name, base.processJson);
    installClaude({
      json: {
        name: "Get item",
        description: "Ported.",
        edits: [{ elementId: expression.id, field: "expression", parameterName: null, value: 'new JObject { ["id"] = 1 }', reason: "Map the id." }],
      },
    });

    const id = await asUser(t).action(api.processDrafts.port, {
      specId: specDefault,
      method: "GET",
      path: "/items/{id}",
      baseName: base.name,
    });

    const draft = await t.run((ctx) => ctx.db.get(id));
    expect(draft).toMatchObject({ specId: specDefault, spaceId: def, basedOn: base.name });
    expect(draft?.changes).toHaveLength(1);
    expect(draft?.processJson).not.toContain("Space B expression");
  });

  it("a port from a Default spec refuses an archived process that exists only in B", async () => {
    const t = newTest();
    const { def, byName } = await readySpaces(t, ["B"]);
    const specDefault = await seedSpec(t, def);
    await seedProcess(t, byName.B, LEDGER, ledgerProcess());
    installClaude();

    await expect(
      asUser(t).action(api.processDrafts.port, { specId: specDefault, method: "GET", path: "/items/{id}", baseName: LEDGER }),
    ).rejects.toThrow("Archived process not found");
  });
});
