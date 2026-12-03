import { convexTest } from "convex-test";
import { afterEach, describe, expect, it } from "vitest";
import { internal } from "../_generated/api";
import schema from "../schema";
import { modules } from "../test.setup";
import { installFakeClaude } from "./claude.fake";
import { createTextBuffer } from "./claude";

let fake: ReturnType<typeof installFakeClaude> | null = null;
afterEach(() => fake?.restore());

describe("callClaude via extractQueryKeywords", () => {
  it("normalizes Claude keywords, records usage, never sends sampling params", async () => {
    fake = installFakeClaude(() => ({ json: { keywords: ["Tilaus", "SAP järjestelmä", "tilaus"] } }));
    const t = convexTest(schema, modules);
    const keywords = await t.action(internal.testing.keywordsForTest, { userId: "u1", text: "Mistä tilauksia haetaan?" });
    expect(keywords).toEqual(["tilaus", "sap", "järjestelmä"]);
    expect(fake.calls).toHaveLength(1);
    const p = fake.calls[0]!.params as unknown as Record<string, unknown>;
    expect(p.model).toBe("claude-haiku-5-5");
    expect(p).not.toHaveProperty("temperature");
    expect(p).not.toHaveProperty("top_p");
    expect(p).not.toHaveProperty("top_k");
    const usage = await t.run((ctx) => ctx.db.query("usage").collect());
    expect(usage).toHaveLength(1);
    expect(usage[0]).toMatchObject({ userId: "u1", kind: "keywords" });
  });

  it("refuses before calling Claude when the budget is spent", async () => {
    fake = installFakeClaude(() => ({ json: { keywords: [] } }));
    const t = convexTest(schema, modules);
    await t.run((ctx) => ctx.db.insert("spend", { month: new Date().toISOString().slice(0, 7), costUsd: 999, calls: 1 }));
    await expect(t.action(internal.testing.keywordsForTest, { userId: "u1", text: "x" })).rejects.toThrow(/budget/);
    expect(fake.calls).toHaveLength(0);
  });

  it("throws on refusal", async () => {
    fake = installFakeClaude(() => ({ text: "", stopReason: "refusal" }));
    const t = convexTest(schema, modules);
    await expect(t.action(internal.testing.keywordsForTest, { userId: "u1", text: "x" })).rejects.toThrow(/declined/);
  });
});

describe("createTextBuffer", () => {
  it("flushes all text in order", async () => {
    const out: string[] = [];
    const b = createTextBuffer(async (s) => void out.push(s), 5);
    b.push("a");
    b.push("b");
    await new Promise((r) => setTimeout(r, 20));
    b.push("c");
    await b.done();
    expect(out.join("")).toBe("abc");
  });
});
