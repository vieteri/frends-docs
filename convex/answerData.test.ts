/**
 * Round 20 (S6, S7) — Ask's catalog (`answerData.context`) and document chunks (`answerData.docChunks`) take document
 * names, descriptions and times from `documentSummaries` once the backfill's `migrations` row exists, and read full rows
 * before that. Both paths must return the same result, and the ready path must not need the documents' bpmn or markdown.
 */
import { convexTest } from "convex-test";
import { describe, expect, it } from "vitest";
import { internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { summaryFields } from "./lib/documentSummary";
import { writeGraphForDocument } from "./lib/graph";
import { readySpaces } from "./lib/space.testkit";
import schema from "./schema";
import { modules } from "./test.setup";

const newTest = () => convexTest(schema, modules);
type Test = ReturnType<typeof newTest>;

/** A Frends export with a manual trigger and one HTTP call, so the process has a key and edges. */
function processJson(name: string, uid: string): string {
  return JSON.stringify({
    name,
    description: "",
    uniqueIdentifier: uid,
    isSubprocess: false,
    bpmn: "<xml/>",
    elementParameters: [
      { id: "Start_1", type: "Start", name: "Manual", selectedTypeId: "ManualTrigger", parameters: {} },
      {
        id: "Task_1",
        type: "Task",
        name: "Call",
        selectedTypeId: "/ProcessTask/11111111-1111-4111-8111-111111111111/v4",
        parameters: { input: { Method: { mode: "text", value: "GET" }, Url: { mode: "csharp", value: '#env.Accounts.baseURL + "x"' } }, options: {} },
      },
    ],
  });
}

/** A document with its graph and two chunks, written directly. `scope` is the space (omit it before spaces). */
function seedDocument(t: Test, name: string, uid: string, updatedAt: number, scope?: Id<"spaces">): Promise<Id<"documents">> {
  return t.run(async (ctx) => {
    const bpmn = processJson(name, uid);
    const space = scope === undefined ? {} : { spaceId: scope };
    const id = await ctx.db.insert("documents", {
      name,
      description: `About ${name}`,
      bpmn,
      document: `# ${name}`,
      rank: 5,
      updatedAt,
      updatedBy: "seed",
      indexStatus: "indexed",
      ...space,
    });
    await writeGraphForDocument(ctx, id, bpmn);
    for (const ordinal of [1, 0]) {
      await ctx.db.insert("chunks", {
        sourceType: "document",
        sourceId: id,
        sourceName: name,
        visibility: "shared",
        ordinal,
        heading: `${name} part ${ordinal}`,
        text: `${name} text ${ordinal}`,
        summary: `${name} summary`,
        keywords: ["tilaus"],
        searchText: `tilaus ${name}`,
        ...space,
      });
    }
    return id;
  });
}

function summaryKit(t: Test) {
  return {
    /** One summary per document, replacing any the app wrote. The ready flag is not set. */
    copy: () =>
      t.run(async (ctx) => {
        for (const row of await ctx.db.query("documentSummaries").collect()) await ctx.db.delete(row._id);
        for (const doc of await ctx.db.query("documents").collect()) await ctx.db.insert("documentSummaries", summaryFields(doc));
      }),
    ready: () => t.run((ctx) => ctx.db.insert("migrations", { name: "documentSummaries", doneAt: 1 })),
    /** The heavy rows are gone: only the summaries still know the documents. */
    dropDocuments: () =>
      t.run(async (ctx) => {
        for (const doc of await ctx.db.query("documents").collect()) await ctx.db.delete(doc._id);
      }),
  };
}

/** Three documents (update times 300, 100, 200 inserted out of order), unscoped: the state before spaces. */
async function seedCatalog(t: Test) {
  return {
    orders: await seedDocument(t, "INT1 Orders", "aaaaaaaa-0000-4000-8000-000000000001", 300),
    billing: await seedDocument(t, "INT2 Billing", "bbbbbbbb-0000-4000-8000-000000000002", 100),
    stock: await seedDocument(t, "INT3 Stock", "cccccccc-0000-4000-8000-000000000003", 200),
  };
}

async function readAll(t: Test, ids: Id<"documents">[], spaceId: Id<"spaces"> | null = null) {
  return {
    context: await t.query(internal.answerData.context, { spaceId }),
    chunks: await t.query(internal.answerData.docChunks, { documentIds: ids, perDoc: 5, spaceId }),
  };
}

describe("answerData on document summaries (round 20, S6, S7)", () => {
  it("the catalog and the document chunks are the same on both paths", async () => {
    const t = newTest();
    const ids = await seedCatalog(t);
    const all = [ids.orders, ids.billing, ids.stock];
    const kit = summaryKit(t);
    const expected = await readAll(t, all);

    // Not a vacuous comparison: the catalog lists the documents oldest update first, with their process keys.
    expect(expected.context.docs.map((d) => [d.name, d.updatedAt, d.description])).toEqual([
      ["INT2 Billing", 100, "About INT2 Billing"],
      ["INT3 Stock", 200, "About INT3 Stock"],
      ["INT1 Orders", 300, "About INT1 Orders"],
    ]);
    expect(expected.context.docs.every((d) => d.processKey?.startsWith("process:"))).toBe(true);
    expect(expected.context.edges.length).toBeGreaterThan(0);
    expect(expected.chunks.map((c) => c.heading)).toEqual([
      "INT1 Orders part 0", "INT1 Orders part 1", "INT2 Billing part 0", "INT2 Billing part 1", "INT3 Stock part 0", "INT3 Stock part 1",
    ]);

    await kit.copy();
    expect(await readAll(t, all)).toEqual(expected); // summaries exist, flag not set: full rows
    await kit.ready();
    expect(await readAll(t, all)).toEqual(expected); // flag set: summaries
  });

  it("once ready, no document row is needed; before that, the summaries are ignored", async () => {
    const t = newTest();
    const ids = await seedCatalog(t);
    const all = [ids.orders, ids.billing, ids.stock];
    const kit = summaryKit(t);
    const expected = await readAll(t, all);

    await kit.copy();
    await kit.dropDocuments();
    // Not ready: the readers still go to the (now missing) documents.
    const early = await readAll(t, all);
    expect(early.context.docs).toEqual([]);
    expect(early.chunks).toEqual([]);

    await kit.ready();
    expect(await readAll(t, all)).toEqual(expected);
  });

  it("each space reads only its own summaries; a document of another space has no chunks and no catalog line", async () => {
    const t = newTest();
    const { def, byName } = await readySpaces(t, ["B"]);
    const b = byName.B!;
    const inDefault = await seedDocument(t, "INT1 Orders", "aaaaaaaa-0000-4000-8000-000000000001", 100, def);
    const inB = await seedDocument(t, "INT9 Beta only", "dddddddd-0000-4000-8000-000000000009", 200, b);
    const kit = summaryKit(t);
    const read = async () => ({
      def: await readAll(t, [inDefault, inB], def),
      b: await readAll(t, [inDefault, inB], b),
    });
    const expected = await read();

    expect(expected.def.context.docs.map((d) => d.name)).toEqual(["INT1 Orders"]);
    expect(expected.b.context.docs.map((d) => d.name)).toEqual(["INT9 Beta only"]);
    expect(expected.def.chunks.map((c) => c.sourceName)).toEqual(["INT1 Orders", "INT1 Orders"]);
    expect(expected.b.chunks.map((c) => c.sourceName)).toEqual(["INT9 Beta only", "INT9 Beta only"]);

    await kit.copy();
    await kit.ready();
    expect(await read()).toEqual(expected);
    await kit.dropDocuments();
    expect(await read()).toEqual(expected);
  });
});
