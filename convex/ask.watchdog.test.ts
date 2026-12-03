import { convexTest } from "convex-test";
import { afterEach, describe, expect, it, vi } from "vitest";
import { api, internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import schema from "./schema";
import { modules } from "./test.setup";
import { installFakeClaude } from "./lib/claude.fake";
import { STUCK_AFTER_MS, STUCK_ANSWER } from "./lib/watchdog";

const newTest = () => convexTest(schema, modules);
type Test = ReturnType<typeof newTest>;

const USER = "user1";
const asUser = (t: Test) => t.withIdentity({ subject: `${USER}|session1` });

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
 * Runs the work that is due, and the work it queues, but not the 15-minute watchdog: a run that
 * finishes in time must not be cut short by it. Each step moves the clock one second, since a timer
 * queued now can sit a millisecond ahead of it. A test fires the watchdog itself when it means to.
 */
function drainDue(t: Test): Promise<void> {
  return t.finishAllScheduledFunctions(() => {
    vi.advanceTimersByTime(1000);
  });
}

/** Asks a question and returns its id; the answer and its watchdog stay queued. */
async function askOnly(t: Test, question = "Mikä on API?"): Promise<Id<"questions">> {
  return await withFakeTimers(async () => {
    const { questionId } = await asUser(t).mutation(api.ask.ask, { question });
    return questionId;
  });
}

async function rowOf(t: Test, questionId: Id<"questions">) {
  return await t.run((ctx) => ctx.db.get(questionId));
}

/** Writes a question state the way the answer would have left it. */
async function setStatus(
  t: Test,
  questionId: Id<"questions">,
  fields: { status: "pending" | "running" | "done" | "error"; answer?: string; error?: string },
): Promise<void> {
  await t.run((ctx) => ctx.db.patch(questionId, fields));
}

/** Scheduled functions with this name that have not run yet. */
async function pendingNamed(t: Test, name: string) {
  const jobs = await t.run((ctx) => ctx.db.system.query("_scheduled_functions").collect());
  return jobs.filter((job) => job.name === name && job.state.kind === "pending");
}

/** Cancels the queued run of a function, as if its action had been killed before it started. */
async function cancelQueued(t: Test, name: string): Promise<void> {
  await t.run(async (ctx) => {
    const jobs = await ctx.db.system.query("_scheduled_functions").collect();
    for (const job of jobs) {
      if (job.name === name && job.state.kind === "pending") await ctx.scheduler.cancel(job._id);
    }
  });
}

/** One shared chunk that matches "tilaus", so an answer gets as far as its own Claude call. */
async function seedChunk(t: Test): Promise<void> {
  await t.run((ctx) =>
    ctx.db.insert("chunks", {
      sourceType: "document",
      sourceId: "doc-1",
      sourceName: "Laskutus",
      visibility: "shared",
      ordinal: 0,
      heading: "Tilaukset",
      text: "Tilaukset lähetetään SAP-järjestelmään SFTP-yhteyden kautta.",
      summary: "Tilausten lähetys SAP-järjestelmään.",
      keywords: ["tilaus", "sap"],
      searchText: "tilaus tilaukset sap järjestelmään sftp",
    }),
  );
}

describe("ask watchdog: scheduling", () => {
  it("schedules expireIfStuck for the question STUCK_AFTER_MS after it is asked", async () => {
    const t = newTest();
    const { questionId, before } = await withFakeTimers(async () => {
      const before = Date.now();
      const { questionId } = await asUser(t).mutation(api.ask.ask, { question: "Mikä on API?" });
      return { questionId, before };
    });

    const watchdogs = await pendingNamed(t, "ask:expireIfStuck");
    expect(watchdogs).toHaveLength(1);
    expect(watchdogs[0]?.args).toEqual([{ questionId }]);
    const delay = watchdogs[0]!.scheduledTime - before;
    expect(delay).toBeGreaterThanOrEqual(STUCK_AFTER_MS - 1000);
    expect(delay).toBeLessThanOrEqual(STUCK_AFTER_MS + 1000);
  });
});

describe("ask watchdog: expireIfStuck", () => {
  it.each(["pending", "running"] as const)(
    "marks a %s question as an error with the stuck message",
    async (status) => {
      const t = newTest();
      const questionId = await askOnly(t);
      await setStatus(t, questionId, { status, answer: "Osittainen" });

      await t.mutation(internal.ask.expireIfStuck, { questionId });

      expect(await rowOf(t, questionId)).toMatchObject({ status: "error", error: STUCK_ANSWER });
    },
  );

  it("leaves a done question unchanged", async () => {
    const t = newTest();
    const questionId = await askOnly(t);
    await setStatus(t, questionId, { status: "done", answer: "Vastaus." });
    const before = await rowOf(t, questionId);

    await t.mutation(internal.ask.expireIfStuck, { questionId });

    expect(await rowOf(t, questionId)).toEqual(before);
  });

  it("leaves a failed question's own error unchanged", async () => {
    const t = newTest();
    const questionId = await askOnly(t);
    await setStatus(t, questionId, { status: "error", error: "Claude declined this request. Try rephrasing it." });
    const before = await rowOf(t, questionId);

    await t.mutation(internal.ask.expireIfStuck, { questionId });

    expect(await rowOf(t, questionId)).toEqual(before);
  });

  it("does nothing when the question has been deleted", async () => {
    const t = newTest();
    const questionId = await askOnly(t);
    await t.run((ctx) => ctx.db.delete(questionId));

    await expect(t.mutation(internal.ask.expireIfStuck, { questionId })).resolves.toBeNull();
  });
});

describe("ask watchdog: a killed answer", () => {
  it("stays pending until the watchdog fires, then becomes an error", async () => {
    const t = newTest();
    fake = installFakeClaude(() => ({ text: "Vastaus." }));

    const questionId = await withFakeTimers(async () => {
      const { questionId } = await asUser(t).mutation(api.ask.ask, { question: "Mikä on API?" });
      // The answer's action is killed before it writes anything: its queued run never starts.
      await cancelQueued(t, "ask:answer");
      await drainDue(t);
      expect(await rowOf(t, questionId)).toMatchObject({ status: "pending" });
      await t.finishAllScheduledFunctions(vi.runAllTimers);
      return questionId;
    });

    expect(fake.calls).toHaveLength(0);
    expect(await rowOf(t, questionId)).toMatchObject({ status: "error", error: STUCK_ANSWER });
  });

  it("leaves a finished answer as it is when the watchdog fires after it", async () => {
    const t = newTest();
    await seedChunk(t);
    fake = installFakeClaude((_params, i) => (i === 0 ? { json: { keywords: ["tilaus"] } } : { text: "Vastaus." }));

    const { questionId, finished } = await withFakeTimers(async () => {
      const { questionId } = await asUser(t).mutation(api.ask.ask, { question: "Mihin tilauksia lähetetään?" });
      // The answer finishes well inside 15 minutes; only then does the watchdog's time come.
      await drainDue(t);
      const finished = await rowOf(t, questionId);
      await t.finishAllScheduledFunctions(vi.runAllTimers);
      return { questionId, finished };
    });

    expect(finished).toMatchObject({ status: "done", answer: "Vastaus." });
    expect(finished?.error).toBeUndefined();
    expect(await rowOf(t, questionId)).toEqual(finished);
    expect(fake.calls).toHaveLength(2);
  });
});

describe("ask watchdog: a late finish (lead)", () => {
  it("a done patch after the watchdog clears the stuck note", async () => {
    const t = newTest();
    const questionId = await askOnly(t);
    await setStatus(t, questionId, { status: "running" });
    await t.mutation(internal.ask.expireIfStuck, { questionId });
    expect((await rowOf(t, questionId))?.error).toBe(STUCK_ANSWER);

    await t.mutation(internal.ask.patchQuestion, { questionId, fields: { status: "done", answer: "Valmis." } });
    const row = await rowOf(t, questionId);
    expect([row?.status, row?.error]).toEqual(["done", undefined]);
  });
});
