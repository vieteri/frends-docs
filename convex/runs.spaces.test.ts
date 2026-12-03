import { convexTest } from "convex-test";
import { afterEach, describe, expect, it, vi } from "vitest";
import { api, internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import schema from "./schema";
import { modules } from "./test.setup";
import { installFakeClaude, type FakeCall } from "./lib/claude.fake";
import fixtureText from "./lib/frendsPrompt.fixture.json?raw";
import { readySpaces, useSpace } from "./lib/space.testkit";

// Round 17 (T108): a run carries its space on its own row. Switching spaces mid-run must not move it,
// and a run's history, examples and saved documents stay in that space.

const newTest = () => convexTest(schema, modules);
type Test = ReturnType<typeof newTest>;

const USER = "user1";
const asUser = (t: Test) => t.withIdentity({ subject: `${USER}|session1` });

const PROCESS_JSON = fixtureText;
const ITEM_NAME = "Sample Items API";
const MODEL_TEXT = "# Tilausten siirto\n\nDokumentti.";

/** A single-export process: the shape processImport stores. */
function sampleExport(name: string): string {
  return JSON.stringify({
    version: 3,
    name,
    description: `${name} description.`,
    bpmn: '<?xml version="1.0" encoding="UTF-8"?><bpmn:definitions xmlns:bpmn="http://www.omg.org/spec/BPMN/20100524/MODEL" id="Definitions_1"></bpmn:definitions>',
    elementParameters: [],
  });
}

let fake: ReturnType<typeof installFakeClaude> | null = null;
afterEach(() => {
  fake?.restore();
  fake = null;
  vi.useRealTimers();
  vi.clearAllMocks();
});

/**
 * Claude fake: the keyword steps send a plain-string system and get keywords back ("tilaus" matches the
 * seeded chunks); the generation streams with a block-array system and gets MODEL_TEXT.
 */
function installClaude(): ReturnType<typeof installFakeClaude> {
  fake = installFakeClaude((params) =>
    Array.isArray(params.system) ? { text: MODEL_TEXT } : { json: { keywords: ["tilaus"] } },
  );
  return fake;
}

/** The generation calls only (block-array system), in the order they ran. */
function generationCalls(claude: ReturnType<typeof installFakeClaude>): FakeCall[] {
  return claude.calls.filter((call) => Array.isArray(call.params.system));
}

/** Runs `call` with timers frozen, so the work it schedules waits until `drain`. */
async function frozen<T>(call: () => Promise<T>): Promise<T> {
  vi.useFakeTimers();
  try {
    return await call();
  } finally {
    vi.useRealTimers();
  }
}

/** One document with a chunk that matches "tilaus", in `spaceId`. */
async function seedMatch(t: Test, spaceId: Id<"spaces">, name: string): Promise<void> {
  await t.run(async (ctx) => {
    const docId = await ctx.db.insert("documents", {
      name,
      description: "",
      bpmn: "",
      document: `# ${name}\n\nDokumentti.`,
      rank: 5,
      updatedAt: 1,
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
      heading: "Osa 1",
      text: `${name} tilaus.`,
      summary: "Tilaus.",
      keywords: ["tilaus"],
      searchText: `tilaus ${name} osa 1`,
      spaceId,
    });
  });
}

describe("generation history and import jobs (S2)", () => {
  it("a generation's history and its row are only visible in the space it was started in", async () => {
    const t = newTest();
    const { def, byName } = await readySpaces(t, ["B"]);
    const inDefault = await frozen(() => asUser(t).mutation(api.generate.start, { processJson: PROCESS_JSON }));
    await useSpace(t, USER, byName.B);
    const inB = await frozen(() => asUser(t).mutation(api.generate.start, { processJson: PROCESS_JSON }));

    expect((await asUser(t).query(api.generate.listMine, {})).map((row) => row._id)).toEqual([inB]);
    expect(await asUser(t).query(api.generate.get, { id: inDefault })).toBeNull();

    await useSpace(t, USER, def);
    expect((await asUser(t).query(api.generate.listMine, {})).map((row) => row._id)).toEqual([inDefault]);
    expect(await asUser(t).query(api.generate.get, { id: inB })).toBeNull();
    expect((await t.run((ctx) => ctx.db.get(inDefault)))?.spaceId).toBe(def);
    expect((await t.run((ctx) => ctx.db.get(inB)))?.spaceId).toBe(byName.B);
  });

  it("an import job is only listed and readable in the space it was started in", async () => {
    const t = newTest();
    const { def, byName } = await readySpaces(t, ["B"]);
    const job = await frozen(() =>
      asUser(t).mutation(api.processImport.start, { items: [{ name: ITEM_NAME, processJson: sampleExport(ITEM_NAME), replace: false }] }),
    );

    await useSpace(t, USER, byName.B);
    expect(await asUser(t).query(api.processImport.latest, {})).toBeNull();
    expect(await asUser(t).query(api.processImport.get, { jobId: job })).toBeNull();

    await useSpace(t, USER, def);
    expect((await asUser(t).query(api.processImport.latest, {}))?.job._id).toBe(job);
    expect((await asUser(t).query(api.processImport.get, { jobId: job }))?.job.spaceId).toBe(def);
  });
});

describe("runs finish in the space they started in (S3)", () => {
  it("a generation started in Default still finishes into Default after the user switches to B", async () => {
    const t = newTest();
    const { def, byName } = await readySpaces(t, ["B"]);
    installClaude();
    const id = await frozen(() => asUser(t).mutation(api.generate.start, { processJson: PROCESS_JSON }));

    await useSpace(t, USER, byName.B);
    await t.action(internal.generate.run, { generationId: id });

    const row = await t.run((ctx) => ctx.db.get(id));
    expect(row).toMatchObject({ spaceId: def, status: "done" });
    expect(row?.document).toBeTruthy();
    // The user is in B now, so the Default run is not visible there ...
    expect(await asUser(t).query(api.generate.get, { id })).toBeNull();
    // ... and is back in Default.
    await useSpace(t, USER, def);
    expect((await asUser(t).query(api.generate.get, { id }))?.status).toBe("done");
  });

  it("an import started in Default saves its documents into Default, not B", async () => {
    const t = newTest();
    const { def, byName } = await readySpaces(t, ["B"]);
    installClaude();
    // Start, switch to B and run the whole job inside one fake-timer window (as processImport.test does).
    vi.useFakeTimers();
    let job: Id<"importJobs">;
    try {
      job = await asUser(t).mutation(api.processImport.start, {
        items: [{ name: ITEM_NAME, processJson: sampleExport(ITEM_NAME), replace: false }],
      });
      await useSpace(t, USER, byName.B);
      // 10 ms steps: jumping to the 15-minute stuck-run check (round 23) would fire it while a run is still going.
      await t.finishAllScheduledFunctions(() => vi.advanceTimersByTime(10));
    } finally {
      vi.useRealTimers();
    }

    const saved = await t.run((ctx) =>
      ctx.db
        .query("documents")
        .withIndex("by_space_name", (q) => q.eq("spaceId", def).eq("name", ITEM_NAME))
        .first(),
    );
    expect(saved).not.toBeNull();
    const inB = await t.run((ctx) =>
      ctx.db
        .query("documents")
        .withIndex("by_space_name", (q) => q.eq("spaceId", byName.B).eq("name", ITEM_NAME))
        .first(),
    );
    expect(inB).toBeNull();

    const finished = await t.run((ctx) => ctx.db.get(job));
    expect(finished).toMatchObject({ spaceId: def, status: "done" });
    const items = await t.run((ctx) =>
      ctx.db
        .query("importItems")
        .withIndex("by_job", (q) => q.eq("jobId", job))
        .collect(),
    );
    expect(items.map((item) => item.status)).toEqual(["saved"]);
  });
});

describe("generation examples come from the run's own space (S2)", () => {
  it("a Default run never takes examples from B, even when the user is in B", async () => {
    const t = newTest();
    const { def, byName } = await readySpaces(t, ["B"]);
    await seedMatch(t, def, "Default Orders");
    await seedMatch(t, byName.B, "Beta Orders");
    const claude = installClaude();
    const id = await frozen(() => asUser(t).mutation(api.generate.start, { processJson: PROCESS_JSON }));

    await useSpace(t, USER, byName.B);
    await t.action(internal.generate.run, { generationId: id });

    const row = await t.run((ctx) => ctx.db.get(id));
    expect(row?.exampleNames).toEqual(["Default Orders"]);
    const [documentCall] = generationCalls(claude);
    const user = String(documentCall!.params.messages[0]!.content);
    expect(user).toContain(": Default Orders\n");
    expect(user).not.toContain("Beta Orders");
  });

  it("a B run takes examples from B only", async () => {
    const t = newTest();
    const { def, byName } = await readySpaces(t, ["B"]);
    await seedMatch(t, def, "Default Orders");
    await seedMatch(t, byName.B, "Beta Orders");
    installClaude();
    await useSpace(t, USER, byName.B);
    const id = await frozen(() => asUser(t).mutation(api.generate.start, { processJson: PROCESS_JSON }));

    await t.action(internal.generate.run, { generationId: id });

    expect((await t.run((ctx) => ctx.db.get(id)))?.exampleNames).toEqual(["Beta Orders"]);
  });
});

describe("evaluation suites and runs are per space", () => {
  it("cases and runs are read per space, and one space's suite replace leaves the other's", async () => {
    const t = newTest();
    const { def, byName } = await readySpaces(t, ["B"]);
    const kase = (question: string) => ({ kind: "doc" as const, question, expectedDocs: ["Doc"] });

    await t.mutation(internal.evals.replaceSuite, { suite: "v1", spaceId: def, cases: [kase("Default question")] });
    await t.mutation(internal.evals.replaceSuite, { suite: "v1", spaceId: byName.B, cases: [kase("B question")] });

    const questions = async (spaceId: Id<"spaces">) =>
      (await t.query(internal.evals.cases, { suite: "v1", spaceId })).map((c) => c.question);
    expect(await questions(def)).toEqual(["Default question"]);
    expect(await questions(byName.B)).toEqual(["B question"]);

    await t.mutation(internal.evals.replaceSuite, { suite: "v1", spaceId: byName.B, cases: [] });
    expect(await questions(def)).toEqual(["Default question"]);
    expect(await questions(byName.B)).toEqual([]);

    // Once spaces are ready, a suite write without a space would be in no space: refused.
    // @ts-expect-error spaceId is required: a call without it must be refused at runtime too.
    await expect(t.mutation(internal.evals.replaceSuite, { suite: "v1", cases: [] })).rejects.toThrow(/spaceId/);

    const runB = await t.mutation(internal.evals.startRun, { suite: "v1", mode: "pipeline", spaceId: byName.B });
    expect((await t.query(internal.evals.report, { suite: "v1", spaceId: def })).map((r) => r.runId)).toEqual([]);
    expect((await t.query(internal.evals.report, { suite: "v1", spaceId: byName.B })).map((r) => r.runId)).toEqual([runB]);
  });
});
