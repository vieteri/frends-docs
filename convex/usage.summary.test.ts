import { convexTest } from "convex-test";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { api, internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import schema from "./schema";
import { modules } from "./test.setup";
import { currentMonth } from "./usage";

const rec = (
  userId: string,
  kind: "keywords" | "index" | "answer" | "generate" | "evaluate",
  costUsd: number,
  overrides: { inputTokens?: number; outputTokens?: number } = {},
) => ({
  userId,
  kind,
  model: "claude-haiku-5-5",
  inputTokens: overrides.inputTokens ?? 1,
  outputTokens: overrides.outputTokens ?? 1,
  cacheReadTokens: 0,
  cacheWriteTokens: 0,
  costUsd,
});

const asUser = (t: ReturnType<typeof convexTest>) => t.withIdentity({ subject: "user1|session1" });

// Mid-month, so every fake timestamp below stays in the same UTC month.
const BASE = Date.UTC(2026, 5, 15, 12, 0, 0);

beforeEach(() => {
  // Empty string makes monthlyBudgetUsd() fall back to the default (180).
  vi.stubEnv("CLAUDE_MONTHLY_BUDGET_USD", "");
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.useRealTimers();
});

describe("usage.summary (S2, S10)", () => {
  it("throws Not signed in for a signed-out caller", async () => {
    const t = convexTest(schema, modules);
    await expect(t.query(api.usage.summary, {})).rejects.toThrow(/Not signed in/);
  });

  it("returns zeros and empty arrays for a month with no calls", async () => {
    const t = convexTest(schema, modules);
    const result = await asUser(t).query(api.usage.summary, {});
    expect(result).toEqual({
      month: currentMonth(),
      budgetUsd: 180,
      spentUsd: 0,
      calls: 0,
      byKind: [],
      bySpace: [],
      recent: [],
    });
  });

  it("aggregates calls and cost by kind across all users", async () => {
    const t = convexTest(schema, modules);
    await t.mutation(internal.usage.record, rec("user2", "answer", 0.5));
    await t.mutation(internal.usage.record, rec("user3", "answer", 0.25));
    await t.mutation(internal.usage.record, rec("user1", "keywords", 0.1));
    await t.mutation(internal.usage.record, rec("user3", "evaluate", 0.2));

    const result = await asUser(t).query(api.usage.summary, {});

    expect(result.calls).toBe(4);
    expect(result.spentUsd).toBeCloseTo(1.05, 10);
    // Team-wide: user1 sees calls recorded by user2 and user3. Kinds without rows are omitted.
    expect(result.byKind.map((k) => ({ kind: k.kind, calls: k.calls }))).toEqual([
      { kind: "keywords", calls: 1 },
      { kind: "answer", calls: 2 },
      { kind: "evaluate", calls: 1 },
    ]);
    const answer = result.byKind.find((k) => k.kind === "answer");
    expect(answer!.costUsd).toBeCloseTo(0.75, 10);
    expect(result.byKind.find((k) => k.kind === "keywords")!.costUsd).toBeCloseTo(0.1, 10);
    expect(result.byKind.find((k) => k.kind === "evaluate")!.costUsd).toBeCloseTo(0.2, 10);
  });

  it("lists recent calls newest first and caps them at 20", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    const t = convexTest(schema, modules);
    for (let i = 0; i < 25; i++) {
      vi.setSystemTime(BASE + i * 1000);
      await t.mutation(internal.usage.record, rec("user1", "answer", 0.01, { inputTokens: i }));
    }

    const result = await asUser(t).query(api.usage.summary, {});

    expect(result.recent).toHaveLength(20);
    // inputTokens doubles as the insertion index, so the newest call is 24 and the oldest shown is 5.
    expect(result.recent.map((r) => r.inputTokens)).toEqual(
      Array.from({ length: 20 }, (_, i) => 24 - i),
    );
    const ats = result.recent.map((r) => r.at);
    expect([...ats].sort((a, b) => b - a)).toEqual(ats);
  });

  it("returns only the public fields for recent calls", async () => {
    const t = convexTest(schema, modules);
    await t.mutation(internal.usage.record, rec("user9", "generate", 0.3, { inputTokens: 7, outputTokens: 3 }));

    const result = await asUser(t).query(api.usage.summary, {});

    expect(result.recent).toHaveLength(1);
    expect(Object.keys(result.recent[0]!).sort()).toEqual(
      ["at", "costUsd", "inputCostUsd", "inputTokens", "kind", "model", "outputCostUsd", "outputTokens"],
    );
    expect(result.recent[0]).toMatchObject({
      kind: "generate",
      model: "claude-haiku-5-5",
      inputTokens: 7,
      outputTokens: 3,
      costUsd: 0.3,
    });
  });

  it("excludes calls recorded in an earlier month", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    const t = convexTest(schema, modules);
    vi.setSystemTime(Date.UTC(2026, 4, 20, 12, 0, 0));
    await t.mutation(internal.usage.record, rec("user1", "index", 5));
    vi.setSystemTime(BASE);
    await t.mutation(internal.usage.record, rec("user1", "answer", 0.4));

    const result = await asUser(t).query(api.usage.summary, {});

    expect(result.month).toBe("2026-06");
    expect(result.calls).toBe(1);
    expect(result.spentUsd).toBeCloseTo(0.4, 10);
    expect(result.byKind.map((k) => k.kind)).toEqual(["answer"]);
    expect(result.recent).toHaveLength(1);
  });

  it("reports the budget from CLAUDE_MONTHLY_BUDGET_USD", async () => {
    vi.stubEnv("CLAUDE_MONTHLY_BUDGET_USD", "50");
    const t = convexTest(schema, modules);
    await t.mutation(internal.usage.record, rec("user1", "answer", 12.5));

    const result = await asUser(t).query(api.usage.summary, {});

    expect(result.budgetUsd).toBe(50);
    expect(result.spentUsd).toBeCloseTo(12.5, 10);
  });

  it("falls back to the default budget when the env value is not a positive number", async () => {
    vi.stubEnv("CLAUDE_MONTHLY_BUDGET_USD", "-5");
    const t = convexTest(schema, modules);

    const result = await asUser(t).query(api.usage.summary, {});

    expect(result.budgetUsd).toBe(180);
  });
});

describe("usage.summary bySpace (S8)", () => {
  // Fixed clock inside one UTC month, so the rows below fall in the month the query reads.
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(BASE);
  });

  const makeSpace = (t: ReturnType<typeof convexTest>, name: string) =>
    t.run((ctx) => ctx.db.insert("spaces", { name, createdAt: BASE, createdBy: "user1" }));

  // Rows go in directly so each test controls the spaceId, month and cost. Untagged = no spaceId.
  const insertUsage = (
    t: ReturnType<typeof convexTest>,
    row: { costUsd: number; spaceId?: Id<"spaces">; month?: string; at?: number },
  ) =>
    t.run((ctx) =>
      ctx.db.insert("usage", {
        userId: "user1",
        kind: "answer",
        model: "claude-haiku-5-5",
        inputTokens: 1,
        outputTokens: 1,
        cacheReadTokens: 0,
        cacheWriteTokens: 0,
        costUsd: row.costUsd,
        month: row.month ?? currentMonth(BASE),
        at: row.at ?? BASE,
        ...(row.spaceId ? { spaceId: row.spaceId } : {}),
      }),
    );

  it("lists each space with its calls and cost, cost descending, untagged last", async () => {
    const t = convexTest(schema, modules);
    const alpha = await makeSpace(t, "Alpha");
    const beta = await makeSpace(t, "Beta");
    await makeSpace(t, "Empty");
    await insertUsage(t, { spaceId: alpha, costUsd: 0.1 });
    await insertUsage(t, { spaceId: alpha, costUsd: 0.2 });
    await insertUsage(t, { spaceId: beta, costUsd: 0.5 });
    // The untagged bucket costs more than either space, but still comes last.
    await insertUsage(t, { costUsd: 0.9 });
    await insertUsage(t, { costUsd: 0.1 });

    const result = await asUser(t).query(api.usage.summary, {});

    expect(result.bySpace.map((r) => [r.spaceId, r.name, r.calls])).toEqual([
      [beta, "Beta", 1],
      [alpha, "Alpha", 2],
      [null, null, 2],
    ]);
    expect(result.bySpace[0]!.costUsd).toBeCloseTo(0.5, 10);
    expect(result.bySpace[1]!.costUsd).toBeCloseTo(0.3, 10);
    expect(result.bySpace[2]!.costUsd).toBeCloseTo(1, 10);
  });

  it("leaves out calls from an earlier month, even when they belong to a space", async () => {
    const t = convexTest(schema, modules);
    const alpha = await makeSpace(t, "Alpha");
    await insertUsage(t, { spaceId: alpha, costUsd: 0.1 });
    await insertUsage(t, { spaceId: alpha, costUsd: 9, month: "2026-05", at: Date.UTC(2026, 4, 20, 12) });

    const result = await asUser(t).query(api.usage.summary, {});

    expect(result.bySpace).toEqual([
      { spaceId: alpha, name: "Alpha", calls: 1, costUsd: expect.any(Number) },
    ]);
    expect(result.bySpace[0]!.costUsd).toBeCloseTo(0.1, 10);
  });

  it("lists a deleted space under the name —", async () => {
    const t = convexTest(schema, modules);
    const gone = await makeSpace(t, "Gone");
    await insertUsage(t, { spaceId: gone, costUsd: 0.4 });
    await t.run((ctx) => ctx.db.delete(gone));

    const result = await asUser(t).query(api.usage.summary, {});

    expect(result.bySpace).toEqual([{ spaceId: gone, name: "—", calls: 1, costUsd: expect.any(Number) }]);
    expect(result.bySpace[0]!.costUsd).toBeCloseTo(0.4, 10);
  });

  it("gives one untagged row when every call predates spaces", async () => {
    const t = convexTest(schema, modules);
    await insertUsage(t, { costUsd: 0.2 });
    await insertUsage(t, { costUsd: 0.1 });

    const result = await asUser(t).query(api.usage.summary, {});

    expect(result.bySpace).toEqual([{ spaceId: null, name: null, calls: 2, costUsd: expect.any(Number) }]);
    expect(result.bySpace[0]!.costUsd).toBeCloseTo(0.3, 10);
  });
});
