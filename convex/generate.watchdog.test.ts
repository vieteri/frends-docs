import { convexTest } from "convex-test";
import { afterEach, describe, expect, it, vi } from "vitest";
import { api, internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import schema from "./schema";
import { modules } from "./test.setup";
import { installFakeClaude } from "./lib/claude.fake";
import { STUCK_AFTER_MS, STUCK_GENERATION } from "./lib/watchdog";
import fixtureText from "./lib/frendsPrompt.fixture.json?raw";

const newTest = () => convexTest(schema, modules);
type Test = ReturnType<typeof newTest>;

const USER = "user1";
const asUser = (t: Test) => t.withIdentity({ subject: `${USER}|session1` });

const PROCESS_JSON = fixtureText;
const ITEMS_NAME = "Sample Items API";
const ORDERS_NAME = "Sample Orders API";
/** The model's reply for a generation run. */
const MODEL_TEXT = "# Sample Items API\n\nSynthetic document.";

/** A single-export process, as processImport.test.ts builds them. */
function sampleExport(name: string): string {
  return JSON.stringify({
    version: 3,
    name,
    description: `${name} description.`,
    bpmn: '<?xml version="1.0" encoding="UTF-8"?><bpmn:definitions xmlns:bpmn="http://www.omg.org/spec/BPMN/20100524/MODEL" id="Definitions_1"></bpmn:definitions>',
    elementParameters: [],
  });
}

function item(name: string) {
  return { name, processJson: sampleExport(name), replace: false };
}

let fake: ReturnType<typeof installFakeClaude> | null = null;
afterEach(() => {
  fake?.restore();
  fake = null;
  vi.useRealTimers();
});

/**
 * Runs `fn` with timers frozen. Work it schedules waits for the timers, so a test must drain it in
 * the same call: timers scheduled here are dropped when the frozen block ends.
 */
async function withFakeTimers<T>(fn: () => Promise<T>): Promise<T> {
  vi.useFakeTimers();
  try {
    return await fn();
  } finally {
    vi.useRealTimers();
  }
}

/**
 * Runs the work that is due, and the work it queues, but not the 15-minute watchdogs: a run that
 * finishes in time must not be cut short by its watchdog. Each step moves the clock one second, since a
 * timer queued now can sit a millisecond ahead of it. A test fires a watchdog itself when it means to.
 */
function drainDue(t: Test): Promise<void> {
  return t.finishAllScheduledFunctions(() => {
    vi.advanceTimersByTime(1000);
  });
}

/** Claude replies: keyword calls send a plain system string, generation calls the block array. */
function installClaude() {
  fake = installFakeClaude((params) =>
    Array.isArray(params.system) ? { text: MODEL_TEXT } : { json: { keywords: ["sample"] } },
  );
  return fake;
}

/** Starts a standalone run and returns its id; the run and its watchdog stay queued. */
async function startRun(t: Test): Promise<Id<"generations">> {
  return await withFakeTimers(() => asUser(t).mutation(api.generate.start, { processJson: PROCESS_JSON }));
}

async function runOf(t: Test, generationId: Id<"generations">) {
  return await t.run((ctx) => ctx.db.get(generationId));
}

async function setRun(
  t: Test,
  generationId: Id<"generations">,
  fields: Partial<Pick<Doc<"generations">, "status" | "text" | "document" | "error">>,
): Promise<void> {
  await t.run((ctx) => ctx.db.patch(generationId, fields));
}

/** Scheduled functions with this name that have not run yet. */
async function pendingNamed(t: Test, name: string) {
  const jobs = await t.run((ctx) => ctx.db.system.query("_scheduled_functions").collect());
  return jobs.filter((job) => job.name === name && job.state.kind === "pending");
}

/** Cancels queued runs of `name` whose first argument is this generation: a run whose action was killed. */
async function cancelRunOf(t: Test, generationId: Id<"generations">): Promise<void> {
  await t.run(async (ctx) => {
    const jobs = await ctx.db.system.query("_scheduled_functions").collect();
    for (const job of jobs) {
      const args = job.args[0] as { generationId?: Id<"generations"> } | undefined;
      if (job.name === "generate:run" && job.state.kind === "pending" && args?.generationId === generationId) {
        await ctx.scheduler.cancel(job._id);
      }
    }
  });
}

async function itemAt(t: Test, jobId: Id<"importJobs">, ordinal: number): Promise<Doc<"importItems">> {
  const items = await t.run((ctx) =>
    ctx.db
      .query("importItems")
      .withIndex("by_job", (q) => q.eq("jobId", jobId))
      .collect(),
  );
  const found = items.find((row) => row.ordinal === ordinal);
  if (!found) throw new Error(`no import item at ordinal ${ordinal}`);
  return found;
}

async function jobOf(t: Test, jobId: Id<"importJobs">) {
  return await t.run((ctx) => ctx.db.get(jobId));
}

describe("generate watchdog: scheduling", () => {
  it("schedules expireIfStuck for the run STUCK_AFTER_MS after it is started", async () => {
    const t = newTest();
    const { generationId, before } = await withFakeTimers(async () => {
      const before = Date.now();
      const generationId = await asUser(t).mutation(api.generate.start, { processJson: PROCESS_JSON });
      return { generationId, before };
    });

    const watchdogs = await pendingNamed(t, "generate:expireIfStuck");
    expect(watchdogs).toHaveLength(1);
    expect(watchdogs[0]?.args).toEqual([{ generationId }]);
    const delay = watchdogs[0]!.scheduledTime - before;
    expect(delay).toBeGreaterThanOrEqual(STUCK_AFTER_MS - 1000);
    expect(delay).toBeLessThanOrEqual(STUCK_AFTER_MS + 1000);
  });
});

describe("generate watchdog: expireIfStuck", () => {
  it.each(["pending", "running"] as const)(
    "marks a %s run as an error with the stuck message",
    async (status) => {
      const t = newTest();
      const generationId = await startRun(t);
      await setRun(t, generationId, { status });

      await t.mutation(internal.generate.expireIfStuck, { generationId });

      expect(await runOf(t, generationId)).toMatchObject({ status: "error", error: STUCK_GENERATION });
    },
  );

  it("leaves a done run unchanged", async () => {
    const t = newTest();
    const generationId = await startRun(t);
    await setRun(t, generationId, { status: "done", text: MODEL_TEXT, document: MODEL_TEXT });
    const before = await runOf(t, generationId);

    await t.mutation(internal.generate.expireIfStuck, { generationId });

    expect(await runOf(t, generationId)).toEqual(before);
  });

  it("leaves a failed run's own error unchanged", async () => {
    const t = newTest();
    const generationId = await startRun(t);
    await setRun(t, generationId, { status: "error", error: "Claude declined this request. Try rephrasing it." });
    const before = await runOf(t, generationId);

    await t.mutation(internal.generate.expireIfStuck, { generationId });

    expect(await runOf(t, generationId)).toEqual(before);
  });

  it("queues no import notification for a standalone run", async () => {
    const t = newTest();
    const generationId = await startRun(t);
    await setRun(t, generationId, { status: "running" });

    await t.mutation(internal.generate.expireIfStuck, { generationId });

    expect(await pendingNamed(t, "processImport:onGenerationDone")).toHaveLength(0);
  });

  it("does nothing when the run has been deleted", async () => {
    const t = newTest();
    const generationId = await startRun(t);
    await t.run((ctx) => ctx.db.delete(generationId));

    await expect(t.mutation(internal.generate.expireIfStuck, { generationId })).resolves.toBeNull();
  });
});

describe("generate watchdog: a stuck import item", () => {
  it("marks the stuck item as an error and starts the next item", async () => {
    const t = newTest();
    const claude = installClaude();
    const jobId = await withFakeTimers(() =>
      asUser(t).mutation(api.processImport.start, { items: [item(ITEMS_NAME), item(ORDERS_NAME)] }),
    );
    // Item 1 starts, and its action is killed before it reports an end: its run stays running.
    await withFakeTimers(() => t.mutation(internal.processImport.runNext, { jobId }));
    const stuck = (await itemAt(t, jobId, 0)).generationId!;
    await setRun(t, stuck, { status: "running" });
    await cancelRunOf(t, stuck);

    await withFakeTimers(async () => {
      await t.mutation(internal.generate.expireIfStuck, { generationId: stuck });
      await drainDue(t);
    });

    expect(await itemAt(t, jobId, 0)).toMatchObject({ status: "error", error: STUCK_GENERATION });
    // Item 2 moved on and ran to the end; the killed run never called Claude.
    expect(await itemAt(t, jobId, 1)).toMatchObject({ status: "saved" });
    expect(await jobOf(t, jobId)).toMatchObject({ status: "done" });
    expect(claude.calls.filter((call) => Array.isArray(call.params.system))).toHaveLength(1);
  });

  it("does not notify the import again when a finished item's watchdog fires", async () => {
    const t = newTest();
    installClaude();
    const jobId = await withFakeTimers(() =>
      asUser(t).mutation(api.processImport.start, { items: [item(ITEMS_NAME)] }),
    );
    await withFakeTimers(() => t.mutation(internal.processImport.runNext, { jobId }));
    const generationId = (await itemAt(t, jobId, 0)).generationId!;

    await withFakeTimers(async () => {
      // The run finishes, which queues one notification to the import.
      await t.mutation(internal.generate.finish, { generationId, text: MODEL_TEXT, document: MODEL_TEXT });
      // Its watchdog fires afterwards and must leave the finished run alone, queuing nothing more.
      await t.mutation(internal.generate.expireIfStuck, { generationId });
      expect(await pendingNamed(t, "processImport:onGenerationDone")).toHaveLength(1);
      await drainDue(t);
    });

    expect(await runOf(t, generationId)).toMatchObject({ status: "done" });
    expect(await itemAt(t, jobId, 0)).toMatchObject({ status: "saved" });
    expect(await jobOf(t, jobId)).toMatchObject({ status: "done" });
  });
});

describe("generate watchdog: a late finish (lead)", () => {
  it("finish after the watchdog clears the stuck note", async () => {
    const t = newTest();
    const generationId = await startRun(t);
    await setRun(t, generationId, { status: "running" });
    await t.mutation(internal.generate.expireIfStuck, { generationId });
    expect((await runOf(t, generationId))?.error).toBe(STUCK_GENERATION);

    await t.mutation(internal.generate.finish, { generationId, text: "# Doc", document: "# Doc" });
    const row = await runOf(t, generationId);
    expect([row?.status, row?.error]).toEqual(["done", undefined]);
  });
});
