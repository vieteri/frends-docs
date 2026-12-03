import { convexTest } from "convex-test";
import { describe, expect, it } from "vitest";
import { internal } from "./_generated/api";
import schema from "./schema";
import { modules } from "./test.setup";

describe("createUser claims imported specs", () => {
  it("assigns pending:<email> specs to the new user and schedules indexing", async () => {
    const t = convexTest(schema, modules);
    await t.run(async (ctx) => {
      for (const userId of ["pending:a@example.com", "pending:other@example.com"]) {
        await ctx.db.insert("specs", { userId, specName: userId, fullSpec: "{}", updatedAt: 1, indexStatus: "pending" });
      }
    });
    const id = await t.mutation(internal.users.createUser, { method: { name: "password", profile: { email: "a@example.com" } } });
    const specs = await t.run((ctx) => ctx.db.query("specs").collect());
    expect(specs.find((s) => s.specName === "pending:a@example.com")!.userId).toBe(id);
    expect(specs.find((s) => s.specName === "pending:other@example.com")!.userId).toBe("pending:other@example.com");
    const scheduled = await t.run((ctx) => ctx.db.system.query("_scheduled_functions").collect());
    expect(scheduled.filter((s) => s.name === "indexing:indexSpec")).toHaveLength(1);
  });
});
