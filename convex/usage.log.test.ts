import { convexTest } from "convex-test";
import { afterEach, describe, expect, it, vi } from "vitest";
import { api, internal } from "./_generated/api";
import schema from "./schema";
import { modules } from "./test.setup";
import { installFakeClaude } from "./lib/claude.fake";

let fake: ReturnType<typeof installFakeClaude> | null = null;
afterEach(() => {
  fake?.restore();
  vi.useRealTimers();
  vi.unstubAllEnvs();
});

const newTest = () => convexTest(schema, modules);
type TestClient = ReturnType<typeof newTest>;

async function oneCall(t: TestClient, userId: string) {
  fake = installFakeClaude(() => ({ json: { keywords: ["tilaus"] } }));
  await t.action(internal.testing.keywordsForTest, { userId, text: "Mihin tilaukset lähetetään?" });
  const rows = await t.run((ctx) => ctx.db.query("usage").collect());
  return rows[rows.length - 1]!;
}

describe("AI call log", () => {
  it("L1: stores the full request and response, plus previews and duration", async () => {
    const t = newTest();
    const row = await oneCall(t, "u1");
    expect(row.logStorageId).toBeDefined();
    expect(row.inputPreview).toBe("Mihin tilaukset lähetetään?");
    expect(row.outputPreview).toContain("tilaus");
    expect(row.stopReason).toBe("end_turn");
    expect(typeof row.durationMs).toBe("number");
    const log = await t.run(async (ctx) => JSON.parse(await (await ctx.storage.get(row.logStorageId!))!.text()));
    expect(log).toMatchObject({ version: 1, kind: "keywords" });
    expect(log.request.model).toBe("claude-haiku-5-5");
    expect(log.request.messages[0].content).toBe("Mihin tilaukset lähetetään?");
    expect(log.request.system).toContain("keywords");
    expect(log.response.content[0].text).toContain("tilaus");
    expect(log.response.usage.input_tokens).toBe(1000);
  });

  it("L2: only the caller gets the log; others get null; signed out throws", async () => {
    const t = newTest();
    const row = await oneCall(t, "u1");
    const mine = await t.withIdentity({ subject: "u1|s" }).query(api.usage.callLog, { usageId: row._id });
    expect(mine?.url).toMatch(/^https?:\/\//);
    expect(await t.withIdentity({ subject: "u2|s" }).query(api.usage.callLog, { usageId: row._id })).toBeNull();
    await expect(t.query(api.usage.callLog, { usageId: row._id })).rejects.toThrow(/Not signed in/);
  });

  it("L3: myCalls lists only the caller's calls with previews; summary carries no previews", async () => {
    const t = newTest();
    await oneCall(t, "u1");
    fake?.restore();
    await oneCall(t, "u2");
    const mine = await t.withIdentity({ subject: "u1|s" }).query(api.usage.myCalls, {});
    expect(mine).toHaveLength(1);
    expect(mine[0]).toMatchObject({ kind: "keywords", hasLog: true, inputPreview: "Mihin tilaukset lähetetään?" });
    const summary = await t.withIdentity({ subject: "u1|s" }).query(api.usage.summary, {});
    for (const r of summary.recent) {
      expect(Object.keys(r).sort()).toEqual(["at", "costUsd", "inputCostUsd", "inputTokens", "kind", "model", "outputCostUsd", "outputTokens"]);
    }
  });

  it("L4: purge deletes logs older than the retention window and keeps newer ones", async () => {
    vi.stubEnv("AI_LOG_RETENTION_DAYS", "30");
    const t = newTest();
    const oldRow = await oneCall(t, "u1");
    fake?.restore();
    const newRow = await oneCall(t, "u1");
    await t.run((ctx) => ctx.db.patch(oldRow._id, { at: Date.now() - 31 * 24 * 60 * 60 * 1000 }));
    expect(await t.mutation(internal.usage.purgeLogs, {})).toEqual({ purged: 1 });
    const after = await t.run(async (ctx) => ({ old: await ctx.db.get(oldRow._id), fresh: await ctx.db.get(newRow._id) }));
    expect(after.old?.logStorageId).toBeUndefined();
    expect(after.old?.inputPreview).toBeUndefined();
    expect(after.old?.costUsd).toBe(oldRow.costUsd);
    expect(after.fresh?.logStorageId).toBeDefined();
    expect(await t.run((ctx) => ctx.storage.get(oldRow.logStorageId!))).toBeNull();
  });
});

describe("L6: logging never breaks a call", () => {
  it("returns null (and does not throw) when storage fails", async () => {
    const { storeCallLog } = await import("./lib/claude");
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const ctx = { storage: { store: async () => Promise.reject(new Error("storage down")) } } as unknown as Parameters<typeof storeCallLog>[0];
    const id = await storeCallLog(ctx, {
      kind: "answer",
      request: { model: "claude-haiku-5-5" },
      message: { content: [] } as unknown as Parameters<typeof storeCallLog>[1]["message"],
      durationMs: 1,
      startedAt: Date.now(),
    });
    expect(id).toBeNull();
    expect(warn).toHaveBeenCalled();
    warn.mockRestore();
  });
});
