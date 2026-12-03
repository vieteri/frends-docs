import { convexTest } from "convex-test";
import { afterEach, describe, expect, it, vi } from "vitest";
import { api, internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import schema from "./schema";
import { modules } from "./test.setup";
import { installFakeClaude, type FakeReply } from "./lib/claude.fake";
import { extractGraph } from "./lib/graphExtract";
import { parseProcessInput, postProcessDocument, type DocLanguage } from "./lib/frendsPrompt";
import { MAX_IMPORT_ITEMS } from "./processImport";
import { currentMonth } from "./usage";

const newTest = () => convexTest(schema, modules);
type Test = ReturnType<typeof newTest>;

const USER = "user1";
const OTHER = "user2";
const asUser = (t: Test, userId = USER) => t.withIdentity({ subject: `${userId}|session1` });

const ITEMS_NAME = "Sample Items API";
const ORDERS_NAME = "Sample Orders API";
/** The model's reply for a generation run; the stored document is its post-processed form. */
const MODEL_TEXT = "# Sample Items API\n\nSynthetic document.";

/** A single-export process: the shape the app stores (name, description, bpmn, elementParameters). */
function sampleExport(name: string, description: string): string {
  return JSON.stringify({
    version: 3,
    name,
    description,
    bpmn: '<?xml version="1.0" encoding="UTF-8"?><bpmn:definitions xmlns:bpmn="http://www.omg.org/spec/BPMN/20100524/MODEL" id="Definitions_1"></bpmn:definitions>',
    elementParameters: [],
  });
}

type Item = { name: string; processJson: string; replace: boolean; update?: boolean };

function item(name: string, overrides: Partial<Item> = {}): Item {
  return { name, processJson: sampleExport(name, `${name} description.`), replace: false, ...overrides };
}

let fake: ReturnType<typeof installFakeClaude> | null = null;
afterEach(() => {
  fake?.restore();
  fake = null;
  vi.useRealTimers();
});

/**
 * Claude fake for an import. Generation runs send `system` as a block array (generate.ts); the
 * keyword and indexing calls send a plain string, so they get keywords back. `generation(n)`
 * answers the n-th generation call (0-based), which runs in item order.
 */
function installClaude(generation: (n: number) => FakeReply = () => ({ text: MODEL_TEXT })) {
  let generations = 0;
  const claude = installFakeClaude((params) => {
    if (!Array.isArray(params.system)) return { json: { keywords: ["sample"] } };
    return generation(generations++);
  });
  fake = claude;
  return claude;
}

/** The generation calls only, in the order they ran. */
function generationCalls(claude: ReturnType<typeof installFakeClaude>) {
  return claude.calls.filter((call) => Array.isArray(call.params.system));
}

/** Calls `start` with timers frozen, so its scheduled work waits. */
async function startOnly(
  t: Test,
  args: { specId?: Id<"specs">; items: Item[]; language?: DocLanguage },
  userId = USER,
): Promise<Id<"importJobs">> {
  vi.useFakeTimers();
  try {
    return await asUser(t, userId).mutation(api.processImport.start, args);
  } finally {
    vi.useRealTimers();
  }
}

/** Calls `start` and runs all of its scheduled work: keyword step, generation, save, next item. */
async function startAndDrain(
  t: Test,
  args: { specId?: Id<"specs">; items: Item[]; language?: DocLanguage },
  userId = USER,
): Promise<Id<"importJobs">> {
  vi.useFakeTimers();
  try {
    const jobId = await asUser(t, userId).mutation(api.processImport.start, args);
    // 10 ms steps: jumping to the 15-minute stuck-run check (round 23) would fire it while a run is still going.
    await t.finishAllScheduledFunctions(() => vi.advanceTimersByTime(10));
    return jobId;
  } finally {
    vi.useRealTimers();
  }
}

/** Runs `schedule`, then all work it scheduled. */
async function runScheduled(t: Test, schedule: () => Promise<unknown>): Promise<void> {
  vi.useFakeTimers();
  try {
    await schedule();
    // 10 ms steps: jumping to the 15-minute stuck-run check (round 23) would fire it while a run is still going.
    await t.finishAllScheduledFunctions(() => vi.advanceTimersByTime(10));
  } finally {
    vi.useRealTimers();
  }
}

/** A one-item job stored the way items were before round 20: the export on the item row, no payload row. */
async function oldStyleJob(t: Test, update = false): Promise<Id<"importJobs">> {
  return t.run(async (ctx) => {
    const jobId = await ctx.db.insert("importJobs", { userId: USER, status: "running", createdAt: 1 });
    await ctx.db.insert("importItems", {
      jobId,
      userId: USER,
      ordinal: 0,
      name: ITEMS_NAME,
      processJson: sampleExport(ITEMS_NAME, "Old row."),
      replace: false,
      ...(update ? { update: true } : {}),
      status: "queued",
    });
    return jobId;
  });
}

const readJob = (t: Test, jobId: Id<"importJobs">) => t.run((ctx) => ctx.db.get(jobId));

const readItems = (t: Test, jobId: Id<"importJobs">) =>
  t.run((ctx) =>
    ctx.db
      .query("importItems")
      .withIndex("by_job", (q) => q.eq("jobId", jobId))
      .collect(),
  );

const readPayloads = (t: Test) => t.run((ctx) => ctx.db.query("importPayloads").collect());

const readArchived = (t: Test, name: string) =>
  t.run((ctx) =>
    ctx.db
      .query("documents")
      .withIndex("by_name", (q) => q.eq("name", name))
      .first(),
  );

async function archive(t: Test, name: string): Promise<Id<"documents">> {
  return t.run((ctx) =>
    ctx.db.insert("documents", {
      name,
      description: "Old description.",
      bpmn: "old bpmn",
      document: "# Old\n\nHand-written.",
      rank: 2,
      updatedAt: 1,
      updatedBy: "seed",
      indexStatus: "indexed",
    }),
  );
}

async function seedSpec(t: Test, userId: string): Promise<Id<"specs">> {
  return t.run((ctx) =>
    ctx.db.insert("specs", { userId, specName: "Orders API", fullSpec: "{}", updatedAt: 1, indexStatus: "indexed" }),
  );
}

async function seedJob(t: Test, userId: string, createdAt: number, specId?: Id<"specs">): Promise<Id<"importJobs">> {
  return t.run((ctx) =>
    ctx.db.insert("importJobs", {
      userId,
      ...(specId === undefined ? {} : { specId }),
      status: "done",
      createdAt,
    }),
  );
}

describe("start", () => {
  it("requires sign-in", async () => {
    const t = newTest();
    await expect(t.mutation(api.processImport.start, { items: [item(ITEMS_NAME)] })).rejects.toThrow("Not signed in");
  });

  it("rejects an empty import", async () => {
    const t = newTest();
    await expect(asUser(t).mutation(api.processImport.start, { items: [] })).rejects.toThrow(
      "Choose 1–50 processes to import",
    );
  });

  it("rejects more than 50 processes", async () => {
    const t = newTest();
    const items = Array.from({ length: MAX_IMPORT_ITEMS + 1 }, (_, i) => item(`Process ${i}`));
    await expect(asUser(t).mutation(api.processImport.start, { items })).rejects.toThrow(
      "Choose 1–50 processes to import",
    );
  });

  it("rejects an import whose exports total more than 6 000 000 characters", async () => {
    const t = newTest();
    const big = "x".repeat(800_000);
    const items = Array.from({ length: 8 }, (_, i) => ({ name: `Process ${i}`, processJson: big, replace: false }));
    await expect(asUser(t).mutation(api.processImport.start, { items })).rejects.toThrow("too large for one import");
  });

  it("accepts exactly 50 processes, all queued in order", async () => {
    const t = newTest();
    const items = Array.from({ length: MAX_IMPORT_ITEMS }, (_, i) => item(`Process ${i}`));
    const jobId = await startOnly(t, { items });
    const rows = await readItems(t, jobId);
    expect(rows.map((row) => row.ordinal)).toEqual(Array.from({ length: MAX_IMPORT_ITEMS }, (_, i) => i));
    expect(rows.map((row) => row.status)).toEqual(Array(MAX_IMPORT_ITEMS).fill("queued"));
  });

  it("rejects a blank name", async () => {
    const t = newTest();
    await expect(asUser(t).mutation(api.processImport.start, { items: [item("   ")] })).rejects.toThrow(
      "Every process needs a name",
    );
  });

  it("rejects an empty export", async () => {
    const t = newTest();
    await expect(
      asUser(t).mutation(api.processImport.start, { items: [{ ...item(ITEMS_NAME), processJson: " \n " }] }),
    ).rejects.toThrow("Process JSON is required");
  });

  it("accepts an export of exactly 900000 characters and rejects one more", async () => {
    const t = newTest();
    const exact = "a".repeat(900_000);
    await expect(
      startOnly(t, { items: [{ ...item(ITEMS_NAME), processJson: exact }] }),
    ).resolves.toEqual(expect.any(String));
    await expect(
      asUser(t).mutation(api.processImport.start, {
        items: [{ ...item(ITEMS_NAME), processJson: "a".repeat(900_001) }],
      }),
    ).rejects.toThrow("Process JSON must be at most 900000 characters");
  });

  it("rejects another user's spec", async () => {
    const t = newTest();
    const otherSpec = await seedSpec(t, OTHER);
    await expect(
      asUser(t).mutation(api.processImport.start, { specId: otherSpec, items: [item(ITEMS_NAME)] }),
    ).rejects.toThrow("Spec not found");
  });

  it("stores trimmed names, ordinals, the owner, the spec and the replace flag", async () => {
    const t = newTest();
    const specId = await seedSpec(t, USER);
    const jobId = await startOnly(t, {
      specId,
      items: [item("  Sample Items API  "), item(ORDERS_NAME, { replace: true })],
    });
    expect(await readJob(t, jobId)).toMatchObject({ userId: USER, specId, status: "running" });
    expect(await readItems(t, jobId)).toMatchObject([
      { ordinal: 0, name: ITEMS_NAME, status: "queued", userId: USER, replace: false },
      { ordinal: 1, name: ORDERS_NAME, status: "queued", userId: USER, replace: true },
    ]);
  });

  it("stores each export in its own payload row, and the item rows carry none", async () => {
    const t = newTest();
    const items = [item(ITEMS_NAME), item(ORDERS_NAME)];
    const jobId = await startOnly(t, { items });
    const rows = await readItems(t, jobId);
    for (const row of rows) expect(row).not.toHaveProperty("processJson");
    expect((await readPayloads(t)).map((payload) => ({ itemId: payload.itemId, processJson: payload.processJson }))).toEqual(
      rows.map((row) => ({ itemId: row._id, processJson: items[row.ordinal]!.processJson })),
    );
  });
});

describe("document language", () => {
  it("stores the language on the job and on the generation of every item", async () => {
    const t = newTest();
    installClaude();
    const jobId = await startAndDrain(t, { items: [item(ITEMS_NAME), item(ORDERS_NAME)], language: "en" });

    expect(await readJob(t, jobId)).toMatchObject({ status: "done", language: "en" });
    const rows = await readItems(t, jobId);
    expect(rows.map((row) => row.status)).toEqual(["saved", "saved"]);
    for (const row of rows) {
      const generation = await t.run(async (ctx) => (row.generationId ? await ctx.db.get(row.generationId) : null));
      expect(generation).toMatchObject({ importItemId: row._id, language: "en" });
    }
  });

  it("stores no language on the job or its generations when none is given", async () => {
    const t = newTest();
    installClaude();
    const jobId = await startAndDrain(t, { items: [item(ITEMS_NAME)] });

    expect(await readJob(t, jobId)).not.toHaveProperty("language");
    const [row] = await readItems(t, jobId);
    const generation = await t.run(async (ctx) => (row?.generationId ? await ctx.db.get(row.generationId) : null));
    expect(generation).toMatchObject({ importItemId: row?._id });
    expect(generation).not.toHaveProperty("language");
  });
});

describe("running an import", () => {
  it("saves every process with rank 5 and its own export, then marks the job done", async () => {
    const t = newTest();
    const claude = installClaude();
    const items = [item(ITEMS_NAME), item(ORDERS_NAME)];
    const jobId = await startAndDrain(t, { items });

    expect(await readJob(t, jobId)).toMatchObject({ status: "done" });
    const rows = await readItems(t, jobId);
    expect(rows.map((row) => row.status)).toEqual(["saved", "saved"]);
    for (const [i, row] of rows.entries()) {
      const input = parseProcessInput(items[i]!.processJson);
      expect(await readArchived(t, items[i]!.name)).toMatchObject({
        name: items[i]!.name,
        description: input.description,
        bpmn: items[i]!.processJson,
        document: postProcessDocument(MODEL_TEXT, input),
        rank: 5,
        updatedBy: USER,
      });
      const generation = await t.run(async (ctx) => (row.generationId ? await ctx.db.get(row.generationId) : null));
      expect(generation).toMatchObject({ importItemId: row._id, status: "done" });
    }
    expect(generationCalls(claude)).toHaveLength(2);
  });

  it("runs the processes in ordinal order", async () => {
    const t = newTest();
    const claude = installClaude();
    await startAndDrain(t, {
      items: [item(ITEMS_NAME), item(ORDERS_NAME)],
    });
    const [first, second] = generationCalls(claude).map((call) => JSON.stringify(call.params.messages));
    expect(first).toContain(`${ITEMS_NAME} description.`);
    expect(second).toContain(`${ORDERS_NAME} description.`);
  });

  it("does not stream an import run's text (no one watches it; round 20, S1)", async () => {
    const t = newTest();
    const claude = installClaude();
    await startAndDrain(t, { items: [item(ITEMS_NAME)] });
    const calls = generationCalls(claude);
    expect(calls.length).toBeGreaterThanOrEqual(1);
    expect(calls.every((call) => !call.streamed)).toBe(true);
    const generations = await t.run((ctx) => ctx.db.query("generations").collect());
    expect(generations.every((row) => row.status === "done" && row.text.length > 0)).toBe(true);
  });

  it("records the import as usage kind import, not generate", async () => {
    const t = newTest();
    installClaude();
    await startAndDrain(t, { items: [item(ITEMS_NAME), item(ORDERS_NAME)] });
    const usage = await t.run((ctx) => ctx.db.query("usage").collect());
    // Indexing the saved documents is recorded as "index"; everything the import itself calls is "import".
    const importKinds = usage.filter((row) => row.kind !== "index").map((row) => row.kind);
    expect(importKinds.length).toBeGreaterThanOrEqual(2);
    expect(new Set(importKinds)).toEqual(new Set(["import"]));
  });

  it("skips a process whose name is already archived, and leaves that document alone", async () => {
    const t = newTest();
    const before = await archive(t, ITEMS_NAME);
    const claude = installClaude();
    const jobId = await startAndDrain(t, { items: [item(ITEMS_NAME)] });

    expect((await readItems(t, jobId))[0]).toMatchObject({ status: "skipped" });
    expect(generationCalls(claude)).toHaveLength(0);
    expect(await readArchived(t, ITEMS_NAME)).toMatchObject({
      _id: before,
      document: "# Old\n\nHand-written.",
      bpmn: "old bpmn",
      rank: 2,
      updatedBy: "seed",
    });
    expect(await readJob(t, jobId)).toMatchObject({ status: "done" });
  });

  it("overwrites an archived process when replace is ticked", async () => {
    const t = newTest();
    const before = await archive(t, ITEMS_NAME);
    installClaude();
    const replacement = item(ITEMS_NAME, { replace: true });
    const jobId = await startAndDrain(t, { items: [replacement] });

    expect((await readItems(t, jobId))[0]).toMatchObject({ status: "saved" });
    expect(await readArchived(t, ITEMS_NAME)).toMatchObject({
      _id: before,
      bpmn: replacement.processJson,
      document: postProcessDocument(MODEL_TEXT, parseProcessInput(replacement.processJson)),
      rank: 5,
    });
  });

  it("updates only the stored export and graph when update is chosen, keeping the documentation (T083)", async () => {
    const t = newTest();
    const before = await archive(t, ITEMS_NAME);
    const claude = installClaude();
    const fresh = item(ITEMS_NAME, { update: true, replace: true });
    const jobId = await startAndDrain(t, { items: [fresh] });

    expect((await readItems(t, jobId))[0]).toMatchObject({ status: "updated" });
    expect(generationCalls(claude)).toHaveLength(0);
    expect(await readArchived(t, ITEMS_NAME)).toMatchObject({
      _id: before,
      bpmn: fresh.processJson,
      document: "# Old\n\nHand-written.",
      rank: 2,
      updatedBy: USER,
    });
    const edges = await t.run((ctx) => ctx.db.query("graphEdges").withIndex("by_source", (q) => q.eq("sourceId", before)).collect());
    const expected = extractGraph(fresh.processJson);
    expect(edges.length).toBe(expected.ok ? expected.edges.length : 0);
    expect(await readJob(t, jobId)).toMatchObject({ status: "done" });
  });

  it("generates a new document for a process not yet in the archive even when update is chosen", async () => {
    const t = newTest();
    installClaude();
    const jobId = await startAndDrain(t, { items: [item(ORDERS_NAME, { update: true })] });

    expect((await readItems(t, jobId))[0]).toMatchObject({ status: "saved" });
    expect(await readArchived(t, ORDERS_NAME)).toMatchObject({ rank: 5 });
  });

  it("skips an archived name and still runs the rest of the job", async () => {
    const t = newTest();
    await archive(t, ITEMS_NAME);
    installClaude();
    const jobId = await startAndDrain(t, { items: [item(ITEMS_NAME), item(ORDERS_NAME)] });

    expect((await readItems(t, jobId)).map((row) => row.status)).toEqual(["skipped", "saved"]);
    expect(await readArchived(t, ORDERS_NAME)).toMatchObject({ rank: 5 });
    expect(await readJob(t, jobId)).toMatchObject({ status: "done" });
  });

  it.each([
    ["an empty reply", (): FakeReply => ({ text: "" }), "Claude returned an empty document"],
    [
      "a thrown error",
      (): FakeReply => {
        throw new Error("Claude is down");
      },
      "Claude is down",
    ],
  ])("records an error when a run fails with %s, and still saves the next process", async (_label, failure, message) => {
    const t = newTest();
    installClaude((n) => (n === 0 ? failure() : { text: MODEL_TEXT }));
    const jobId = await startAndDrain(t, { items: [item(ITEMS_NAME), item(ORDERS_NAME)] });

    const rows = await readItems(t, jobId);
    expect(rows[0]).toMatchObject({ status: "error", error: message });
    expect(rows[1]).toMatchObject({ status: "saved" });
    expect(await readArchived(t, ITEMS_NAME)).toBeNull();
    expect(await readArchived(t, ORDERS_NAME)).toMatchObject({ rank: 5 });
    expect(await readJob(t, jobId)).toMatchObject({ status: "done" });
  });

  it("saves a run cut off at the output limit and keeps its note on the item", async () => {
    const t = newTest();
    installClaude(() => ({ text: MODEL_TEXT, stopReason: "max_tokens" }));
    const jobId = await startAndDrain(t, { items: [item(ITEMS_NAME)] });

    expect((await readItems(t, jobId))[0]).toMatchObject({
      status: "saved",
      error: "Document was cut off at the output limit",
    });
    expect(await readArchived(t, ITEMS_NAME)).toMatchObject({ rank: 5 });
  });

  it("records the budget stop on the item when the month's Claude budget is spent", async () => {
    const t = newTest();
    const claude = installClaude();
    await t.run((ctx) => ctx.db.insert("spend", { month: currentMonth(), costUsd: 1e9, calls: 1 }));
    const jobId = await startAndDrain(t, { items: [item(ITEMS_NAME)] });

    expect((await readItems(t, jobId))[0]).toMatchObject({
      status: "error",
      error: expect.stringMatching(/^Monthly Claude budget reached/),
    });
    // The budget check runs before any call is made.
    expect(claude.calls).toHaveLength(0);
    expect(await readArchived(t, ITEMS_NAME)).toBeNull();
    expect(await readJob(t, jobId)).toMatchObject({ status: "done" });
  });

  it("records an error for a process whose run cannot start, and runs the rest", async () => {
    const t = newTest();
    installClaude();
    const jobId = await t.run(async (ctx) => {
      const jobId = await ctx.db.insert("importJobs", { userId: USER, status: "running", createdAt: 1 });
      await ctx.db.insert("importItems", {
        jobId,
        userId: USER,
        ordinal: 0,
        name: "Too Long API",
        processJson: "a".repeat(900_001),
        replace: false,
        status: "queued",
      });
      await ctx.db.insert("importItems", {
        jobId,
        userId: USER,
        ordinal: 1,
        name: ITEMS_NAME,
        processJson: sampleExport(ITEMS_NAME, "Second."),
        replace: false,
        status: "queued",
      });
      return jobId;
    });
    await runScheduled(t, () => t.mutation(internal.processImport.runNext, { jobId }));

    const rows = await readItems(t, jobId);
    expect(rows[0]).toMatchObject({
      status: "error",
      error: "Process JSON must be at most 900000 characters",
    });
    expect(rows[1]).toMatchObject({ status: "saved" });
    expect(await readJob(t, jobId)).toMatchObject({ status: "done" });
  });

  it("does nothing once the job is done", async () => {
    const t = newTest();
    const claude = installClaude();
    const jobId = await t.run(async (ctx) => {
      const jobId = await ctx.db.insert("importJobs", { userId: USER, status: "done", createdAt: 1 });
      await ctx.db.insert("importItems", {
        jobId,
        userId: USER,
        ordinal: 0,
        name: ITEMS_NAME,
        processJson: sampleExport(ITEMS_NAME, "Queued."),
        replace: false,
        status: "queued",
      });
      return jobId;
    });
    await t.mutation(internal.processImport.runNext, { jobId });

    expect((await readItems(t, jobId))[0]).toMatchObject({ status: "queued" });
    expect(claude.calls).toHaveLength(0);
  });

  it("ignores a generation that did not come from an import", async () => {
    const t = newTest();
    const generationId = await t.run((ctx) =>
      ctx.db.insert("generations", {
        userId: USER,
        processName: ITEMS_NAME,
        input: "{}",
        status: "done",
        text: "# Doc",
        document: "# Doc",
        exampleNames: [],
        createdAt: 1,
      }),
    );
    await t.mutation(internal.processImport.onGenerationDone, { generationId });
    expect(await readArchived(t, ITEMS_NAME)).toBeNull();
  });

  it("ignores a generation whose item is no longer running", async () => {
    const t = newTest();
    const jobId = await t.run((ctx) => ctx.db.insert("importJobs", { userId: USER, status: "running", createdAt: 1 }));
    const itemId = await t.run((ctx) =>
      ctx.db.insert("importItems", {
        jobId,
        userId: USER,
        ordinal: 0,
        name: ITEMS_NAME,
        processJson: sampleExport(ITEMS_NAME, "Stale."),
        replace: false,
        status: "error",
        error: "Earlier failure",
      }),
    );
    const generationId = await t.run((ctx) =>
      ctx.db.insert("generations", {
        userId: USER,
        processName: ITEMS_NAME,
        input: "{}",
        status: "done",
        text: "# Doc",
        document: "# Doc",
        exampleNames: [],
        createdAt: 1,
        importItemId: itemId,
      }),
    );
    await t.mutation(internal.processImport.onGenerationDone, { generationId });

    expect(await readArchived(t, ITEMS_NAME)).toBeNull();
    expect((await readItems(t, jobId))[0]).toMatchObject({ status: "error", error: "Earlier failure" });
  });

  it("saves the same documents as before, with each run's export read from its payload row", async () => {
    const t = newTest();
    installClaude();
    const items = [item(ITEMS_NAME), item(ORDERS_NAME)];
    const jobId = await startAndDrain(t, { items });

    for (const row of await readItems(t, jobId)) expect(row).not.toHaveProperty("processJson");
    for (const source of items) {
      const input = parseProcessInput(source.processJson);
      expect(await readArchived(t, source.name)).toMatchObject({
        description: input.description,
        bpmn: source.processJson,
        document: postProcessDocument(MODEL_TEXT, input),
        rank: 5,
      });
    }
  });

  it("keeps a running item's payload until its document is saved, then deletes it", async () => {
    const t = newTest();
    installClaude();
    const jobId = await startOnly(t, { items: [item(ITEMS_NAME)] });
    expect(await readPayloads(t)).toHaveLength(1);

    // The run starts and is then finished inside one frozen-timer block, so its scheduled work is found.
    vi.useFakeTimers();
    try {
      await t.mutation(internal.processImport.runNext, { jobId });
      expect((await readItems(t, jobId))[0]).toMatchObject({ status: "running" });
      expect(await readPayloads(t)).toHaveLength(1);
      // 10 ms steps: jumping to the 15-minute stuck-run check (round 23) would fire it while a run is still going.
      await t.finishAllScheduledFunctions(() => vi.advanceTimersByTime(10));
    } finally {
      vi.useRealTimers();
    }
    expect((await readItems(t, jobId))[0]).toMatchObject({ status: "saved" });
    expect(await readPayloads(t)).toEqual([]);
  });

  it("deletes the payload of an item that is skipped or updated", async () => {
    const t = newTest();
    installClaude();
    await archive(t, ITEMS_NAME);
    await archive(t, ORDERS_NAME);
    const jobId = await startAndDrain(t, { items: [item(ITEMS_NAME), item(ORDERS_NAME, { update: true })] });

    expect((await readItems(t, jobId)).map((row) => row.status)).toEqual(["skipped", "updated"]);
    expect(await readPayloads(t)).toEqual([]);
  });

  it("deletes the payload of an item whose run cannot start", async () => {
    const t = newTest();
    installClaude();
    const jobId = await t.run(async (ctx) => {
      const jobId = await ctx.db.insert("importJobs", { userId: USER, status: "running", createdAt: 1 });
      const itemId = await ctx.db.insert("importItems", {
        jobId,
        userId: USER,
        ordinal: 0,
        name: "Too Long API",
        replace: false,
        status: "queued",
      });
      await ctx.db.insert("importPayloads", { itemId, processJson: "a".repeat(900_001) });
      return jobId;
    });
    await runScheduled(t, () => t.mutation(internal.processImport.runNext, { jobId }));

    expect((await readItems(t, jobId))[0]).toMatchObject({
      status: "error",
      error: "Process JSON must be at most 900000 characters",
    });
    expect(await readPayloads(t)).toEqual([]);
  });

  it("deletes the payload of an item whose run ends in an error", async () => {
    const t = newTest();
    installClaude(() => ({ text: "" }));
    const jobId = await startAndDrain(t, { items: [item(ITEMS_NAME)] });

    expect((await readItems(t, jobId))[0]).toMatchObject({ status: "error", error: "Claude returned an empty document" });
    expect(await readPayloads(t)).toEqual([]);
  });

  it("runs an item from before round 20 from the processJson on its own row", async () => {
    const t = newTest();
    installClaude();
    const jobId = await oldStyleJob(t);
    await runScheduled(t, () => t.mutation(internal.processImport.runNext, { jobId }));

    expect((await readItems(t, jobId))[0]).toMatchObject({ status: "saved" });
    expect(await readArchived(t, ITEMS_NAME)).toMatchObject({
      bpmn: sampleExport(ITEMS_NAME, "Old row."),
      description: parseProcessInput(sampleExport(ITEMS_NAME, "Old row.")).description,
      rank: 5,
    });
    expect(await readJob(t, jobId)).toMatchObject({ status: "done" });
  });

  it("updates an archived process from an item from before round 20 without a payload row", async () => {
    const t = newTest();
    const before = await archive(t, ITEMS_NAME);
    const jobId = await oldStyleJob(t, true);
    await runScheduled(t, () => t.mutation(internal.processImport.runNext, { jobId }));

    expect((await readItems(t, jobId))[0]).toMatchObject({ status: "updated" });
    expect(await readArchived(t, ITEMS_NAME)).toMatchObject({
      _id: before,
      bpmn: sampleExport(ITEMS_NAME, "Old row."),
      document: "# Old\n\nHand-written.",
      rank: 2,
    });
  });

  it("records an error for an item with no export in either place, and runs the rest of the job", async () => {
    const t = newTest();
    installClaude();
    await archive(t, ITEMS_NAME);
    const jobId = await t.run(async (ctx) => {
      const jobId = await ctx.db.insert("importJobs", { userId: USER, status: "running", createdAt: 1 });
      await ctx.db.insert("importItems", {
        jobId,
        userId: USER,
        ordinal: 0,
        name: ITEMS_NAME,
        replace: false,
        update: true,
        status: "queued",
      });
      await ctx.db.insert("importItems", {
        jobId,
        userId: USER,
        ordinal: 1,
        name: ORDERS_NAME,
        replace: false,
        status: "queued",
      });
      const thirdId = await ctx.db.insert("importItems", {
        jobId,
        userId: USER,
        ordinal: 2,
        name: "Third API",
        replace: false,
        status: "queued",
      });
      await ctx.db.insert("importPayloads", { itemId: thirdId, processJson: sampleExport("Third API", "Third.") });
      return jobId;
    });
    await runScheduled(t, () => t.mutation(internal.processImport.runNext, { jobId }));

    const rows = await readItems(t, jobId);
    expect(rows.map((row) => [row.status, row.error])).toEqual([
      ["error", `The export of "${ITEMS_NAME}" is missing`],
      ["error", `The export of "${ORDERS_NAME}" is missing`],
      ["saved", undefined],
    ]);
    expect(await readPayloads(t)).toEqual([]);
    expect(await readJob(t, jobId)).toMatchObject({ status: "done" });
  });
});

describe("get and latest", () => {
  it("requires sign-in to read a job", async () => {
    const t = newTest();
    await expect(t.query(api.processImport.latest, {})).rejects.toThrow("Not signed in");
  });

  it("returns the caller's own job with its items in ordinal order and without processJson", async () => {
    const t = newTest();
    const jobId = await startOnly(t, { items: [item(ITEMS_NAME), item(ORDERS_NAME)] });
    const view = await asUser(t).query(api.processImport.get, { jobId });

    expect(view?.job._id).toBe(jobId);
    expect(view?.items.map((row) => row.name)).toEqual([ITEMS_NAME, ORDERS_NAME]);
    for (const row of view?.items ?? []) expect(row).not.toHaveProperty("processJson");
  });

  it("returns null from get for another user's job", async () => {
    const t = newTest();
    const jobId = await startOnly(t, { items: [item(ITEMS_NAME)] });
    expect(await asUser(t, OTHER).query(api.processImport.get, { jobId })).toBeNull();
  });

  it("returns null from latest when the caller has no job", async () => {
    const t = newTest();
    await startOnly(t, { items: [item(ITEMS_NAME)] });
    expect(await asUser(t, OTHER).query(api.processImport.latest, {})).toBeNull();
  });

  it("returns latest in the same view shape, without processJson", async () => {
    const t = newTest();
    const specId = await seedSpec(t, USER);
    const jobId = await startOnly(t, { specId, items: [item(ITEMS_NAME), item(ORDERS_NAME)] });
    const view = await asUser(t).query(api.processImport.latest, { specId });

    expect(view?.job._id).toBe(jobId);
    expect(view?.items.map((row) => row.name)).toEqual([ITEMS_NAME, ORDERS_NAME]);
    for (const row of view?.items ?? []) expect(row).not.toHaveProperty("processJson");
  });

  it("returns the same view whether or not the job's payload rows exist, so progress reads no export", async () => {
    const t = newTest();
    const jobId = await startOnly(t, { items: [item(ITEMS_NAME), item(ORDERS_NAME)] });
    const withPayloads = await asUser(t).query(api.processImport.get, { jobId });
    expect(await readPayloads(t)).toHaveLength(2);

    await t.run(async (ctx) => {
      for (const row of await ctx.db.query("importPayloads").collect()) await ctx.db.delete(row._id);
    });
    expect(await asUser(t).query(api.processImport.get, { jobId })).toEqual(withPayloads);
    expect(await asUser(t).query(api.processImport.latest, {})).toEqual(withPayloads);
  });

  it("picks the caller's newest job for the spec, matching no spec when none is given", async () => {
    const t = newTest();
    const specA = await seedSpec(t, USER);
    const specB = await seedSpec(t, USER);
    await seedJob(t, USER, 100, specA);
    const newestA = await seedJob(t, USER, 200, specA);
    const jobB = await seedJob(t, USER, 300, specB);
    const withoutSpec = await seedJob(t, USER, 400);
    await seedJob(t, OTHER, 500, specA);
    const user = asUser(t);

    expect((await user.query(api.processImport.latest, { specId: specA }))?.job._id).toBe(newestA);
    expect((await user.query(api.processImport.latest, { specId: specB }))?.job._id).toBe(jobB);
    expect((await user.query(api.processImport.latest, {}))?.job._id).toBe(withoutSpec);
  });

  it("looks only at the 20 newest jobs", async () => {
    const t = newTest();
    const spec = await seedSpec(t, USER);
    const older = await seedJob(t, USER, 1, spec);
    for (let i = 0; i < 19; i++) await seedJob(t, USER, 10 + i);
    // The spec's job is the 20th newest: still found.
    expect((await asUser(t).query(api.processImport.latest, { specId: spec }))?.job._id).toBe(older);

    // One more newer job pushes it to the 21st: not found.
    await seedJob(t, USER, 100);
    expect(await asUser(t).query(api.processImport.latest, { specId: spec })).toBeNull();
  });
});
