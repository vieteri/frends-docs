import { convexTest } from "convex-test";
import { afterEach, describe, expect, it, vi } from "vitest";
import { internal } from "./_generated/api";
import schema from "./schema";
import { modules } from "./test.setup";
import { costUsd } from "./lib/claude";
import { currentMonth } from "./usage";

const rec = (userId: string, cost: number) => ({
  userId,
  kind: "answer" as const,
  model: "claude-haiku-5-5",
  inputTokens: 1,
  outputTokens: 1,
  cacheReadTokens: 0,
  cacheWriteTokens: 0,
  costUsd: cost,
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.useRealTimers();
});

describe("costUsd", () => {
  it("prices haiku at the low tier up to 100K prompt tokens", () => {
    const c = costUsd("claude-haiku-5-5", { inputTokens: 10_000, outputTokens: 800, cacheReadTokens: 0, cacheWriteTokens: 0 });
    expect(c).toBeCloseTo(0.001 + 0.0004, 10);
  });
  it("uses the high tier above 100K prompt tokens", () => {
    const c = costUsd("claude-haiku-5-5", { inputTokens: 100_001, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0 });
    expect(c).toBeCloseTo((100_001 * 0.5) / 1e6, 10);
  });
});

describe("budget guard (S9)", () => {
  it("records usage and aggregates month spend", async () => {
    const t = convexTest(schema, modules);
    await t.mutation(internal.usage.record, rec("u1", 0.5));
    await t.mutation(internal.usage.record, rec("u2", 0.25));
    const spend = await t.run((ctx) => ctx.db.query("spend").collect());
    expect(spend).toHaveLength(1);
    expect(spend[0]).toMatchObject({ month: currentMonth(), calls: 2 });
    expect(spend[0]!.costUsd).toBeCloseTo(0.75);
  });

  it("blocks when month spend reaches the cap", async () => {
    vi.stubEnv("CLAUDE_MONTHLY_BUDGET_USD", "1");
    const t = convexTest(schema, modules);
    expect(await t.query(internal.usage.preflight, { userId: "u1" })).toEqual({ ok: true });
    await t.mutation(internal.usage.record, rec("u2", 1));
    const r = await t.query(internal.usage.preflight, { userId: "u1" });
    expect(r.ok).toBe(false);
    expect(r.ok === false && r.reason).toMatch(/Monthly Claude budget reached/);
  });

  it("rate limits a user at 10 calls per minute", async () => {
    const t = convexTest(schema, modules);
    for (let i = 0; i < 10; i++) await t.mutation(internal.usage.record, rec("u1", 0));
    const r = await t.query(internal.usage.preflight, { userId: "u1" });
    expect(r.ok === false && r.reason).toMatch(/Rate limit/);
    expect(await t.query(internal.usage.preflight, { userId: "u2" })).toEqual({ ok: true });
  });

  it("does not rate limit or count background indexing", async () => {
    const t = convexTest(schema, modules);
    for (let i = 0; i < 12; i++) await t.mutation(internal.usage.record, { ...rec("u1", 0), kind: "index" });
    expect(await t.query(internal.usage.preflight, { userId: "u1", kind: "index" })).toEqual({ ok: true });
    expect(await t.query(internal.usage.preflight, { userId: "u1", kind: "answer" })).toEqual({ ok: true });
  });

  it("does not rate limit or count eval runs (still budget-capped)", async () => {
    const t = convexTest(schema, modules);
    for (let i = 0; i < 12; i++) await t.mutation(internal.usage.record, { ...rec("u1", 0), kind: "eval" });
    expect(await t.query(internal.usage.preflight, { userId: "u1", kind: "eval" })).toEqual({ ok: true });
    expect(await t.query(internal.usage.preflight, { userId: "u1", kind: "answer" })).toEqual({ ok: true });
  });
});

describe("costBreakdown", () => {
  it("splits input (incl. cache) and output, and sums to costUsd", async () => {
    const { costBreakdown, costUsd } = await import("./lib/claude");
    const u = { inputTokens: 10_000, outputTokens: 800, cacheReadTokens: 2_000, cacheWriteTokens: 1_000 };
    const b = costBreakdown("claude-haiku-5-5", u);
    expect(b.inputUsd).toBeCloseTo((10_000 * 0.1 + 2_000 * 0.01 + 1_000 * 0.125) / 1e6, 12);
    expect(b.outputUsd).toBeCloseTo((800 * 0.5) / 1e6, 12);
    expect(b.inputUsd + b.outputUsd).toBeCloseTo(costUsd("claude-haiku-5-5", u), 12);
  });
});
