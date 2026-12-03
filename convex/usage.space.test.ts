import { convexTest } from "convex-test";
import { afterEach, describe, expect, it } from "vitest";
import { internal } from "./_generated/api";
import schema from "./schema";
import { modules } from "./test.setup";
import { installFakeClaude } from "./lib/claude.fake";
import { readySpaces, useSpace } from "./lib/space.testkit";

let fake: ReturnType<typeof installFakeClaude> | null = null;
afterEach(() => {
  fake?.restore();
  fake = null;
});

const setup = () => convexTest(schema, modules);

describe("a Claude call's usage row records the space it worked in (S7)", () => {
  it("indexing a document of space B records B, even when the document's owner is in Default", async () => {
    const t = setup();
    const { def, byName } = await readySpaces(t, ["B"]);
    const documentId = await t.run((ctx) =>
      ctx.db.insert("documents", {
        name: "Order sync",
        description: "Syncs orders to the ERP.",
        bpmn: "{}",
        document: "# Order sync\n\nSends the day's orders to the ERP.",
        rank: 5,
        updatedAt: 1,
        updatedBy: "u1",
        indexStatus: "pending",
        spaceId: byName.B,
      }),
    );
    // The owner's current space is Default: the usage row must still name the document's space, B.
    await useSpace(t, "u1", def);
    fake = installFakeClaude(() => ({ json: { chunks: [] } }));

    await t.action(internal.indexing.indexDocument, { documentId });

    const usage = await t.run((ctx) => ctx.db.query("usage").collect());
    expect(fake.calls).toHaveLength(1);
    expect(usage).toHaveLength(1);
    expect(usage[0]).toMatchObject({ kind: "index", userId: "u1", spaceId: byName.B });
  });
});
