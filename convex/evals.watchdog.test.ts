/** Round 23: an eval run cut off before finishRun is marked an error STUCK_AFTER_MS after it started. */
import { convexTest } from "convex-test";
import { describe, expect, it } from "vitest";
import { internal } from "./_generated/api";
import schema from "./schema";
import { modules } from "./test.setup";
import { STUCK_AFTER_MS, STUCK_EVAL } from "./lib/watchdog";

const setup = () => convexTest(schema, modules);

describe("eval run watchdog", () => {
  it("startRun schedules the check STUCK_AFTER_MS ahead", async () => {
    const t = setup();
    const runId = await t.mutation(internal.evals.startRun, { suite: "s", mode: "pipelinePlus", spaceId: null });
    const jobs = await t.run((ctx) => ctx.db.system.query("_scheduled_functions").collect());
    const check = jobs.find((job) => job.name === "evals:expireIfStuck");
    expect(check?.args[0]).toEqual({ runId });
    expect(check!.scheduledTime - Date.now()).toBeGreaterThan(STUCK_AFTER_MS - 60_000);
  });

  it("marks a running run an error, and a late finish clears the note", async () => {
    const t = setup();
    const runId = await t.mutation(internal.evals.startRun, { suite: "s", mode: "pipelinePlus", spaceId: null });
    await t.mutation(internal.evals.expireIfStuck, { runId });
    let row = await t.run((ctx) => ctx.db.get(runId));
    expect([row?.status, row?.error]).toEqual(["error", STUCK_EVAL]);

    await t.mutation(internal.evals.finishRun, { runId, results: [] });
    row = await t.run((ctx) => ctx.db.get(runId));
    expect([row?.status, row?.error]).toEqual(["done", undefined]);
  });

  it("leaves a finished run alone", async () => {
    const t = setup();
    const runId = await t.mutation(internal.evals.startRun, { suite: "s", mode: "pipelinePlus", spaceId: null });
    await t.mutation(internal.evals.finishRun, { runId, results: [] });
    await t.mutation(internal.evals.expireIfStuck, { runId });
    expect((await t.run((ctx) => ctx.db.get(runId)))?.status).toBe("done");
  });
});
