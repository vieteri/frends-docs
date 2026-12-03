import { convexTest } from "convex-test";
import { afterEach, describe, expect, it, vi } from "vitest";
import { api, internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import schema from "./schema";
import { modules } from "./test.setup";
import type { EndpointMethod } from "./lib/apiTypes";
import { installFakeClaude, type FakeReply } from "./lib/claude.fake";
import { parseProcessInput } from "./lib/frendsPrompt";
import { writeGraphForDocument } from "./lib/graph";
import { extractGraph } from "./lib/graphExtract";
import { buildBundle } from "./lib/frendsBundle";
import { validateFrendsBundle } from "./lib/frendsValidate";
import { parseFrendsUpload } from "./lib/frendsBundle";
import { referenceBundle } from "./lib/frendsReferenceFixture";
import { portOutline } from "./lib/processPort";

const newTest = () => convexTest(schema, modules);
type Test = ReturnType<typeof newTest>;

const OWNER = "user1";
const OTHER = "user2";
const asUser = (t: Test, userId: string = OWNER) => t.withIdentity({ subject: `${userId}|session1` });

/** Synthetic spec: GET /items/{id} with a 200 example, POST /items/{id} answering 201. */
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
      post: {
        summary: "Create an item",
        responses: {
          "201": { description: "Created", content: { "application/json": { schema: { type: "object", example: { id: 2 } } } } },
        },
      },
    },
  },
};

/** The model's proposal: a name, a description and three steps. */
const PROPOSAL = {
  name: "Get item",
  description: "Reads one item from the backend.",
  steps: [
    { name: "Validate item id", description: "Check the id is a number." },
    { name: "Read item from backend", description: "Call the item service." },
    { name: "Map response", description: "Return the item as JSON." },
  ],
};

/** Archived document chunks that match the keywords "item", "items" and "returns" of GET /items/{id}. */
const SEARCH_TEXT = "item items returns";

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

async function seedSpec(t: Test, userId: string = OWNER): Promise<Id<"specs">> {
  return t.run((ctx) =>
    ctx.db.insert("specs", {
      userId,
      specName: "Sample API",
      fullSpec: JSON.stringify(SPEC),
      updatedAt: Date.now(),
      indexStatus: "indexed",
    }),
  );
}

/** One shared document with one chunk, findable by the draft's keywords. */
async function seedArchivedIntegration(t: Test, name: string, summary: string) {
  await t.run(async (ctx) => {
    const docId = await ctx.db.insert("documents", {
      name,
      description: "",
      bpmn: "",
      document: `# ${name}\n\nDokumentti.`,
      rank: 5,
      updatedAt: Date.now(),
      updatedBy: "seed",
      indexStatus: "indexed",
    });
    await ctx.db.insert("chunks", {
      sourceType: "document",
      sourceId: docId,
      sourceName: name,
      visibility: "shared",
      ordinal: 0,
      heading: "Yleiskuvaus",
      text: `${name} ${SEARCH_TEXT}.`,
      summary,
      keywords: ["item"],
      searchText: `${SEARCH_TEXT} ${name}`,
    });
  });
}

function generateGetItem(t: Test, specId: Id<"specs">, method: EndpointMethod = "GET", path = "/items/{id}") {
  return asUser(t).action(api.processDrafts.generate, { specId, method, path });
}

async function draftsIn(t: Test): Promise<Doc<"processDrafts">[]> {
  return t.run((ctx) => ctx.db.query("processDrafts").collect());
}

describe("enabled", () => {
  it("is true unless PROCESS_DRAFTS is off", async () => {
    const t = newTest();
    vi.stubEnv("PROCESS_DRAFTS", "on");
    expect(await t.query(api.processDrafts.enabled, {})).toBe(true);
  });

  it("is false with PROCESS_DRAFTS=off", async () => {
    const t = newTest();
    vi.stubEnv("PROCESS_DRAFTS", "off");
    expect(await t.query(api.processDrafts.enabled, {})).toBe(false);
  });
});

describe("generate", () => {
  it("stores a draft from Claude's proposal under the endpoint and sends one draft call", async () => {
    const t = newTest();
    const specId = await seedSpec(t);
    installClaude();

    const id = await generateGetItem(t, specId);

    const draft = await t.run((ctx) => ctx.db.get(id));
    expect(draft).toMatchObject({
      userId: OWNER,
      specId,
      method: "GET",
      path: "/items/{id}",
      name: "Get item",
      description: "Reads one item from the backend.",
      steps: PROPOSAL.steps,
    });
    expect(typeof draft?.createdAt).toBe("number");
    expect(await t.run((ctx) => ctx.db.query("documents").collect())).toEqual([]);
    expect(fake?.calls).toHaveLength(1);
    expect(fake?.calls[0]?.params.max_tokens).toBe(4000);
    // The fake never sees `kind`, so the usage row carries it.
    const usage = await t.run((ctx) => ctx.db.query("usage").collect());
    expect(usage.map((row) => [row.userId, row.kind])).toEqual([[OWNER, "draft"]]);
  });

  it("stores a process JSON that routes the endpoint and parses as a process", async () => {
    const t = newTest();
    const specId = await seedSpec(t);
    installClaude();

    const id = await generateGetItem(t, specId);
    const stored = await t.run((ctx) => ctx.db.get(id));
    const json = stored?.processJson ?? "";

    expect(JSON.parse(json)).toMatchObject({ name: "Get item", description: "Reads one item from the backend." });
    const graph = extractGraph(json);
    expect(graph.ok).toBe(true);
    if (graph.ok) {
      expect(graph.edges.filter((edge) => edge.rel === "EXPOSES").map((edge) => edge.toKey)).toEqual([
        "ep:GET /api/v1/sample/items/{id}",
      ]);
    }
    expect(parseProcessInput(json).data).not.toBeNull();
  });

  it("sends the operation and up to three distinct similar integrations to Claude", async () => {
    const t = newTest();
    const specId = await seedSpec(t);
    for (const name of ["Inventory sync", "Order lookup", "Stock levels", "Price list"]) {
      await seedArchivedIntegration(t, name, `${name} summary.`);
    }
    installClaude();

    await generateGetItem(t, specId);

    const messages = fake?.calls[0]?.params.messages ?? [];
    const content = String(messages[0]?.content ?? "");
    expect(content).toContain("Method: GET");
    expect(content).toContain("Route: /api/v1/sample/items/{id}");
    expect(content).toContain("Summary: Get an item");
    expect(content).toContain('"responses"');
    const listed = ["Inventory sync", "Order lookup", "Stock levels", "Price list"].filter((name) =>
      content.includes(`- ${name}: ${name} summary.`),
    );
    expect(listed).toHaveLength(3);
  });

  it("stores nothing and sends no Claude call when another user owns the spec", async () => {
    const t = newTest();
    const specId = await seedSpec(t, OTHER);
    installClaude();

    await expect(generateGetItem(t, specId)).rejects.toThrow("Spec not found");
    expect(fake?.calls).toHaveLength(0);
    expect(await draftsIn(t)).toEqual([]);
  });

  it("refuses an endpoint that is not in the spec", async () => {
    const t = newTest();
    const specId = await seedSpec(t);
    installClaude();

    await expect(generateGetItem(t, specId, "DELETE")).rejects.toThrow("Endpoint not found in the spec");
    expect(fake?.calls).toHaveLength(0);
    expect(await draftsIn(t)).toEqual([]);
  });

  it("refuses to run when PROCESS_DRAFTS is off and makes no Claude call", async () => {
    const t = newTest();
    const specId = await seedSpec(t);
    vi.stubEnv("PROCESS_DRAFTS", "off");
    installClaude();

    await expect(generateGetItem(t, specId)).rejects.toThrow("Draft processes are turned off");
    expect(fake?.calls).toHaveLength(0);
    expect(await draftsIn(t)).toEqual([]);
  });

  it("stores nothing when Claude throws", async () => {
    const t = newTest();
    const specId = await seedSpec(t);
    fake = installFakeClaude(() => {
      throw new Error("Claude is unavailable");
    });

    await expect(generateGetItem(t, specId)).rejects.toThrow("Claude is unavailable");
    expect(await draftsIn(t)).toEqual([]);
  });

  it.each([
    ["text that is not JSON", { text: "Here is a draft: not JSON" }],
    ["JSON without steps", { json: { name: "Get item", description: "x" } }],
  ])("refuses an unreadable reply (%s) and stores nothing", async (_label, reply) => {
    const t = newTest();
    const specId = await seedSpec(t);
    installClaude(reply);

    await expect(generateGetItem(t, specId)).rejects.toThrow("Claude returned an unreadable draft");
    expect(await draftsIn(t)).toEqual([]);
  });

  it("falls back to METHOD path for a blank name, drops blank steps and keeps eight", async () => {
    const t = newTest();
    const specId = await seedSpec(t);
    const steps = [
      { name: "   ", description: "No name, dropped." },
      { name: " Check input ", description: "   " },
      ...Array.from({ length: 9 }, (_, index) => ({ name: `Step ${index + 1}`, description: "Does a step." })),
    ];
    installClaude({ json: { name: "   ", description: " Reads an item. ", steps } });

    const id = await generateGetItem(t, specId);

    const draft = await t.run((ctx) => ctx.db.get(id));
    expect(draft?.name).toBe("GET /items/{id}");
    expect(draft?.description).toBe("Reads an item.");
    expect(draft?.steps.map((step) => step.name)).toEqual([
      "Check input",
      "Step 1",
      "Step 2",
      "Step 3",
      "Step 4",
      "Step 5",
      "Step 6",
      "Step 7",
    ]);
    expect(draft?.steps[0]?.description).toBe("");
  });
});

const CALC = "aaaaaaaa-0000-4000-8000-000000000001";
const ACCOUNT = "bbbbbbbb-0000-4000-8000-000000000002";
const HTTP_TYPE = "/ProcessTask/11111111-2222-4333-8444-555555555555/v4";

/**
 * A synthetic archived process: an HTTP task on `url` with secret-looking values, a call of CALC and a
 * call of ACCOUNT. Its `#env` refs are the ones in `url` only.
 */
/** The Frends environment of the synthetic archive (T080). */
const ENVIRONMENT = { frendsVersion: "9.9.9.1", processExecutionVersion: "9.1.0", targetFramework: "net-sample" };
const HTTP_LINK = {
  id: "11111111-2222-4333-8444-555555555555",
  packageId: "Sample.Http",
  packageVersion: "1.0.0",
  name: "Sample.Http.Request(Input, Options)",
  frameworkIdentifier: ".NETFramework",
};

function archivedExport(
  url = "{{#env.Sample.BaseUrl}}/archive/items",
  name = "Archived integration",
  environment: Record<string, unknown> = ENVIRONMENT,
): string {
  return JSON.stringify({
    name,
    uniqueIdentifier: "cccccccc-0000-4000-8000-000000000003",
    ...environment,
    linkedTasks: [HTTP_LINK],
    linkedSubprocesses: [
      { name: "Calculate invoice", uniqueIdentifier: CALC, manualTriggersJson: "[]" },
      { name: "Account lookup", uniqueIdentifier: ACCOUNT, manualTriggersJson: "[]" },
    ],
    elementParameters: [
      {
        id: "t1",
        type: "Task",
        name: "Read archive",
        selectedTypeId: HTTP_TYPE,
        parameters: {
          input: {
            Url: { mode: "text", value: url },
            Method: { mode: "select", value: "GET" },
            Message: { mode: "csharp", value: "secret body" },
            Headers: [],
          },
          options: {
            ConnectionTimeoutSeconds: { mode: "text", value: "30" },
            Password: { mode: "text", value: "p@ss" },
          },
        },
      },
      { id: "c1", type: "CallActivity", name: "Calculate invoice", selectedTypeId: CALC, parameters: { amount: { mode: "text", value: "1200" } } },
      { id: "c2", type: "CallActivity", name: "Account lookup", selectedTypeId: ACCOUNT, parameters: {} },
    ],
  });
}

/** Stores an archived document and its graph edges, as an import does. */
async function seedArchive(t: Test, name: string, bpmn: string): Promise<Id<"documents">> {
  return t.run(async (ctx) => {
    const id = await ctx.db.insert("documents", {
      name,
      description: "",
      bpmn,
      document: `# ${name}`,
      rank: 5,
      updatedAt: Date.now(),
      updatedBy: "seed",
      indexStatus: "indexed",
    });
    await writeGraphForDocument(ctx, id, bpmn);
    return id;
  });
}

/** The model's plan for a described process: an HTTP call, a subprocess and a mapping. */
const DESCRIBED_PLAN = {
  name: "Get item",
  description: "Reads one item through the archive service.",
  steps: [
    {
      name: "Read archive item",
      description: "Call the archive service.",
      kind: "http",
      method: "get",
      url: "#env.Sample.BaseUrl/archive/items",
      subprocess: null,
      mappings: [],
      envRefs: [],
    },
    {
      name: "Calculate invoice",
      description: "Run the invoice subprocess.",
      kind: "subprocess",
      method: null,
      url: null,
      subprocess: "calculate INVOICE",
      mappings: [],
      envRefs: [],
    },
    {
      name: "Map fields",
      description: "Map the loan fields.",
      kind: "mapping",
      method: null,
      url: null,
      subprocess: null,
      mappings: [
        { from: "loanId", to: "id" },
        { from: "balance.amount", to: "balance" },
      ],
      envRefs: [],
    },
  ],
};

const DESCRIPTION = "Read the item from #env.Sample.BaseUrl, call Calculate invoice, then map loanId to id.";

function generateDescribed(t: Test, specId: Id<"specs">, instructions?: string) {
  const args = { specId, method: "GET" as const, path: "/items/{id}" };
  return asUser(t).action(api.processDrafts.generate, instructions === undefined ? args : { ...args, instructions });
}

describe("inventory", () => {
  it("lists the archive's env refs and subprocesses, each once, subprocesses sorted by name", async () => {
    const t = newTest();
    await seedArchive(t, "Archived integration", archivedExport());
    await seedArchive(t, "Second integration", archivedExport());

    expect(await asUser(t).query(api.processDrafts.inventory, {})).toEqual({
      envRefs: ["#env.Sample.BaseUrl"],
      subprocesses: [
        { name: "Account lookup", uniqueIdentifier: ACCOUNT },
        { name: "Calculate invoice", uniqueIdentifier: CALC },
      ],
    });
  });

  it("sorts the env refs", async () => {
    const t = newTest();
    await seedArchive(t, "Archived integration", archivedExport());
    await seedArchive(t, "Auth integration", archivedExport("{{#env.Sample.AuthUrl}}/token", "Auth integration"));

    const { envRefs } = await asUser(t).query(api.processDrafts.inventory, {});

    expect(envRefs).toEqual(["#env.Sample.AuthUrl", "#env.Sample.BaseUrl"]);
  });

  it("is empty for an archive without graph edges", async () => {
    const t = newTest();

    expect(await asUser(t).query(api.processDrafts.inventory, {})).toEqual({ envRefs: [], subprocesses: [] });
  });

  it("requires sign-in", async () => {
    const t = newTest();

    await expect(t.query(api.processDrafts.inventory, {})).rejects.toThrow("Not signed in");
  });
});

describe("templatesFor (S6, T080)", () => {
  const BASE = ["/api/v1/sample"];

  it("returns a cleared HTTP task and cleared subprocess calls with their links, and the environment as target", async () => {
    const t = newTest();
    await seedArchive(t, "Archived integration", archivedExport());

    const { templates, target } = await t.query(internal.processDrafts.templatesFor, { spaceId: null,
      subprocessIds: [CALC.toUpperCase()],
      basePaths: BASE,
    });

    const json = JSON.stringify(templates);
    for (const leaked of ["{{#env.Sample.BaseUrl}}", "archive/items", "secret body", "p@ss", "1200"]) {
      expect(json).not.toContain(leaked);
    }
    expect(target).toEqual(ENVIRONMENT);
    expect(templates.httpTask?.element).toMatchObject({
      selectedTypeId: HTTP_TYPE,
      parameters: { input: { Url: { mode: "text", value: "" } }, options: { ConnectionTimeoutSeconds: { value: "30" } } },
    });
    expect(templates.httpTask?.linkedTask).toEqual(HTTP_LINK);
    expect(Object.keys(templates.subprocessCalls)).toEqual([CALC]);
    expect(templates.subprocessCalls[CALC]?.element).toMatchObject({
      selectedTypeId: CALC,
      parameters: { amount: { mode: "text", value: "" } },
    });
    expect(templates.subprocessCalls[CALC]?.linkedSubprocess).toEqual({
      name: "Calculate invoice",
      uniqueIdentifier: CALC,
      manualTriggersJson: "[]",
    });
  });

  it("copies templates from the processes connected through the subprocess even without build values (T084)", async () => {
    const t = newTest();
    await seedArchive(t, "Old import", archivedExport(undefined, "Old import", {}));

    const { templates, target } = await t.query(internal.processDrafts.templatesFor, { spaceId: null, subprocessIds: [CALC], basePaths: BASE });

    expect(target).toBeNull();
    expect(templates.subprocessCalls[CALC]?.element).toMatchObject({ selectedTypeId: CALC });
    expect(templates.httpTask?.element).toMatchObject({ selectedTypeId: HTTP_TYPE });
  });

  it("gives no templates when nothing in the archive is connected and no environment is known", async () => {
    const t = newTest();
    await seedArchive(t, "Old import", archivedExport(undefined, "Old import", {}));

    expect(await t.query(internal.processDrafts.templatesFor, { spaceId: null, subprocessIds: [], basePaths: BASE })).toEqual({
      templates: { httpTask: null, subprocessCalls: {} },
      target: null,
    });
  });

  it("copies templates only from processes of the target environment", async () => {
    const t = newTest();
    await seedArchive(t, "Same environment", archivedExport());
    await seedArchive(t, "Same environment 2", archivedExport(undefined, "Same environment 2"));
    await seedArchive(
      t,
      "Other environment",
      archivedExport(undefined, "Other environment", { frendsVersion: "1.0.0.0", processExecutionVersion: "1.0.0", targetFramework: "net-other" }),
    );

    const { target } = await t.query(internal.processDrafts.templatesFor, { spaceId: null, subprocessIds: [], basePaths: BASE });

    expect(target).toEqual(ENVIRONMENT);
  });

  it("skips a subprocess with no call in its source document", async () => {
    const t = newTest();
    await seedArchive(t, "Archived integration", archivedExport());

    const { templates } = await t.query(internal.processDrafts.templatesFor, { spaceId: null,
      subprocessIds: ["dddddddd-0000-4000-8000-000000000004"],
      basePaths: BASE,
    });

    expect(templates.subprocessCalls).toEqual({});
  });
});

describe("generate: target environment and export check (T080, T082)", () => {
  const httpStepOf = (draft: { steps: Array<{ kind?: string; note?: string }> } | null) =>
    draft?.steps.find((step) => step.kind === "http");

  it("stores a draft whose download validates with no errors when the archive has its environment and packages", async () => {
    const t = newTest();
    const specId = await seedSpec(t);
    await seedArchive(t, "Archived integration", archivedExport());
    installClaude({ json: DESCRIBED_PLAN });

    const draft = await t.run(async (ctx) => ctx.db.get(await generateDescribed(t, specId, DESCRIPTION)));
    const check = validateFrendsBundle(buildBundle([draft!.processJson]));

    expect(check.issues.filter((issue) => issue.severity === "error")).toEqual([]);
    expect(httpStepOf(draft)?.note).toBeUndefined();
  });

  it("notes an HTTP step whose task package the archive does not list, and the check reports it", async () => {
    const t = newTest();
    const specId = await seedSpec(t);
    const exported = JSON.parse(archivedExport());
    delete exported.linkedTasks;
    await seedArchive(t, "Archived integration", JSON.stringify(exported));
    installClaude({ json: DESCRIBED_PLAN });

    const draft = await t.run(async (ctx) => ctx.db.get(await generateDescribed(t, specId, DESCRIPTION)));

    expect(httpStepOf(draft)?.note).toContain("did not list its task package");
    expect(validateFrendsBundle(buildBundle([draft!.processJson])).issues.map((issue) => issue.code)).toContain("linked_task_missing");
  });

  it("keeps HTTP steps as placeholders with a note when nothing connected has an HTTP task and no environment is known", async () => {
    const t = newTest();
    const specId = await seedSpec(t);
    const exported = JSON.parse(archivedExport(undefined, undefined, {}));
    exported.elementParameters = exported.elementParameters.filter((element: { type: string }) => element.type !== "Task");
    await seedArchive(t, "Archived integration", JSON.stringify(exported));
    installClaude({ json: DESCRIBED_PLAN });

    const draft = await t.run(async (ctx) => ctx.db.get(await generateDescribed(t, specId, DESCRIPTION)));
    const elements = (JSON.parse(draft!.processJson) as { elementParameters: Array<{ type: string }> }).elementParameters;

    expect(httpStepOf(draft)?.note).toContain("No HTTP task from your Frends environment");
    expect(elements.some((element) => element.type === "Task")).toBe(false);
    expect(JSON.parse(draft!.processJson).targetFramework).toBeNull();
  });
});

describe("exportsForSpec (T084)", () => {
  it("re-resolves an older draft's links from the archive at download time", async () => {
    const t = newTest();
    const specId = await seedSpec(t);
    await seedArchive(t, "Archived integration", archivedExport());
    const old = {
      name: "Old draft",
      uniqueIdentifier: "eeeeeeee-0000-4000-8000-000000000001",
      linkedTasks: [],
      linkedSubprocesses: [],
      targetFramework: null,
      elementParameters: [
        { id: "A1", type: "Task", name: "Call", selectedTypeId: HTTP_TYPE, parameters: {} },
        { id: "A2", type: "CallActivity", name: "Calc", selectedTypeId: CALC, parameters: {} },
      ],
    };
    await t.run((ctx) =>
      ctx.db.insert("processDrafts", {
        userId: OWNER,
        specId,
        method: "GET",
        path: "/items/{id}",
        name: "Old draft",
        description: "",
        steps: [],
        processJson: JSON.stringify(old),
        createdAt: 1,
      }),
    );

    const [entry] = await asUser(t).query(api.processDrafts.exportsForSpec, { specId });
    const single = JSON.parse(entry!.processJson);

    expect(single.linkedTasks).toEqual([HTTP_LINK]);
    expect(single.linkedSubprocesses).toEqual([{ name: "Calculate invoice", uniqueIdentifier: CALC, manualTriggersJson: "[]" }]);
    expect(single.targetFramework).toBe(ENVIRONMENT.targetFramework);
  });

  it("rebuilds a YAML OpenAPI document of an older draft as the JSON Frends expects (T091)", async () => {
    const t = newTest();
    const specId = await seedSpec(t);
    const old = {
      name: "Old draft",
      uniqueIdentifier: "eeeeeeee-0000-4000-8000-000000000002",
      elementParameters: [
        {
          id: "StartEvent_DRAFT",
          type: "Start",
          selectedTypeId: "HttpApiTrigger",
          parameters: { routeTemplate: "api/v1/sample/items/{id}", httpMethod: "GET", basePath: "/api/v1/sample", openApiDocument: "openapi: 3.0.1\npaths: {}\n" },
        },
      ],
    };
    await t.run((ctx) =>
      ctx.db.insert("processDrafts", {
        userId: OWNER,
        specId,
        method: "GET",
        path: "/items/{id}",
        name: "Old draft",
        description: "",
        steps: [],
        processJson: JSON.stringify(old),
        createdAt: 2,
      }),
    );

    const [entry] = await asUser(t).query(api.processDrafts.exportsForSpec, { specId });
    const document = JSON.parse(JSON.parse(entry!.processJson).elementParameters[0].parameters.openApiDocument);

    expect(Object.keys(document.paths)).toEqual(["/items/{id}"]);
    expect(document.servers).toEqual(SPEC.servers);
  });

  it("returns nothing for another user's spec", async () => {
    const t = newTest();
    const specId = await seedSpec(t);
    expect(await t.withIdentity({ subject: "someone-else|s" }).query(api.processDrafts.exportsForSpec, { specId })).toEqual([]);
  });
});

describe("generate with a description", () => {
  it("stores the typed steps, the description, and sends it with the archive names to Claude", async () => {
    const t = newTest();
    const specId = await seedSpec(t);
    await seedArchive(t, "Archived integration", archivedExport());
    installClaude({ json: DESCRIBED_PLAN });

    const id = await generateDescribed(t, specId, `  ${DESCRIPTION}  `);

    const draft = await t.run((ctx) => ctx.db.get(id));
    expect(draft?.instructions).toBe(DESCRIPTION);
    expect(draft?.steps).toEqual([
      {
        name: "Read archive item",
        description: "Call the archive service.",
        kind: "http",
        http: { method: "GET", url: "{{#env.Sample.BaseUrl}}/archive/items" },
        envRefs: ["#env.Sample.BaseUrl"],
      },
      {
        name: "Calculate invoice",
        description: "Run the invoice subprocess.",
        kind: "subprocess",
        subprocess: { name: "Calculate invoice", uniqueIdentifier: CALC },
      },
      {
        name: "Map fields",
        description: "Map the loan fields.",
        kind: "mapping",
        mappings: [
          { from: "loanId", to: "id" },
          { from: "balance.amount", to: "balance" },
        ],
      },
    ]);
    expect(JSON.parse(draft?.processJson ?? "null")).toMatchObject({ name: "Get item" });

    // Integration with the skeleton (T064): real elements from the archive templates.
    const elements = (JSON.parse(draft!.processJson) as { elementParameters: Array<Record<string, unknown>> }).elementParameters;
    const task = elements.find((e) => e.type === "Task") as { selectedTypeId: string; parameters: { input: Record<string, unknown> } };
    expect(task.selectedTypeId).toBe(HTTP_TYPE);
    expect(task.parameters.input.Url).toEqual({ mode: "text", value: "{{#env.Sample.BaseUrl}}/archive/items" });
    expect(task.parameters.input.Method).toEqual({ mode: "select", value: "GET" });
    expect(elements.find((e) => e.type === "CallActivity")?.selectedTypeId).toBe(CALC);
    const graph = extractGraph(draft!.processJson);
    expect(graph.ok && graph.edges.map((e) => `${e.rel} ${e.toKey}`)).toEqual(
      expect.arrayContaining(["USES_ENV env:Sample.BaseUrl", `CALLS_SUBPROCESS process:${CALC}`]),
    );

    expect(fake?.calls).toHaveLength(1);
    const content = String(fake?.calls[0]?.params.messages[0]?.content ?? "");
    expect(content.startsWith(`User's description:\n${DESCRIPTION}\n`)).toBe(true);
    expect(content).toContain("Environment variables in the archive: #env.Sample.BaseUrl");
    expect(content).toContain("Subprocesses in the archive: Account lookup, Calculate invoice");
  });

  it("keeps an unknown subprocess as a step with a note and a new env var as new", async () => {
    const t = newTest();
    const specId = await seedSpec(t);
    await seedArchive(t, "Archived integration", archivedExport());
    installClaude({
      json: {
        name: "Get item",
        description: "Reads an item.",
        steps: [
          { name: "Call mystery", description: "Calls.", kind: "subprocess", method: null, url: null, subprocess: "Mystery calc", mappings: [], envRefs: [] },
          { name: "Read new var", description: "Reads #env.Sample.NewVar.", kind: "step", method: null, url: null, subprocess: null, mappings: [], envRefs: [] },
        ],
      },
    });

    const id = await generateDescribed(t, specId, "Call Mystery calc and read #env.Sample.NewVar.");

    const draft = await t.run((ctx) => ctx.db.get(id));
    expect(draft?.steps).toEqual([
      {
        name: "Call mystery",
        description: "Calls.",
        kind: "step",
        note: "Subprocess not found in the archive: Mystery calc",
      },
      {
        name: "Read new var",
        description: "Reads #env.Sample.NewVar.",
        kind: "step",
        envRefs: ["#env.Sample.NewVar"],
        note: "New environment variable: #env.Sample.NewVar",
      },
    ]);
  });

  it("sends Claude the strict plan schema: every step field required and no defaults", async () => {
    const t = newTest();
    const specId = await seedSpec(t);
    installClaude();

    await generateDescribed(t, specId);

    const outputConfig = fake?.calls[0]?.params.output_config;
    expect(JSON.stringify(outputConfig)).not.toContain("default");
    const schema = outputConfig?.format?.schema as unknown as { properties: { steps: { items: { required: string[] } } } };
    expect([...schema.properties.steps.items.required].sort()).toEqual([
      "code",
      "description",
      "envRefs",
      "kind",
      "mappings",
      "method",
      "name",
      "subprocess",
      "url",
    ]);
  });

  it("accepts a description of exactly 4000 characters after trimming", async () => {
    const t = newTest();
    const specId = await seedSpec(t);
    installClaude();
    const text = "x".repeat(4000);

    const id = await generateDescribed(t, specId, `  ${text}  `);

    expect((await t.run((ctx) => ctx.db.get(id)))?.instructions).toBe(text);
  });

  it("refuses a description over 4000 characters before any Claude call and stores nothing", async () => {
    const t = newTest();
    const specId = await seedSpec(t);
    installClaude();

    await expect(generateDescribed(t, specId, "x".repeat(4001))).rejects.toThrow(
      "Description must be at most 4000 characters",
    );
    expect(fake?.calls).toHaveLength(0);
    expect(await draftsIn(t)).toEqual([]);
  });

  it.each([
    ["no description", undefined],
    ["a blank description", "   "],
  ])("with %s, stores no instructions and sends no description block", async (_label, instructions) => {
    const t = newTest();
    const specId = await seedSpec(t);
    installClaude();

    const id = await generateDescribed(t, specId, instructions);

    const draft = await t.run((ctx) => ctx.db.get(id));
    expect(draft).not.toHaveProperty("instructions");
    expect(draft?.steps).toEqual(PROPOSAL.steps.map((step) => ({ ...step, kind: "step" })));
    const content = String(fake?.calls[0]?.params.messages[0]?.content ?? "");
    expect(content).not.toContain("User's description");
    expect(content).toContain("Environment variables in the archive: (none)");
  });
});

describe("get, listForSpec and remove", () => {
  /** Inserts a draft row directly so the createdAt order is under the test's control. */
  async function seedDraft(t: Test, userId: string, specId: Id<"specs">, name: string, createdAt: number) {
    return t.run((ctx) =>
      ctx.db.insert("processDrafts", {
        userId,
        specId,
        method: "GET",
        path: "/items/{id}",
        name,
        description: "",
        steps: [],
        processJson: "{}",
        createdAt,
      }),
    );
  }

  it("get returns the caller's own draft, null for someone else's, and requires sign-in", async () => {
    const t = newTest();
    const specId = await seedSpec(t);
    const own = await seedDraft(t, OWNER, specId, "Own", 1);
    const theirs = await seedDraft(t, OTHER, specId, "Theirs", 2);

    expect(await asUser(t).query(api.processDrafts.get, { id: own })).toMatchObject({ name: "Own" });
    expect(await asUser(t).query(api.processDrafts.get, { id: theirs })).toBeNull();
    await expect(t.query(api.processDrafts.get, { id: own })).rejects.toThrow("Not signed in");
  });

  it("listForSpec returns only the caller's drafts for the spec, newest first", async () => {
    const t = newTest();
    const specId = await seedSpec(t);
    const otherSpecId = await seedSpec(t);
    const older = await seedDraft(t, OWNER, specId, "Older", 1000);
    const newer = await seedDraft(t, OWNER, specId, "Newer", 2000);
    await seedDraft(t, OTHER, specId, "Someone else's", 3000);
    await seedDraft(t, OWNER, otherSpecId, "Another spec", 4000);

    const listed = await asUser(t).query(api.processDrafts.listForSpec, { specId });

    expect(listed.map((draft) => draft._id)).toEqual([newer, older]);
  });

  it("remove deletes the caller's own draft", async () => {
    const t = newTest();
    const specId = await seedSpec(t);
    const own = await seedDraft(t, OWNER, specId, "Own", 1);

    await asUser(t).mutation(api.processDrafts.remove, { id: own });

    expect(await t.run((ctx) => ctx.db.get(own))).toBeNull();
  });

  it("remove refuses someone else's draft and keeps it", async () => {
    const t = newTest();
    const specId = await seedSpec(t);
    const theirs = await seedDraft(t, OTHER, specId, "Theirs", 1);

    await expect(asUser(t).mutation(api.processDrafts.remove, { id: theirs })).rejects.toThrow("Draft not found");
    expect(await t.run((ctx) => ctx.db.get(theirs))).toMatchObject({ name: "Theirs" });
  });
});

describe("port (T087, SPEC-port-process)", () => {
  /** The genuine-like reference fixture's processes as the archive stores them. */
  function referenceProcesses() {
    const parsed = parseFrendsUpload(JSON.stringify(referenceBundle()));
    if (!parsed.ok) throw new Error(parsed.reason);
    return parsed.processes;
  }

  it("copies the archived process for the endpoint, applies allowed edits, lists rejected ones, and validates", async () => {
    const t = newTest();
    const specId = await seedSpec(t);
    const base = referenceProcesses().find((process) => process.routes.length > 0)!;
    await seedArchive(t, base.name, base.processJson);
    const expression = portOutline(JSON.parse(base.processJson)).find((item) => item.type === "Expression")!;
    installClaude({
      json: {
        name: "Get item",
        description: "Ported.",
        edits: [
          { elementId: expression.id, field: "expression", parameterName: null, value: 'new JObject { ["id"] = #trigger.data.path.id }', reason: "Map the item id." },
          { elementId: "no-such-element", field: "name", parameterName: null, value: "x", reason: "Bad id." },
        ],
      },
    });

    const id = await asUser(t).action(api.processDrafts.port, {
      specId,
      method: "GET",
      path: "/items/{id}",
      baseName: base.name,
      instructions: "Port it and map the id.",
    });
    const draft = await t.run((ctx) => ctx.db.get(id));

    expect(draft).toMatchObject({ basedOn: base.name, name: "Get item", instructions: "Port it and map the id." });
    expect(draft!.changes).toEqual([
      { elementName: expect.any(String), field: "expression", reason: "Map the item id." },
      { elementName: "no-such-element", field: "name (not applied)", reason: expect.any(String) },
    ]);
    const single = JSON.parse(draft!.processJson);
    const start = single.elementParameters.find((element: { type: string }) => element.type === "Start");
    expect(start.parameters).toMatchObject({ routeTemplate: "api/v1/sample/items/{id}", httpMethod: "GET" });
    expect(single.uniqueIdentifier).not.toBe(JSON.parse(base.processJson).uniqueIdentifier);
    const check = validateFrendsBundle(buildBundle([draft!.processJson]));
    expect(check.issues.filter((issue) => issue.severity === "error")).toEqual([]);
  });

  it("refuses an unknown archived process", async () => {
    const t = newTest();
    const specId = await seedSpec(t);
    installClaude();
    await expect(
      asUser(t).action(api.processDrafts.port, { specId, method: "GET", path: "/items/{id}", baseName: "Nope" }),
    ).rejects.toThrow("Archived process not found");
  });
});
