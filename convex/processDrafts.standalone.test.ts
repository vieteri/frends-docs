import { convexTest } from "convex-test";
import type { FunctionArgs } from "convex/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { api, internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import schema from "./schema";
import { modules } from "./test.setup";
import { installFakeClaude, type FakeReply } from "./lib/claude.fake";
import { NO_ENDPOINT } from "./lib/apiTypes";
import { buildBundle } from "./lib/frendsBundle";
import { validateFrendsBundle } from "./lib/frendsValidate";
import { writeGraphForDocument } from "./lib/graph";
import { buildDraftExport } from "./lib/processSkeleton";
import { MIGRATING_MESSAGE } from "./lib/space";
import { readySpaces, useSpace } from "./lib/space.testkit";

// Round 18 (T118): drafts without an endpoint — `create` (from a description, or a copy of an archived process),
// the trigger template from the space's archive, and the two queries. Claude is always the fake one.
// Tests marked "T117" read the Start element or the export the skeleton builds (lib/processSkeleton,
// lib/processPort); they need T117's trigger / keepTrigger behaviour.

const newTest = () => convexTest(schema, modules);
type Test = ReturnType<typeof newTest>;
type CreateArgs = FunctionArgs<typeof api.processDrafts.create>;

const OWNER = "user1";
const OTHER = "user2";
const asUser = (t: Test, userId: string = OWNER) => t.withIdentity({ subject: `${userId}|session1` });

let fake: ReturnType<typeof installFakeClaude> | null = null;
afterEach(() => {
  fake?.restore();
  fake = null;
  vi.unstubAllEnvs();
});

/** Claude's plan for a described process: a name it is told to leave alone, a description and two steps. */
const PLAN = {
  name: "Claude's own name",
  description: "Copies customers to the target every night.",
  steps: [
    { name: "Read customers", description: "Read the changed customers." },
    { name: "Write customers", description: "Write them to the target." },
  ],
};

function installClaude(reply: FakeReply = { json: PLAN }) {
  fake = installFakeClaude(() => reply);
  return fake;
}

const DAILY = { every: "day", at: "02:00" } as const;
const BASE_ARGS: CreateArgs = { name: "Nightly sync", instructions: "Sync the customers.", trigger: "schedule", schedule: DAILY };

/** The create args to change; a key set to `undefined` is left out. */
type Overrides = { [K in keyof CreateArgs]?: CreateArgs[K] | undefined };

function create(t: Test, args: Overrides = {}, userId: string = OWNER) {
  const merged: Record<string, unknown> = { ...BASE_ARGS, ...args };
  for (const key of Object.keys(merged)) if (merged[key] === undefined) delete merged[key];
  return asUser(t, userId).action(api.processDrafts.create, merged as CreateArgs);
}

async function draftsIn(t: Test): Promise<Doc<"processDrafts">[]> {
  return t.run((ctx) => ctx.db.query("processDrafts").collect());
}

const ENVIRONMENT = { frendsVersion: "9.9.9.1", processExecutionVersion: "9.1.0", targetFramework: "net-sample" };
const HTTP_TYPE = "/ProcessTask/11111111-2222-4333-8444-555555555555/v4";
const HTTP_LINK = {
  id: "11111111-2222-4333-8444-555555555555",
  packageId: "Sample.Http",
  packageVersion: "1.0.0",
  name: "Sample.Http.Request(Input, Options)",
  frameworkIdentifier: ".NETFramework",
};

type Json = Record<string, unknown>;

function startElement(kind: "schedule" | "manual", parameters: Json = {}, name = "Start"): Json {
  return {
    id: "Start_1",
    type: "Start",
    name,
    selectedTypeId: kind === "schedule" ? "ScheduleTrigger" : "ManualTrigger",
    parameters,
    promoteResultAs: null,
    description: null,
    isDefault: null,
    shouldRetry: null,
    maxRetryCount: null,
    shouldNotLogResult: null,
    ...(kind === "schedule" ? { shouldDispose: null } : {}),
  };
}

function scheduleStart(timeZone: string, startTime = "03:15"): Json {
  return startElement("schedule", { cycleType: "Daily", cycleRecurEvery: 1, recurring: false, startTime, timeZone, extraKey: "kept" });
}

const EXPRESSION: Json = {
  id: "Expression_1",
  type: "Expression",
  name: "Build query",
  selectedTypeId: null,
  parameters: { variableName: { mode: "text", value: "query" }, variableExpression: { mode: "csharp", value: "\"select * from customers\"" } },
};
const HTTP_TASK: Json = {
  id: "Task_1",
  type: "Task",
  name: "Read source",
  selectedTypeId: HTTP_TYPE,
  parameters: {
    input: { Url: { mode: "text", value: "{{#env.Sample.BaseUrl}}/customers" }, Method: { mode: "select", value: "GET" }, Headers: [] },
    options: { ConnectionTimeoutSeconds: { mode: "text", value: "30" } },
  },
};
const RETURN: Json = {
  id: "End_1",
  type: "Return",
  name: "Done",
  selectedTypeId: null,
  parameters: { expression: { mode: "csharp", value: "\"ok\"" } },
};

/** An archived process as the archive stores it: a Start, an expression, an HTTP task (with the environment) and a Return. */
function archivedProcess(name: string, start: Json, extra: Json = {}): string {
  return JSON.stringify({
    name,
    description: `${name} (archived).`,
    uniqueIdentifier: crypto.randomUUID(),
    ...ENVIRONMENT,
    linkedTasks: [HTTP_LINK],
    linkedSubprocesses: [],
    manualTrigger: [],
    elementParameters: [start, EXPRESSION, HTTP_TASK, RETURN],
    ...extra,
  });
}

/**
 * A complete archived schedule process (BPMN, diagram and all) for the export check: the skeleton builds it, with
 * an Expression named "Build query" and a time zone of its own.
 */
function completeScheduleProcess(name: string): string {
  return buildDraftExport({
    ...NO_ENDPOINT,
    name,
    description: `${name} (archived).`,
    steps: [{ name: "Build query", description: "Build the query.", kind: "mapping", code: '"select * from customers"' }],
    uniqueIdentifier: crypto.randomUUID(),
    target: {
      targetFramework: ENVIRONMENT.targetFramework,
      frendsVersion: ENVIRONMENT.frendsVersion,
      processExecutionVersion: ENVIRONMENT.processExecutionVersion,
    },
    modified: "2026-12-01T10:00:00.000",
    trigger: { kind: "schedule", schedule: { every: "day", at: "03:15" }, template: { start: scheduleStart("Base Zone", "03:15"), manualParameter: null } },
  });
}

/** A document and its graph edges, as an import writes them (the edges take the document's space). */
async function seedProcess(
  t: Test,
  spaceId: Id<"spaces"> | undefined,
  name: string,
  bpmn: string,
  updatedAt: number = Date.now(),
): Promise<Id<"documents">> {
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
      ...(spaceId === undefined ? {} : { spaceId }),
    });
    await writeGraphForDocument(ctx, id, bpmn);
    return id;
  });
}

function startOf(processJson: string): Json {
  const elements = JSON.parse(processJson).elementParameters as Json[];
  return elements.find((element) => element.type === "Start")!;
}

function errorsOf(processJson: string) {
  return validateFrendsBundle(buildBundle([processJson])).issues.filter((issue) => issue.severity === "error");
}

describe("create: a new process from a description", () => {
  it("stores a schedule draft in the user's space: its trigger and schedule, the user's name, no endpoint (S1)", async () => {
    const t = newTest();
    const { def } = await readySpaces(t);
    installClaude();

    const id = await create(t);

    const draft = await t.run((ctx) => ctx.db.get(id));
    expect(draft).toMatchObject({
      userId: OWNER,
      spaceId: def,
      trigger: "schedule",
      schedule: DAILY,
      name: "Nightly sync",
      description: "Copies customers to the target every night.",
      instructions: "Sync the customers.",
      steps: PLAN.steps,
    });
    expect(draft).not.toHaveProperty("specId");
    expect(draft).not.toHaveProperty("method");
    expect(draft).not.toHaveProperty("path");
    expect(draft).not.toHaveProperty("parameters");
    expect(draft).not.toHaveProperty("basedOn");
    expect(JSON.parse(draft!.processJson)).toMatchObject({ name: "Nightly sync" });
  });

  it("sends Claude one draft call that describes the trigger, not an API operation", async () => {
    const t = newTest();
    installClaude();

    await create(t);

    expect(fake?.calls).toHaveLength(1);
    const params = fake!.calls[0]!.params;
    expect(params.max_tokens).toBe(4000);
    const system = String(params.system);
    expect(system).toContain("no API endpoint");
    expect(system).not.toContain("API operation below");
    expect(system).not.toContain("#trigger.data.body");
    const content = String(params.messages[0]?.content);
    expect(content).toContain("User's description:\nSync the customers.");
    expect(content).toContain("Process name: Nightly sync");
    expect(content).toContain("Starts: on a schedule, every day at 02:00");
    expect(content).not.toContain("Method:");
    expect(content).not.toContain("Route:");
    const usage = await t.run((ctx) => ctx.db.query("usage").collect());
    expect(usage.map((row) => [row.userId, row.kind])).toEqual([[OWNER, "draft"]]);
  });

  it("gives the plan the similar archived integrations of the user's space only", async () => {
    const t = newTest();
    const { def, byName } = await readySpaces(t, ["B"]);
    for (const [spaceId, name] of [
      [def, "Customer sync default"],
      [byName.B!, "Customer sync other"],
    ] as const) {
      await t.run(async (ctx) => {
        const sourceId = await ctx.db.insert("documents", {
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
          sourceId,
          sourceName: name,
          visibility: "shared",
          ordinal: 0,
          heading: "Yleiskuvaus",
          text: `${name} nightly customers.`,
          summary: `${name} summary.`,
          keywords: ["customers"],
          searchText: `nightly customers sync ${name}`,
          spaceId,
        });
      });
    }
    installClaude();

    await create(t, { name: "Nightly customers", instructions: "Sync customers every night." });

    const content = String(fake!.calls[0]!.params.messages[0]?.content);
    expect(content).toContain("- Customer sync default: Customer sync default summary.");
    expect(content).not.toContain("Customer sync other");
  });

  it("tells Claude about an hourly and a per-minute schedule", async () => {
    const t = newTest();
    installClaude();

    await create(t, { schedule: { every: "hours", interval: 2 } });
    await create(t, { schedule: { every: "minutes", interval: 15 } });
    await create(t, { schedule: { every: "hours", interval: 1 } });

    const contents = fake!.calls.map((call) => String(call.params.messages[0]?.content));
    expect(contents[0]).toContain("Starts: on a schedule, every 2 hours");
    expect(contents[1]).toContain("Starts: on a schedule, every 15 minutes");
    expect(contents[2]).toContain("Starts: on a schedule, every hour");
    expect((await draftsIn(t)).map((draft) => draft.schedule)).toEqual([
      { every: "hours", interval: 2 },
      { every: "minutes", interval: 15 },
      { every: "hours", interval: 1 },
    ]);
  });

  it("stores a manual draft with its parameters and tells Claude to read them as #trigger.data.<name> (S2)", async () => {
    const t = newTest();
    installClaude();
    const parameters = [
      { name: "customerId", description: "The customer to read" },
      { name: "since", description: "" },
    ];

    const id = await create(t, { trigger: "manual", parameters });

    const draft = await t.run((ctx) => ctx.db.get(id));
    expect(draft).toMatchObject({ trigger: "manual", parameters });
    expect(draft).not.toHaveProperty("schedule");
    const content = String(fake!.calls[0]!.params.messages[0]?.content);
    expect(content).toContain("Starts: manually, with parameters customerId (The customer to read), since — read them as #trigger.data.<name>");
  });

  it("allows a manual draft without parameters and an empty description", async () => {
    const t = newTest();
    installClaude();

    const id = await create(t, { trigger: "manual", instructions: "   " });

    const draft = await t.run((ctx) => ctx.db.get(id));
    expect(draft).toMatchObject({ trigger: "manual", parameters: [] });
    expect(draft).not.toHaveProperty("instructions");
    const content = String(fake!.calls[0]!.params.messages[0]?.content);
    expect(content).toContain("Starts: manually, without parameters");
    expect(content).not.toContain("User's description");
  });

  it("trims the name and the parameter names, and ignores the fields of the other kind", async () => {
    const t = newTest();
    installClaude();

    const manual = await create(t, {
      name: "  Padded name  ",
      trigger: "manual",
      parameters: [{ name: " since ", description: "  from when  " }],
      schedule: { every: "day", at: "not a time" },
    });
    const scheduled = await create(t, { parameters: [{ name: "1 bad", description: "" }] });

    const rows = await t.run(async (ctx) => [await ctx.db.get(manual), await ctx.db.get(scheduled)]);
    expect(rows[0]).toMatchObject({ name: "Padded name", parameters: [{ name: "since", description: "from when" }] });
    expect(rows[0]).not.toHaveProperty("schedule");
    expect(rows[1]).toMatchObject({ trigger: "schedule", schedule: DAILY });
    expect(rows[1]).not.toHaveProperty("parameters");
  });

  it("accepts a name of 120 characters and a description of 4000", async () => {
    const t = newTest();
    installClaude();

    const id = await create(t, { name: "n".repeat(120), instructions: `  ${"d".repeat(4000)}  ` });

    expect(await t.run((ctx) => ctx.db.get(id))).toMatchObject({ name: "n".repeat(120) });
  });

  it("builds a process with a ScheduleTrigger Start at the chosen time and a plain Return (S1, T117)", async () => {
    const t = newTest();
    await seedProcess(t, undefined, "Archived caller", archivedProcess("Archived caller", scheduleStart("FLE Standard Time")));
    installClaude();

    const id = await create(t);

    const draft = await t.run((ctx) => ctx.db.get(id));
    const single = JSON.parse(draft!.processJson);
    const start = startOf(draft!.processJson);
    expect(start).toMatchObject({ type: "Start", selectedTypeId: "ScheduleTrigger" });
    expect(start.parameters).toMatchObject({ startTime: "02:00", recurring: false, cycleType: "Daily" });
    const end = single.elementParameters.at(-1);
    expect(end).toMatchObject({ type: "Return", selectedTypeId: null });
    expect(JSON.stringify(single)).not.toContain("HttpResult");
    expect(single.elementParameters.map((element: Json) => element.name)).toEqual(
      expect.arrayContaining(["Read customers", "Write customers"]),
    );
  });

  it("exports a schedule draft that passes the export check with no errors (S1, T117)", async () => {
    const t = newTest();
    await seedProcess(t, undefined, "Archived caller", archivedProcess("Archived caller", scheduleStart("FLE Standard Time")));
    installClaude();

    const draft = await t.run(async (ctx) => ctx.db.get(await create(t)));

    expect(errorsOf(draft!.processJson)).toEqual([]);
  });

  it("builds a process with a ManualTrigger Start and one manualTrigger entry per parameter (S2, T117)", async () => {
    const t = newTest();
    installClaude();

    const id = await create(t, {
      trigger: "manual",
      parameters: [
        { name: "customerId", description: "The customer to read" },
        { name: "since", description: "From when" },
      ],
    });

    const draft = await t.run((ctx) => ctx.db.get(id));
    const single = JSON.parse(draft!.processJson);
    expect(startOf(draft!.processJson)).toMatchObject({ selectedTypeId: "ManualTrigger" });
    expect(single.manualTrigger.map((entry: Json) => entry.name)).toEqual(["customerId", "since"]);
    expect(single.manualTrigger.map((entry: Json) => entry.description)).toEqual(["The customer to read", "From when"]);
  });

  it("takes the space's Frends environment from its archive even with no HTTP or subprocess link (S2, lead)", async () => {
    const t = newTest();
    installClaude();
    // The only archived process makes no HTTP call and calls no subprocess: only its trigger edge finds it.
    await seedProcess(t, undefined, "Archived schedule", completeScheduleProcess("Archived schedule"));

    const id = await create(t, { trigger: "manual", parameters: [] });

    const draft = await t.run((ctx) => ctx.db.get(id));
    const single = JSON.parse(draft!.processJson);
    expect(single.frendsVersion).toBe(ENVIRONMENT.frendsVersion);
    expect(single.targetFramework).toBe(ENVIRONMENT.targetFramework);
    expect(single.processExecutionVersion).toBe(ENVIRONMENT.processExecutionVersion);
  });

  it("stores nothing and calls no Claude when PROCESS_DRAFTS is off", async () => {
    const t = newTest();
    vi.stubEnv("PROCESS_DRAFTS", "off");
    installClaude();

    await expect(create(t)).rejects.toThrow("Draft processes are turned off");
    expect(fake?.calls).toHaveLength(0);
    expect(await draftsIn(t)).toEqual([]);
  });

  it("requires sign-in", async () => {
    const t = newTest();
    installClaude();

    await expect(t.action(api.processDrafts.create, BASE_ARGS)).rejects.toThrow(/Not signed in/);
    expect(fake?.calls).toHaveLength(0);
  });

  it("stores nothing when Claude throws or answers with something unreadable", async () => {
    const t = newTest();
    fake = installFakeClaude(() => {
      throw new Error("Claude is unavailable");
    });
    await expect(create(t)).rejects.toThrow("Claude is unavailable");
    fake.restore();

    installClaude({ text: "Here is a draft: not JSON" });
    await expect(create(t)).rejects.toThrow("Claude returned an unreadable draft");
    expect(await draftsIn(t)).toEqual([]);
  });

  it("refuses to write while spaces are being set up, after planning, and stores nothing", async () => {
    const t = newTest();
    await t.run((ctx) =>
      ctx.db.insert("spaces", { name: "Default", createdAt: Date.now(), createdBy: "test", isDefault: true, ready: false }),
    );
    installClaude();

    await expect(create(t)).rejects.toThrow(MIGRATING_MESSAGE);
    expect(await draftsIn(t)).toEqual([]);
  });

  it("works before spaces exist: the draft has no space and the user's list shows it", async () => {
    const t = newTest();
    installClaude();

    const id = await create(t);

    expect(await t.run((ctx) => ctx.db.get(id))).not.toHaveProperty("spaceId");
    expect((await asUser(t).query(api.processDrafts.listStandalone, {})).map((draft) => draft._id)).toEqual([id]);
  });
});

describe("create: validation", () => {
  const long = (n: number) => "x".repeat(n);
  const parameters = (n: number) => Array.from({ length: n }, (_, i) => ({ name: `p${i}`, description: "" }));

  it.each<[string, Overrides, string]>([
    ["an empty name", { name: "" }, "Give the process a name"],
    ["a blank name", { name: "   " }, "Give the process a name"],
    ["a name over 120 characters", { name: long(121) }, "Process name must be at most 120 characters"],
    ["a description over 4000 characters", { instructions: long(4001) }, "Description must be at most 4000 characters"],
    ["a schedule trigger without a schedule", { schedule: undefined }, "Choose when the process runs"],
    ["a time past 23:59", { schedule: { every: "day", at: "24:00" } }, "HH:MM"],
    ["minutes past 59 in the time", { schedule: { every: "day", at: "02:60" } }, "HH:MM"],
    ["a time without the leading zero", { schedule: { every: "day", at: "2:00" } }, "HH:MM"],
    ["a time with seconds", { schedule: { every: "day", at: "02:00:00" } }, "HH:MM"],
    ["a time with a space", { schedule: { every: "day", at: " 02:00" } }, "HH:MM"],
    ["0 hours", { schedule: { every: "hours", interval: 0 } }, "Hours must be a whole number from 1 to 23"],
    ["24 hours", { schedule: { every: "hours", interval: 24 } }, "Hours must be a whole number from 1 to 23"],
    ["1.5 hours", { schedule: { every: "hours", interval: 1.5 } }, "Hours must be a whole number from 1 to 23"],
    ["negative hours", { schedule: { every: "hours", interval: -2 } }, "Hours must be a whole number from 1 to 23"],
    ["0 minutes", { schedule: { every: "minutes", interval: 0 } }, "Minutes must be a whole number from 1 to 59"],
    ["60 minutes", { schedule: { every: "minutes", interval: 60 } }, "Minutes must be a whole number from 1 to 59"],
    ["21 parameters", { trigger: "manual", parameters: parameters(21) }, "at most 20 parameters"],
    ["a parameter name starting with a digit", { trigger: "manual", parameters: [{ name: "1st", description: "" }] }, "must start with a letter or underscore"],
    ["a parameter name with a dash", { trigger: "manual", parameters: [{ name: "a-b", description: "" }] }, "only letters, digits and underscores"],
    ["a parameter name with a space", { trigger: "manual", parameters: [{ name: "a b", description: "" }] }, "only letters, digits and underscores"],
    ["an empty parameter name", { trigger: "manual", parameters: [{ name: " ", description: "" }] }, "must start with a letter or underscore"],
    [
      "a parameter name used twice",
      { trigger: "manual", parameters: [{ name: "id", description: "" }, { name: "id", description: "again" }] },
      'Parameter name "id" is used twice',
    ],
  ])("refuses %s before any Claude call and stores nothing", async (_label, args, message) => {
    const t = newTest();
    installClaude();

    await expect(create(t, args)).rejects.toThrow(message);
    expect(fake?.calls).toHaveLength(0);
    expect(await draftsIn(t)).toEqual([]);
  });

  it.each([
    ["00:00", { every: "day", at: "00:00" }],
    ["23:59", { every: "day", at: "23:59" }],
    ["23 hours", { every: "hours", interval: 23 }],
    ["1 minute", { every: "minutes", interval: 1 }],
    ["59 minutes", { every: "minutes", interval: 59 }],
  ] as const)("accepts %s", async (_label, schedule) => {
    const t = newTest();
    installClaude();

    const id = await create(t, { schedule });

    expect(await t.run((ctx) => ctx.db.get(id))).toMatchObject({ schedule });
  });

  it("accepts 20 parameters and underscore names", async () => {
    const t = newTest();
    installClaude();

    const id = await create(t, { trigger: "manual", parameters: [...parameters(19), { name: "_Customer_2", description: "" }] });

    expect((await t.run((ctx) => ctx.db.get(id)))?.parameters).toHaveLength(20);
  });
});

describe("triggerTemplate", () => {
  const SCHEDULE_ARGS = (spaceId: Id<"spaces"> | null) => ({ spaceId, kind: "schedule" as const });

  it("is null when the space has no archived process with that trigger", async () => {
    const t = newTest();
    const { def } = await readySpaces(t);
    await seedProcess(t, def, "A manual one", archivedProcess("A manual one", startElement("manual")));

    expect(await t.query(internal.processDrafts.triggerTemplate, SCHEDULE_ARGS(def))).toBeNull();
    expect(await t.query(internal.processDrafts.triggerTemplate, { spaceId: def, kind: "manual" })).not.toBeNull();
  });

  it("returns the Start element of the newest archived ScheduleTrigger process of the space, never another space's (S4)", async () => {
    const t = newTest();
    const { def, byName } = await readySpaces(t, ["B"]);
    const defaultStart = scheduleStart("Default Standard Time", "01:00");
    const bStart = scheduleStart("B Standard Time", "05:00");
    await seedProcess(t, def, "Default nightly", archivedProcess("Default nightly", defaultStart), 1000);
    await seedProcess(t, byName.B!, "B nightly", archivedProcess("B nightly", bStart), 2000);

    expect(await t.query(internal.processDrafts.triggerTemplate, SCHEDULE_ARGS(def))).toEqual({ start: defaultStart, manualParameter: null });
    expect(await t.query(internal.processDrafts.triggerTemplate, SCHEDULE_ARGS(byName.B!))).toEqual({ start: bStart, manualParameter: null });
  });

  it("prefers the newest by updatedAt, not the last written", async () => {
    const t = newTest();
    const { def } = await readySpaces(t);
    const newer = scheduleStart("Newer Zone");
    const older = scheduleStart("Older Zone");
    await seedProcess(t, def, "Newer", archivedProcess("Newer", newer), 5000);
    // Written last, but edited long ago.
    await seedProcess(t, def, "Older", archivedProcess("Older", older), 1000);

    expect((await t.query(internal.processDrafts.triggerTemplate, SCHEDULE_ARGS(def)))?.start).toEqual(newer);
  });

  it("skips an archived process whose export cannot be read", async () => {
    const t = newTest();
    const { def } = await readySpaces(t);
    const good = scheduleStart("Readable Zone");
    await seedProcess(t, def, "Readable", archivedProcess("Readable", good), 1000);
    const broken = await seedProcess(t, def, "Broken", archivedProcess("Broken", scheduleStart("Broken Zone")), 9000);
    await t.run((ctx) => ctx.db.patch(broken, { bpmn: "{ not json" }));

    expect((await t.query(internal.processDrafts.triggerTemplate, SCHEDULE_ARGS(def)))?.start).toEqual(good);
  });

  it("returns the first manualTrigger entry of a manual process with its name, description and default cleared", async () => {
    const t = newTest();
    const { def } = await readySpaces(t);
    const entry = {
      type: "System.String",
      parameterType: "TextParameter",
      name: "customerId",
      description: "The customer",
      defaultValue: "42",
      isSecret: false,
    };
    await seedProcess(
      t,
      def,
      "Manual with parameters",
      archivedProcess("Manual with parameters", startElement("manual"), { manualTrigger: [entry, { ...entry, name: "second" }] }),
    );

    const template = await t.query(internal.processDrafts.triggerTemplate, { spaceId: def, kind: "manual" });

    expect(template?.start).toMatchObject({ type: "Start", selectedTypeId: "ManualTrigger" });
    expect(template?.manualParameter).toEqual({ ...entry, name: "", description: "", defaultValue: "" });
  });

  it("has no manual entry when the newest manual process has none, and none for a schedule", async () => {
    const t = newTest();
    const { def } = await readySpaces(t);
    await seedProcess(t, def, "Manual", archivedProcess("Manual", startElement("manual")));
    await seedProcess(
      t,
      def,
      "Schedule",
      archivedProcess("Schedule", scheduleStart("Z"), { manualTrigger: [{ name: "ignored", defaultValue: "" }] }),
    );

    expect(await t.query(internal.processDrafts.triggerTemplate, { spaceId: def, kind: "manual" })).toMatchObject({ manualParameter: null });
    expect(await t.query(internal.processDrafts.triggerTemplate, SCHEDULE_ARGS(def))).toMatchObject({ manualParameter: null });
  });

  it("works without spaces (null space)", async () => {
    const t = newTest();
    const start = scheduleStart("Only Zone");
    await seedProcess(t, undefined, "Only", archivedProcess("Only", start));

    expect(await t.query(internal.processDrafts.triggerTemplate, SCHEDULE_ARGS(null))).toEqual({ start, manualParameter: null });
  });

  it("uses a template from the user's current space for a new draft, not another space's (S4, T117)", async () => {
    const t = newTest();
    const { def, byName } = await readySpaces(t, ["B"]);
    await seedProcess(t, def, "Default nightly", archivedProcess("Default nightly", scheduleStart("Default Standard Time")), 1000);
    await seedProcess(t, byName.B!, "B nightly", archivedProcess("B nightly", scheduleStart("B Standard Time")), 9000);
    installClaude();

    const inDefault = await t.run(async (ctx) => ctx.db.get(await create(t)));
    await useSpace(t, OWNER, byName.B!);
    const inB = await t.run(async (ctx) => ctx.db.get(await create(t)));

    expect(inDefault).toMatchObject({ spaceId: def });
    expect(startOf(inDefault!.processJson).parameters).toMatchObject({ timeZone: "Default Standard Time", extraKey: "kept", startTime: "02:00" });
    expect(inB).toMatchObject({ spaceId: byName.B });
    expect(startOf(inB!.processJson).parameters).toMatchObject({ timeZone: "B Standard Time", extraKey: "kept", startTime: "02:00" });
  });

  it("falls back to the built-in time zone when the space has no archived schedule (S4, T117)", async () => {
    const t = newTest();
    const { byName } = await readySpaces(t, ["B"]);
    const { def } = await t.run(async (ctx) => ({ def: (await ctx.db.query("spaces").collect()).find((s) => s.isDefault)!._id }));
    await seedProcess(t, def, "Default nightly", archivedProcess("Default nightly", scheduleStart("Default Standard Time")));
    await useSpace(t, OWNER, byName.B!);
    installClaude();

    const draft = await t.run(async (ctx) => ctx.db.get(await create(t)));

    expect(startOf(draft!.processJson).parameters).toMatchObject({ timeZone: "FLE Standard Time", startTime: "02:00" });
  });
});

describe("create: a copy of an archived process", () => {
  const COPY_PLAN = {
    name: "Claude's own name",
    description: "Nightly copy of the orders.",
    edits: [
      { elementId: "Expression_1", field: "expression", parameterName: null, value: "\"select * from orders\"", reason: "Read orders instead of customers." },
      { elementId: "no-such-element", field: "name", parameterName: null, value: "x", reason: "Bad id." },
    ],
  };

  it("keeps the base's schedule trigger, applies the edits, stores basedOn and changes, and checks with no errors (S3, T117)", async () => {
    const t = newTest();
    const { def } = await readySpaces(t);
    const base = completeScheduleProcess("Customer nightly");
    await seedProcess(t, def, "Customer nightly", base);
    const expressionId = (JSON.parse(base).elementParameters as Json[]).find((element) => element.name === "Build query")!.id;
    installClaude({ json: { ...COPY_PLAN, edits: [{ ...COPY_PLAN.edits[0]!, elementId: expressionId }, COPY_PLAN.edits[1]!] } });

    const id = await create(t, { name: "Order nightly", instructions: "Read orders instead.", baseName: "Customer nightly" });

    const draft = await t.run((ctx) => ctx.db.get(id));
    expect(draft).toMatchObject({
      userId: OWNER,
      spaceId: def,
      trigger: "schedule",
      name: "Order nightly",
      description: "Nightly copy of the orders.",
      instructions: "Read orders instead.",
      basedOn: "Customer nightly",
    });
    expect(draft).not.toHaveProperty("specId");
    // The copy keeps the base's own trigger, so the user's schedule is neither applied nor stored.
    expect(draft).not.toHaveProperty("schedule");
    expect(draft).not.toHaveProperty("parameters");
    expect(draft!.changes).toEqual([
      { elementName: "Build query", field: "expression", reason: "Read orders instead of customers." },
      { elementName: "no-such-element", field: "name (not applied)", reason: expect.any(String) },
    ]);
    const single = JSON.parse(draft!.processJson);
    expect(single).toMatchObject({ name: "Order nightly" });
    expect(single.uniqueIdentifier).not.toBe(JSON.parse(base).uniqueIdentifier);
    expect(startOf(draft!.processJson)).toMatchObject({ selectedTypeId: "ScheduleTrigger" });
    expect(startOf(draft!.processJson).parameters).toMatchObject({ startTime: "03:15", timeZone: "Base Zone", extraKey: "kept" });
    expect(single.elementParameters.find((element: Json) => element.id === expressionId).parameters.variableExpression.value).toBe(
      "\"select * from orders\"",
    );
    expect(errorsOf(draft!.processJson)).toEqual([]);
  });

  it("sends Claude the outline and the trigger of the base, with no API operation", async () => {
    const t = newTest();
    await seedProcess(t, undefined, "Customer nightly", archivedProcess("Customer nightly", scheduleStart("Base Zone")));
    installClaude({ json: COPY_PLAN });

    await create(t, { name: "Order nightly", instructions: "Read orders instead.", baseName: "  Customer nightly  " }).catch(() => undefined);

    expect(fake?.calls).toHaveLength(1);
    const params = fake!.calls[0]!.params;
    expect(params.max_tokens).toBe(16000);
    const system = String(params.system);
    expect(system).toContain("no API endpoint");
    expect(system).not.toContain("new API operation");
    expect(system).not.toContain("success Return");
    const content = String(params.messages[0]?.content);
    expect(content).toContain("User's description (each request in it must become an edit):\nRead orders instead.");
    expect(content).toContain("New process name: Order nightly");
    expect(content).toContain("Starts: on a schedule, like the process to port");
    expect(content).toContain("Process to port: Customer nightly");
    expect(content).toContain('"id":"Expression_1"');
    expect(content).not.toContain("Method:");
    expect(content).not.toContain("Route:");
  });

  it("stores the base's manual trigger kind (T117)", async () => {
    const t = newTest();
    await seedProcess(t, undefined, "Manual base", archivedProcess("Manual base", startElement("manual")));
    installClaude({ json: { ...COPY_PLAN, edits: [] } });

    const id = await create(t, { name: "Manual copy", trigger: "schedule", baseName: "Manual base" });

    const draft = await t.run((ctx) => ctx.db.get(id));
    expect(draft).toMatchObject({ trigger: "manual", basedOn: "Manual base", changes: [] });
    expect(startOf(draft!.processJson)).toMatchObject({ selectedTypeId: "ManualTrigger" });
  });

  it("stores the requested kind when the base starts some other way, and keeps that Start (T117)", async () => {
    const t = newTest();
    const http = { ...startElement("manual"), selectedTypeId: "HttpApiTrigger", parameters: { httpMethod: "GET", routeTemplate: "api/items" } };
    await seedProcess(t, undefined, "Http base", archivedProcess("Http base", http));
    installClaude({ json: { ...COPY_PLAN, edits: [] } });

    const id = await create(t, { name: "Http copy", trigger: "manual", baseName: "Http base" });

    const draft = await t.run((ctx) => ctx.db.get(id));
    expect(draft).toMatchObject({ trigger: "manual", basedOn: "Http base" });
    expect(startOf(draft!.processJson)).toMatchObject({ selectedTypeId: "HttpApiTrigger" });
  });

  it("does not require a schedule for a copy, but checks one that is given", async () => {
    const t = newTest();
    await seedProcess(t, undefined, "Customer nightly", archivedProcess("Customer nightly", scheduleStart("Base Zone")));
    installClaude({ json: COPY_PLAN });

    await expect(create(t, { schedule: { every: "day", at: "99:99" }, baseName: "Customer nightly" })).rejects.toThrow("HH:MM");
    expect(fake?.calls).toHaveLength(0);
    await create(t, { schedule: undefined, baseName: "Customer nightly" });
    expect(fake?.calls).toHaveLength(1);
  });

  it("refuses an unknown archived process and one that is in another space, with no Claude call", async () => {
    const t = newTest();
    const { def, byName } = await readySpaces(t, ["B"]);
    await seedProcess(t, byName.B!, "Only in B", archivedProcess("Only in B", scheduleStart("B Zone")));
    installClaude();

    await expect(create(t, { baseName: "Nope" })).rejects.toThrow("Archived process not found");
    await expect(create(t, { baseName: "Only in B" })).rejects.toThrow("Archived process not found");
    expect(fake?.calls).toHaveLength(0);
    expect(await draftsIn(t)).toEqual([]);
    expect(def).toBeDefined();
  });

  it("refuses a base whose export is not readable", async () => {
    const t = newTest();
    const id = await seedProcess(t, undefined, "Broken", archivedProcess("Broken", scheduleStart("Z")));
    await t.run((ctx) => ctx.db.patch(id, { bpmn: "not json" }));
    installClaude();

    await expect(create(t, { baseName: "Broken" })).rejects.toThrow("The archived process has no readable Frends export");
    expect(fake?.calls).toHaveLength(0);
  });

  it("treats a blank baseName as a new process", async () => {
    const t = newTest();
    installClaude();

    const id = await create(t, { baseName: "   " });

    expect(await t.run((ctx) => ctx.db.get(id))).toMatchObject({ trigger: "schedule", schedule: DAILY });
    expect(String(fake!.calls[0]!.params.system)).toContain("Propose a one-sentence description");
  });

  it("stores nothing when Claude's port is unreadable", async () => {
    const t = newTest();
    await seedProcess(t, undefined, "Customer nightly", archivedProcess("Customer nightly", scheduleStart("Base Zone")));
    installClaude({ text: "no json" });

    await expect(create(t, { baseName: "Customer nightly" })).rejects.toThrow("Claude returned an unreadable port");
    expect(await draftsIn(t)).toEqual([]);
  });
});

describe("listStandalone and exportsStandalone", () => {
  async function seedDraft(
    t: Test,
    userId: string,
    spaceId: Id<"spaces"> | undefined,
    name: string,
    createdAt: number,
    extra: Partial<Doc<"processDrafts">> = {},
  ): Promise<Id<"processDrafts">> {
    return t.run((ctx) =>
      ctx.db.insert("processDrafts", {
        userId,
        trigger: "manual",
        name,
        description: "",
        steps: [],
        processJson: JSON.stringify({ name, elementParameters: [] }),
        createdAt,
        ...(spaceId === undefined ? {} : { spaceId }),
        ...extra,
      }),
    );
  }

  it("show only the caller's drafts without an endpoint in the current space, newest first, never endpoint drafts (S5)", async () => {
    const t = newTest();
    const { def, byName } = await readySpaces(t, ["B"]);
    const spec = await t.run((ctx) =>
      ctx.db.insert("specs", { userId: OWNER, specName: "Sample", fullSpec: "{}", updatedAt: 1, indexStatus: "indexed", spaceId: def }),
    );
    const older = await seedDraft(t, OWNER, def, "Older", 100);
    const newer = await seedDraft(t, OWNER, def, "Newer", 300);
    const middle = await seedDraft(t, OWNER, def, "Middle", 200, { trigger: "schedule", schedule: DAILY });
    await seedDraft(t, OWNER, def, "Endpoint draft", 400, { specId: spec, method: "GET", path: "/items" });
    await seedDraft(t, OTHER, def, "Someone else's", 500);
    const inB = await seedDraft(t, OWNER, byName.B!, "In B", 600);

    const expected = [newer, middle, older];
    expect((await asUser(t).query(api.processDrafts.listStandalone, {})).map((draft) => draft._id)).toEqual(expected);
    expect((await asUser(t).query(api.processDrafts.exportsStandalone, {})).map((row) => row.id)).toEqual(expected);

    await useSpace(t, OWNER, byName.B!);
    expect((await asUser(t).query(api.processDrafts.listStandalone, {})).map((draft) => draft._id)).toEqual([inB]);
    expect((await asUser(t).query(api.processDrafts.exportsStandalone, {})).map((row) => row.id)).toEqual([inB]);
    // Another user sees only their own drafts, in their own current space (Default until they switch).
    expect((await asUser(t, OTHER).query(api.processDrafts.listStandalone, {})).map((draft) => draft.name)).toEqual(["Someone else's"]);
    await useSpace(t, OTHER, byName.B!);
    expect(await asUser(t, OTHER).query(api.processDrafts.listStandalone, {})).toEqual([]);
  });

  it("exportsStandalone returns each draft's export, with its links re-resolved from the archive", async () => {
    const t = newTest();
    const draftExport = {
      name: "Calls a subprocess",
      uniqueIdentifier: "dddddddd-0000-4000-8000-000000000004",
      linkedTasks: [],
      linkedSubprocesses: [],
      elementParameters: [
        { id: "c1", type: "CallActivity", name: "Calculate invoice", selectedTypeId: CALC, parameters: {} },
      ],
    };
    await seedProcess(
      t,
      undefined,
      "Caller",
      JSON.stringify({
        name: "Caller",
        uniqueIdentifier: "cccccccc-0000-4000-8000-000000000003",
        ...ENVIRONMENT,
        linkedTasks: [],
        linkedSubprocesses: [{ name: "Calculate invoice", uniqueIdentifier: CALC, manualTriggersJson: "[]" }],
        elementParameters: [{ id: "c1", type: "CallActivity", name: "Calculate invoice", selectedTypeId: CALC, parameters: {} }],
      }),
    );
    const id = await seedDraft(t, OWNER, undefined, "Calls a subprocess", 100, { processJson: JSON.stringify(draftExport) });

    const rows = await asUser(t).query(api.processDrafts.exportsStandalone, {});

    expect(rows.map((row) => row.id)).toEqual([id]);
    const exported = JSON.parse(rows[0]!.processJson);
    expect(exported.name).toBe("Calls a subprocess");
    expect(exported.linkedSubprocesses).toEqual([expect.objectContaining({ name: "Calculate invoice", uniqueIdentifier: CALC })]);
  });

  it("are empty when there are none, and require sign-in", async () => {
    const t = newTest();
    expect(await asUser(t).query(api.processDrafts.listStandalone, {})).toEqual([]);
    expect(await asUser(t).query(api.processDrafts.exportsStandalone, {})).toEqual([]);
    await expect(t.query(api.processDrafts.listStandalone, {})).rejects.toThrow(/Not signed in/);
    await expect(t.query(api.processDrafts.exportsStandalone, {})).rejects.toThrow(/Not signed in/);
  });

  it("get and remove work on a draft without an endpoint in its own space only", async () => {
    const t = newTest();
    const { def, byName } = await readySpaces(t, ["B"]);
    const id = await seedDraft(t, OWNER, def, "Mine", 100);

    expect(await asUser(t).query(api.processDrafts.get, { id })).toMatchObject({ name: "Mine" });
    await useSpace(t, OWNER, byName.B!);
    expect(await asUser(t).query(api.processDrafts.get, { id })).toBeNull();
    await expect(asUser(t).mutation(api.processDrafts.remove, { id })).rejects.toThrow("Draft not found");
    await useSpace(t, OWNER, def);
    await asUser(t).mutation(api.processDrafts.remove, { id });
    expect(await asUser(t).query(api.processDrafts.listStandalone, {})).toEqual([]);
  });
});

describe("insert without a spec", () => {
  const ROW = { userId: OWNER, trigger: "manual" as const, name: "x", description: "", steps: [], processJson: "{}", createdAt: 1 };

  it("takes the space it is given, and refuses a draft with neither a spec nor a trigger", async () => {
    const t = newTest();
    const { byName } = await readySpaces(t, ["B"]);

    const id = await t.mutation(internal.processDrafts.insert, { ...ROW, spaceId: byName.B! });
    expect(await t.run((ctx) => ctx.db.get(id))).toMatchObject({ spaceId: byName.B });

    const { trigger: _trigger, ...noTrigger } = ROW;
    await expect(t.mutation(internal.processDrafts.insert, { ...noTrigger, spaceId: byName.B! })).rejects.toThrow("needs a trigger");
  });

  it("refuses an unscoped draft once spaces are ready, and any new draft while they are being set up", async () => {
    const t = newTest();
    await readySpaces(t);
    await expect(t.mutation(internal.processDrafts.insert, { ...ROW, spaceId: null })).rejects.toThrow(/backfill/);

    const migrating = newTest();
    await migrating.run((ctx) =>
      ctx.db.insert("spaces", { name: "Default", createdAt: 1, createdBy: "test", isDefault: true, ready: false }),
    );
    await expect(migrating.mutation(internal.processDrafts.insert, { ...ROW, spaceId: null })).rejects.toThrow(MIGRATING_MESSAGE);
  });

  it("an endpoint draft still takes its spec's space", async () => {
    const t = newTest();
    const { def, byName } = await readySpaces(t, ["B"]);
    const specId = await t.run((ctx) =>
      ctx.db.insert("specs", { userId: OWNER, specName: "S", fullSpec: "{}", updatedAt: 1, indexStatus: "indexed", spaceId: byName.B! }),
    );

    const id = await t.mutation(internal.processDrafts.insert, { ...ROW, spaceId: def, specId, method: "GET", path: "/x" });

    expect(await t.run((ctx) => ctx.db.get(id))).toMatchObject({ specId, spaceId: byName.B });
  });
});

const CALC = "aaaaaaaa-0000-4000-8000-000000000001";
