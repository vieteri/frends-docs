import { v } from "convex/values";
import { internalMutation, internalQuery, query, type QueryCtx } from "./_generated/server";
import { usageKind } from "./schema";
import { requireUserId } from "./lib/auth";
import { internal } from "./_generated/api";
import { costBreakdown } from "./lib/claude";
import type { Id } from "./_generated/dataModel";

export const DEFAULT_MONTHLY_BUDGET_USD = 180;
export const RATE_LIMIT_PER_MINUTE = 10;

export function currentMonth(now = Date.now()): string {
  return new Date(now).toISOString().slice(0, 7);
}

export function monthlyBudgetUsd(): number {
  const raw = Number(process.env.CLAUDE_MONTHLY_BUDGET_USD);
  return Number.isFinite(raw) && raw > 0 ? raw : DEFAULT_MONTHLY_BUDGET_USD;
}

/** Budget + per-user rate limit check, run before every Claude call. */
export const preflight = internalQuery({
  args: { userId: v.string(), kind: v.optional(usageKind) },
  returns: v.union(
    v.object({ ok: v.literal(true) }),
    v.object({ ok: v.literal(false), reason: v.string() }),
  ),
  handler: async (ctx, { userId, kind }) => {
    const now = Date.now();
    const month = currentMonth(now);
    const spend = await ctx.db
      .query("spend")
      .withIndex("by_month", (q) => q.eq("month", month))
      .unique();
    const budget = monthlyBudgetUsd();
    if (spend && spend.costUsd >= budget) {
      return {
        ok: false as const,
        reason: `Monthly Claude budget reached ($${spend.costUsd.toFixed(2)} of $${budget}). It resets next month.`,
      };
    }
    // Background indexing and eval runs are budget-capped but not rate-limited, and don't use up the user's quota.
    if (kind === "index" || kind === "eval" || kind === "agent" || kind === "import") return { ok: true as const };
    const recent = await ctx.db
      .query("usage")
      .withIndex("by_user", (q) => q.eq("userId", userId).gt("at", now - 60_000))
      .filter((q) =>
        q.and(
          q.neq(q.field("kind"), "index"),
          q.neq(q.field("kind"), "eval"),
          q.neq(q.field("kind"), "agent"),
          q.neq(q.field("kind"), "import"),
        ),
      )
      .take(RATE_LIMIT_PER_MINUTE);
    if (recent.length >= RATE_LIMIT_PER_MINUTE) {
      return {
        ok: false as const,
        reason: `Rate limit: at most ${RATE_LIMIT_PER_MINUTE} Claude calls per minute. Try again shortly.`,
      };
    }
    return { ok: true as const };
  },
});

/** Records one Claude call and adds it to the month's spend. */
export const record = internalMutation({
  args: {
    userId: v.string(),
    kind: usageKind,
    model: v.string(),
    inputTokens: v.number(),
    outputTokens: v.number(),
    cacheReadTokens: v.number(),
    cacheWriteTokens: v.number(),
    costUsd: v.number(),
    logStorageId: v.optional(v.id("_storage")),
    inputPreview: v.optional(v.string()),
    outputPreview: v.optional(v.string()),
    stopReason: v.optional(v.string()),
    durationMs: v.optional(v.number()),
    spaceId: v.optional(v.id("spaces")),
  },
  returns: v.null(),
  handler: async (ctx, args) => {
    const at = Date.now();
    const month = currentMonth(at);
    await ctx.db.insert("usage", { ...args, month, at });
    const spend = await ctx.db
      .query("spend")
      .withIndex("by_month", (q) => q.eq("month", month))
      .unique();
    if (spend) {
      await ctx.db.patch(spend._id, {
        costUsd: spend.costUsd + args.costUsd,
        calls: spend.calls + 1,
      });
    } else {
      await ctx.db.insert("spend", { month, costUsd: args.costUsd, calls: 1 });
    }
    return null;
  },
});

/**
 * T011: month-to-date spend vs cap, calls + cost by kind, 20 most recent calls.
 * Requires sign-in.
 */
export const summary = query({
  args: {},
  handler: async (ctx): Promise<{
    month: string;
    budgetUsd: number;
    spentUsd: number;
    calls: number;
    byKind: Array<{ kind: string; calls: number; costUsd: number }>;
    /** Month to date per client space, cost descending; calls recorded before spaces (no spaceId) last, as `spaceId: null, name: null`. */
    bySpace: Array<{ spaceId: Id<"spaces"> | null; name: string | null; calls: number; costUsd: number }>;
    recent: Array<{
      kind: string;
      model: string;
      inputTokens: number;
      outputTokens: number;
      costUsd: number;
      inputCostUsd: number;
      outputCostUsd: number;
      at: number;
    }>;
  }> => {
    await requireUserId(ctx);
    const month = currentMonth();
    const spend = await ctx.db
      .query("spend")
      .withIndex("by_month", (q) => q.eq("month", month))
      .unique();

    // Team-wide: every user's calls count toward the same budget.
    const KIND_ORDER = ["keywords", "index", "answer", "generate", "import", "draft", "evaluate", "graph", "agent", "eval"] as const;
    const rows = await ctx.db
      .query("usage")
      .withIndex("by_month", (q) => q.eq("month", month))
      .take(5000);
    const totals = new Map<string, { calls: number; costUsd: number }>();
    for (const row of rows) {
      const total = totals.get(row.kind) ?? { calls: 0, costUsd: 0 };
      total.calls += 1;
      total.costUsd += row.costUsd;
      totals.set(row.kind, total);
    }
    const byKind = KIND_ORDER.filter((kind) => totals.has(kind)).map((kind) => ({
      kind,
      ...totals.get(kind)!,
    }));

    // Newest first. Separate from the scan above, which is capped at the oldest 5000 rows.
    const newest = await ctx.db
      .query("usage")
      .withIndex("by_month", (q) => q.eq("month", month))
      .order("desc")
      .take(20);

    return {
      month,
      budgetUsd: monthlyBudgetUsd(),
      spentUsd: spend?.costUsd ?? 0,
      calls: spend?.calls ?? 0,
      byKind,
      bySpace: await bySpaceTotals(ctx, rows),
      recent: newest.map((row) => ({
        kind: row.kind,
        model: row.model,
        inputTokens: row.inputTokens,
        outputTokens: row.outputTokens,
        costUsd: row.costUsd,
        ...splitCost(row),
        at: row.at,
      })),
    };
  },
});

/**
 * Calls and cost per client space from the month's rows, cost descending. Rows without a spaceId
 * form the untagged bucket, which is included only when it has rows and always comes last.
 * A space that no longer exists is listed under the name "—".
 */
async function bySpaceTotals(
  ctx: QueryCtx,
  rows: Array<{ spaceId?: Id<"spaces">; costUsd: number }>,
): Promise<Array<{ spaceId: Id<"spaces"> | null; name: string | null; calls: number; costUsd: number }>> {
  const totals = new Map<Id<"spaces">, { calls: number; costUsd: number }>();
  const untagged = { calls: 0, costUsd: 0 };
  for (const row of rows) {
    if (row.spaceId === undefined) {
      untagged.calls += 1;
      untagged.costUsd += row.costUsd;
      continue;
    }
    const total = totals.get(row.spaceId) ?? { calls: 0, costUsd: 0 };
    total.calls += 1;
    total.costUsd += row.costUsd;
    totals.set(row.spaceId, total);
  }
  const named = await Promise.all(
    [...totals].map(async ([spaceId, total]) => {
      const space = await ctx.db.get(spaceId);
      return { spaceId, name: space?.name ?? "—", ...total };
    }),
  );
  named.sort((a, b) => b.costUsd - a.costUsd);
  return untagged.calls > 0 ? [...named, { spaceId: null, name: null, ...untagged }] : named;
}

/** Input vs output share of a recorded call's cost, from its stored tokens. */
function splitCost(row: { model: string; inputTokens: number; outputTokens: number; cacheReadTokens: number; cacheWriteTokens: number }) {
  const { inputUsd, outputUsd } = costBreakdown(row.model, row);
  return { inputCostUsd: inputUsd, outputCostUsd: outputUsd };
}

export const DEFAULT_LOG_RETENTION_DAYS = 90;

export function logRetentionDays(): number {
  const raw = Number(process.env.AI_LOG_RETENTION_DAYS);
  return Number.isFinite(raw) && raw > 0 ? raw : DEFAULT_LOG_RETENTION_DAYS;
}

/** The caller's own Claude calls, newest first, with previews. Requires sign-in. */
export const myCalls = query({
  args: { limit: v.optional(v.number()) },
  handler: async (ctx, { limit }) => {
    const userId = await requireUserId(ctx);
    const rows = await ctx.db
      .query("usage")
      .withIndex("by_user", (q) => q.eq("userId", userId))
      .order("desc")
      .take(Math.min(Math.max(limit ?? 50, 1), 200));
    return rows.map((row) => ({
      _id: row._id,
      kind: row.kind,
      model: row.model,
      inputTokens: row.inputTokens,
      outputTokens: row.outputTokens,
      cacheReadTokens: row.cacheReadTokens,
      costUsd: row.costUsd,
      ...splitCost(row),
      at: row.at,
      durationMs: row.durationMs ?? null,
      stopReason: row.stopReason ?? null,
      inputPreview: row.inputPreview ?? null,
      outputPreview: row.outputPreview ?? null,
      hasLog: row.logStorageId !== undefined,
    }));
  },
});

/**
 * Download URL of one call's full request/response JSON — only for the user who made
 * the call (prompts can contain that user's private API specs). Null otherwise.
 */
export const callLog = query({
  args: { usageId: v.id("usage") },
  returns: v.union(v.null(), v.object({ url: v.string() })),
  handler: async (ctx, { usageId }) => {
    const userId = await requireUserId(ctx);
    const row = await ctx.db.get(usageId);
    if (!row || row.userId !== userId || !row.logStorageId) return null;
    const url = await ctx.storage.getUrl(row.logStorageId);
    return url ? { url } : null;
  },
});

/** Deletes log files older than the retention window (metadata stays). Daily cron; pages itself. */
export const purgeLogs = internalMutation({
  args: {},
  returns: v.object({ purged: v.number() }),
  handler: async (ctx) => {
    const cutoff = Date.now() - logRetentionDays() * 24 * 60 * 60 * 1000;
    const rows = await ctx.db
      .query("usage")
      .withIndex("by_at", (q) => q.lt("at", cutoff))
      .filter((q) => q.neq(q.field("logStorageId"), undefined))
      .take(200);
    for (const row of rows) {
      if (row.logStorageId) await ctx.storage.delete(row.logStorageId);
      await ctx.db.patch(row._id, { logStorageId: undefined, inputPreview: undefined, outputPreview: undefined });
    }
    if (rows.length === 200) await ctx.scheduler.runAfter(0, internal.usage.purgeLogs, {});
    return { purged: rows.length };
  },
});
