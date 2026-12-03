import { convexTest } from "convex-test";
import { describe, expect, it } from "vitest";
import { api, internal } from "./_generated/api";
import schema from "./schema";
import { modules } from "./test.setup";
import { readySpaces, useSpace } from "./lib/space.testkit";
import { inSpace, scopeForUser } from "./lib/space";
import type { ConvexError } from "convex/values";
import { serverErrors } from "../src/i18n/messages/serverErrors";
import { interpolate } from "../src/i18n/define";

const ME = { subject: "user1|s1" };
const SPEC_ROW = { userId: "user1", specName: "Orders API", fullSpec: "{}", updatedAt: 1, indexStatus: "indexed" as const };

describe("spaces — states and backfill", () => {
  it("is unscoped ('none') before the backfill: scope undefined, list empty, create refused", async () => {
    const t = convexTest(schema, modules);
    const res = await t.withIdentity(ME).query(api.spaces.list, {});
    expect(res).toEqual({ state: "none", current: null, spaces: [] });
    await expect(t.withIdentity(ME).mutation(api.spaces.create, { name: "Acme" })).rejects.toThrow(/not set up/);
    expect((await t.run((ctx) => scopeForUser(ctx, "user1"))) ?? undefined).toBeUndefined();
  });

  it("backfill tags every untagged row, then marks Default ready", async () => {
    const t = convexTest(schema, modules);
    await t.run(async (ctx) => {
      await ctx.db.insert("documents", {
        name: "A", description: "", bpmn: "{}", document: "#", rank: 5, updatedAt: 1, updatedBy: "u", indexStatus: "indexed",
      });
      await ctx.db.insert("chats", { userId: "user1", title: "x", createdAt: 1, updatedAt: 1 });
      await ctx.db.insert("graphSystems", { group: "g", name: "n", status: "confirmed", updatedAt: 1, updatedBy: "u" });
    });
    await t.mutation(internal.spaces.backfill, {});
    expect((await t.withIdentity(ME).query(api.spaces.list, {})).state).toBe("migrating");
    await t.finishAllScheduledFunctions(() => {});
    const status = await t.query(internal.spaces.backfillStatus, {});
    expect(status.state).toBe("ready");
    expect(Object.values(status.untagged).every((n) => n === 0)).toBe(true);
    const list = await t.withIdentity(ME).query(api.spaces.list, {});
    expect(list.spaces.map((s) => s.name)).toEqual(["Default"]);
    expect(list.current).toBe(list.spaces[0]._id);
  });

  it("backfill waits for runs in flight", async () => {
    const t = convexTest(schema, modules);
    await t.run((ctx) =>
      ctx.db.insert("questions", {
        userId: "user1", question: "q", status: "running", keywords: [], answer: "", sources: [], citations: [], createdAt: 1,
      }),
    );
    expect(await t.mutation(internal.spaces.backfill, {})).toMatch(/wait for answers/);
    expect((await t.withIdentity(ME).query(api.spaces.list, {})).state).toBe("none");
  });

  it("refuses public writes while migrating", async () => {
    const t = convexTest(schema, modules);
    await t.run((ctx) =>
      ctx.db.insert("spaces", { name: "Default", createdAt: 1, createdBy: "t", isDefault: true, ready: false }),
    );
    const { requireSpaceForWrite } = await import("./lib/space");
    await expect(t.withIdentity(ME).run((ctx) => requireSpaceForWrite(ctx))).rejects.toThrow(/being set up/);
  });
});

describe("spaces — management", () => {
  it("create switches to the new space; names are unique and trimmed", async () => {
    const t = convexTest(schema, modules);
    await readySpaces(t, []);
    const id = await t.withIdentity(ME).mutation(api.spaces.create, { name: "  Acme   Oy " });
    const list = await t.withIdentity(ME).query(api.spaces.list, {});
    expect(list.current).toBe(id);
    expect(list.spaces.map((s) => s.name)).toEqual(["Default", "Acme Oy"]);
    await expect(t.withIdentity(ME).mutation(api.spaces.create, { name: "acme oy" })).rejects.toThrow(/already exists/);
    await expect(t.withIdentity(ME).mutation(api.spaces.create, { name: " " })).rejects.toThrow(/name/);
  });

  it("rename, and the current space falls back to Default when it is deleted", async () => {
    const t = convexTest(schema, modules);
    const { def, byName } = await readySpaces(t, ["B"]);
    await useSpace(t, "user1", byName.B);
    await t.withIdentity(ME).mutation(api.spaces.rename, { spaceId: byName.B, name: "Beta" });
    await t.withIdentity(ME).mutation(api.spaces.remove, { spaceId: byName.B });
    const list = await t.withIdentity(ME).query(api.spaces.list, {});
    expect(list.spaces.map((s) => s.name)).toEqual(["Default"]);
    expect(list.current).toBe(def);
  });

  it("refuses to delete Default or a space with content", async () => {
    const t = convexTest(schema, modules);
    const { def, byName } = await readySpaces(t, ["B"]);
    await t.run((ctx) =>
      ctx.db.insert("chats", { userId: "user1", title: "x", createdAt: 1, updatedAt: 1, spaceId: byName.B }),
    );
    await expect(t.withIdentity(ME).mutation(api.spaces.remove, { spaceId: def })).rejects.toThrow(/Default/);
    await expect(t.withIdentity(ME).mutation(api.spaces.remove, { spaceId: byName.B })).rejects.toThrow(/isn't empty/);
  });

  it("refuses to delete while moved children are still in transit; deletes the space's own rows", async () => {
    const t = convexTest(schema, modules);
    const { byName } = await readySpaces(t, ["B"]);
    const chunk = await t.run(async (ctx) => {
      await ctx.db.insert("graphSystems", { group: "g", name: "n", status: "confirmed", updatedAt: 1, updatedBy: "u", spaceId: byName.B });
      return ctx.db.insert("chunks", {
        sourceType: "document", sourceId: "x", sourceName: "A", visibility: "shared", ordinal: 0, heading: "h", text: "t",
        summary: "s", keywords: [], searchText: "t", spaceId: byName.B,
      });
    });
    await expect(t.withIdentity(ME).mutation(api.spaces.remove, { spaceId: byName.B })).rejects.toThrow(/still moving/);
    await t.run((ctx) => ctx.db.delete(chunk));
    await t.withIdentity(ME).mutation(api.spaces.remove, { spaceId: byName.B });
    expect(await t.run((ctx) => ctx.db.query("graphSystems").collect())).toEqual([]);
  });

  it("another user's switch does not move mine; inSpace matches exactly", async () => {
    const t = convexTest(schema, modules);
    const { def, byName } = await readySpaces(t, ["B"]);
    await useSpace(t, "user2", byName.B);
    expect(await t.run((ctx) => scopeForUser(ctx, "user1"))).toBe(def);
    expect(await t.run((ctx) => scopeForUser(ctx, "user2"))).toBe(byName.B);
    expect(inSpace({ spaceId: def }, def)).toBe(true);
    expect(inSpace({ spaceId: def }, byName.B)).toBe(false);
    expect(inSpace({}, undefined)).toBe(true);
    expect(inSpace(null, undefined)).toBe(false);
  });
});

describe("spaces — coded refusals (round 19, S1–S4)", () => {
  async function refusal(p: Promise<unknown>): Promise<{ code: string; message: string; params?: Record<string, string | number> }> {
    try {
      await p;
    } catch (err) {
      return (err as ConvexError<{ code: string; message: string; params?: Record<string, string | number> }>).data;
    }
    throw new Error("expected a refusal");
  }

  it("each refusal carries a code whose English entry reads the same as the server text", async () => {
    const t = convexTest(schema, modules);
    const { def, byName } = await readySpaces(t, ["Acme"]);
    await t.run((ctx) => ctx.db.insert("specs", { ...SPEC_ROW, spaceId: byName.Acme }));
    const cases = [
      await refusal(t.withIdentity(ME).mutation(api.spaces.create, { name: "acme" })),
      await refusal(t.withIdentity(ME).mutation(api.spaces.create, { name: "x".repeat(61) })),
      await refusal(t.withIdentity(ME).mutation(api.spaces.create, { name: " " })),
      await refusal(t.withIdentity(ME).mutation(api.spaces.remove, { spaceId: def })),
      await refusal(t.withIdentity(ME).mutation(api.spaces.remove, { spaceId: byName.Acme })),
    ];
    expect(cases.map((c) => c.code)).toEqual([
      "spaceNameTaken",
      "spaceNameTooLong",
      "spaceNameEmpty",
      "defaultUndeletable",
      "spaceNotEmpty_specs",
    ]);
    for (const c of cases) {
      const en = (serverErrors.en as Record<string, string>)[c.code];
      expect(en, c.code).toBeDefined();
      expect(interpolate(en, c.params)).toBe(c.message);
    }
    expect(cases[4].params).toEqual({ space: "Acme" });
  });

  it("every not-empty code the server can build has a translation", () => {
    for (const table of ["documents", "specs", "chats", "questions", "generations", "importJobs", "drafts"]) {
      expect(serverErrors.fi).toHaveProperty(`spaceNotEmpty_${table}`);
    }
  });
});
