import { convexTest } from "convex-test";
import { afterEach, describe, expect, it } from "vitest";
import { internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import schema from "./schema";
import { modules } from "./test.setup";
import { installFakeClaude } from "./lib/claude.fake";
import { KEYWORD_RULES } from "./lib/keywords";

let fake: ReturnType<typeof installFakeClaude> | null = null;
afterEach(() => {
  fake?.restore();
  fake = null;
});

const setup = () => convexTest(schema, modules);
type T = ReturnType<typeof setup>;

type IndexItem = { index: number; heading: string; text: string };

/** The chunks Claude was asked to index in one call (the user message is a JSON array). */
function itemsOf(params: { messages: Array<{ content: unknown }> }): IndexItem[] {
  return JSON.parse(params.messages[0]!.content as string) as IndexItem[];
}

function replyFor(keywordsFor: (c: IndexItem) => string[]) {
  return (params: Parameters<Parameters<typeof installFakeClaude>[0]>[0]) => ({
    json: {
      chunks: itemsOf(params).map((c) => ({
        index: c.index,
        summary: `Yhteenveto ${c.index}`,
        keywords: keywordsFor(c),
      })),
    },
  });
}

async function insertDocument(t: T, fields: Partial<Doc<"documents">> = {}): Promise<Id<"documents">> {
  return t.run((ctx) =>
    ctx.db.insert("documents", {
      name: "Order sync",
      description: "",
      bpmn: "{}",
      document: "",
      rank: 5,
      updatedAt: 1,
      updatedBy: "u1",
      indexStatus: "pending",
      ...fields,
    }),
  );
}

async function insertSpec(t: T, fields: Partial<Doc<"specs">> = {}): Promise<Id<"specs">> {
  return t.run((ctx) =>
    ctx.db.insert("specs", {
      userId: "u1",
      specName: "Orders API",
      fullSpec: JSON.stringify({
        openapi: "3.0.3",
        info: { title: "Orders API", version: "1" },
        paths: { "/orders": { get: { summary: "List orders", responses: { "200": { description: "OK" } } } } },
      }),
      updatedAt: 1,
      indexStatus: "pending",
      ...fields,
    }),
  );
}

async function chunksOf(t: T, sourceId: string) {
  const rows = await t.run((ctx) => ctx.db.query("chunks").collect());
  return rows.filter((r) => r.sourceId === sourceId).sort((a, b) => a.ordinal - b.ordinal);
}

describe("indexDocument", () => {
  it("splits by heading, stores Claude keywords and summaries, and marks the doc indexed", async () => {
    const t = setup();
    const documentId = await insertDocument(t, {
      document: "# Tilaukset\nHaetaan tilauksia SAP:sta.\n\n# Virheet\nVirhe syntyy, jos kenttä puuttuu.",
    });
    fake = installFakeClaude(
      replyFor((c) => (c.index === 0 ? ["Tilaus", "order", "SAP"] : ["virhe", "error"])),
    );

    expect(await t.action(internal.indexing.indexDocument, { documentId })).toBeNull();

    const chunks = await chunksOf(t, documentId);
    expect(chunks.map((c) => [c.ordinal, c.heading, c.keywords, c.summary])).toEqual([
      [0, "Tilaukset", ["tilaus", "order", "sap"], "Yhteenveto 0"],
      [1, "Virheet", ["virhe", "error"], "Yhteenveto 1"],
    ]);
    expect(chunks[0]).toMatchObject({ sourceType: "document", sourceName: "Order sync", visibility: "shared" });
    expect(chunks[0]!.searchText).toBe(
      "Order sync\ntilaus order sap\nTilaukset\nYhteenveto 0\n# Tilaukset\nHaetaan tilauksia SAP:sta.",
    );

    const doc = await t.run((ctx) => ctx.db.get(documentId));
    expect(doc).toMatchObject({ indexStatus: "indexed" });
    expect(doc?.indexError).toBeUndefined();

    expect(fake.calls).toHaveLength(1);
    const params = fake.calls[0]!.params as unknown as Record<string, unknown>;
    expect(params.model).toBe("claude-haiku-5-5");
    expect(params).not.toHaveProperty("temperature");
    expect(params).not.toHaveProperty("top_p");
    expect(params).not.toHaveProperty("top_k");
    expect(String(params.system)).toContain(KEYWORD_RULES);
    const usage = await t.run((ctx) => ctx.db.query("usage").collect());
    expect(usage).toHaveLength(1);
    expect(usage[0]).toMatchObject({ userId: "u1", kind: "index" });
  });

  it("makes the chunk findable by a Claude base-form keyword that the text does not contain", async () => {
    const t = setup();
    const documentId = await insertDocument(t, {
      document: "# Käsittely\nJärjestelmä lähettää tilauksia eteenpäin.",
    });
    fake = installFakeClaude(replyFor(() => ["tilaus", "order"]));
    await t.action(internal.indexing.indexDocument, { documentId });

    const hits = await t.query(internal.retrieval.searchChunks, {
      userId: "u1", spaceId: null,
      keywords: ["tilaus"],
      limit: 5,
    });
    expect(hits.map((h) => h.heading)).toEqual(["Käsittely"]);
  });

  it("negative control: the same text indexed without the keyword is not found by it", async () => {
    const t = setup();
    const documentId = await insertDocument(t, {
      document: "# Käsittely\nJärjestelmä lähettää tilauksia eteenpäin.",
    });
    fake = installFakeClaude(replyFor(() => ["lasku", "invoice"]));
    await t.action(internal.indexing.indexDocument, { documentId });

    const hits = await t.query(internal.retrieval.searchChunks, {
      userId: "u1", spaceId: null,
      keywords: ["tilaus"],
      limit: 5,
    });
    expect(hits).toEqual([]);
  });

  it("re-indexing replaces the earlier chunks of the document (no duplicates)", async () => {
    const t = setup();
    const documentId = await insertDocument(t, { document: "# First\nalpha\n\n# Second\nbeta" });
    fake = installFakeClaude(replyFor((c) => [`old${c.index}`]));
    await t.action(internal.indexing.indexDocument, { documentId });
    expect(await chunksOf(t, documentId)).toHaveLength(2);

    await t.run((ctx) => ctx.db.patch(documentId, { document: "# Only\ngamma", updatedAt: 2 }));
    fake.restore();
    fake = installFakeClaude(replyFor(() => ["renewed"]));
    await t.action(internal.indexing.indexDocument, { documentId });

    const chunks = await chunksOf(t, documentId);
    expect(chunks.map((c) => [c.heading, c.keywords])).toEqual([["Only", ["renewed"]]]);
  });

  it("makes one Claude call per 20 chunks", async () => {
    const t = setup();
    const sections = Array.from({ length: 25 }, (_, i) => `# S${i}\nbody ${i}`).join("\n\n");
    const documentId = await insertDocument(t, { document: sections });
    fake = installFakeClaude(replyFor((c) => [`kw${c.index}`]));

    await t.action(internal.indexing.indexDocument, { documentId });

    expect(fake.calls).toHaveLength(2);
    expect(itemsOf(fake.calls[0]!.params)).toHaveLength(20);
    expect(itemsOf(fake.calls[1]!.params)).toHaveLength(5);
    const chunks = await chunksOf(t, documentId);
    expect(chunks).toHaveLength(25);
    expect(chunks.map((c) => [c.ordinal, c.keywords[0]])).toEqual(
      Array.from({ length: 25 }, (_, i) => [i, `kw${i}`]),
    );
  });

  it("a Claude failure marks the doc as error and keeps its previous chunks", async () => {
    const t = setup();
    const documentId = await insertDocument(t, { document: "# Keep\nold text" });
    fake = installFakeClaude(replyFor(() => ["keep"]));
    await t.action(internal.indexing.indexDocument, { documentId });
    fake.restore();

    fake = installFakeClaude(() => {
      throw new Error("boom");
    });
    await expect(t.action(internal.indexing.indexDocument, { documentId })).resolves.toBeNull();

    const doc = await t.run((ctx) => ctx.db.get(documentId));
    expect(doc).toMatchObject({ indexStatus: "error", indexError: "boom" });
    const chunks = await chunksOf(t, documentId);
    expect(chunks.map((c) => c.keywords)).toEqual([["keep"]]);
  });

  it("falls back to heading keywords for chunks Claude skips or whose output does not parse", async () => {
    const t = setup();
    const documentId = await insertDocument(t, { document: "# Tilaukset\nbody\n\n# Virheet\nbody 2" });
    fake = installFakeClaude(() => ({
      json: {
        chunks: [
          { index: 0, summary: "Yksi.", keywords: ["tilaus"] },
          { index: 7, summary: "out of range", keywords: ["ignored"] },
        ],
      },
    }));
    await t.action(internal.indexing.indexDocument, { documentId });

    const chunks = await chunksOf(t, documentId);
    expect(chunks.map((c) => [c.summary, c.keywords])).toEqual([
      ["Yksi.", ["tilaus"]],
      ["", ["virheet"]],
    ]);
    expect((await t.run((ctx) => ctx.db.get(documentId)))?.indexStatus).toBe("indexed");

    fake.restore();
    fake = installFakeClaude(() => ({ text: "not json" }));
    await t.action(internal.indexing.indexDocument, { documentId });
    const again = await chunksOf(t, documentId);
    expect(again.map((c) => [c.summary, c.keywords])).toEqual([
      ["", ["tilaukset"]],
      ["", ["virheet"]],
    ]);
  });

  it("adds the description to the first chunk, or makes one when the body is empty", async () => {
    const t = setup();
    const withBody = await insertDocument(t, { description: "Kuvaus: synkronointi", document: "# A\nbody" });
    const emptyBody = await insertDocument(t, { name: "Only description", description: "Only", document: "" });
    fake = installFakeClaude(replyFor(() => ["x"]));

    await t.action(internal.indexing.indexDocument, { documentId: withBody });
    await t.action(internal.indexing.indexDocument, { documentId: emptyBody });

    const first = await chunksOf(t, withBody);
    expect(first.map((c) => c.text)).toEqual(["Kuvaus: synkronointi\n\n# A\nbody"]);
    const only = await chunksOf(t, emptyBody);
    expect(only.map((c) => [c.heading, c.text])).toEqual([["(intro)", "Only"]]);
  });

  it("a doc with no text and no description makes no Claude call and clears old chunks", async () => {
    const t = setup();
    const documentId = await insertDocument(t, { document: "" });
    fake = installFakeClaude(replyFor(() => ["x"]));
    await t.run((ctx) =>
      ctx.db.insert("chunks", {
        sourceType: "document",
        sourceId: documentId,
        sourceName: "Order sync",
        visibility: "shared",
        ordinal: 0,
        heading: "Old",
        text: "old",
        summary: "",
        keywords: ["old"],
        searchText: "old",
      }),
    );

    await t.action(internal.indexing.indexDocument, { documentId });

    expect(fake.calls).toHaveLength(0);
    expect(await chunksOf(t, documentId)).toEqual([]);
    expect((await t.run((ctx) => ctx.db.get(documentId)))?.indexStatus).toBe("indexed");
  });

  it("does nothing for a document that was deleted before indexing", async () => {
    const t = setup();
    const documentId = await insertDocument(t, { document: "# Gone\ntext" });
    await t.run((ctx) => ctx.db.delete(documentId));
    fake = installFakeClaude(replyFor(() => ["x"]));

    expect(await t.action(internal.indexing.indexDocument, { documentId })).toBeNull();
    expect(fake.calls).toHaveLength(0);
    expect(await t.run((ctx) => ctx.db.query("chunks").collect())).toEqual([]);
  });

  it("replaceChunks does not keep chunks for a source deleted while indexing", async () => {
    const t = setup();
    const documentId = await insertDocument(t, { document: "# Gone\ntext" });
    await t.run((ctx) => ctx.db.delete(documentId));

    await t.mutation(internal.indexing.replaceChunks, {
      sourceType: "document",
      sourceId: documentId,
      sourceName: "Order sync",
      visibility: "shared",
      chunks: [{ ordinal: 0, heading: "Gone", text: "text", summary: "", keywords: ["gone"] }],
    });

    expect(await t.run((ctx) => ctx.db.query("chunks").collect())).toEqual([]);
  });
});

describe("indexSpec", () => {
  it("indexes a spec under its owner's visibility and only the owner can search it", async () => {
    const t = setup();
    const specId = await insertSpec(t);
    fake = installFakeClaude(replyFor(() => ["order", "tilaus"]));

    expect(await t.action(internal.indexing.indexSpec, { specId })).toBeNull();

    const chunks = await chunksOf(t, specId);
    expect(chunks.map((c) => c.heading)).toEqual(["API: Orders API 1", "GET /orders"]);
    expect(chunks.every((c) => c.sourceType === "spec" && c.visibility === "u1" && c.sourceName === "Orders API")).toBe(
      true,
    );
    expect(await t.run((ctx) => ctx.db.get(specId))).toMatchObject({ indexStatus: "indexed" });
    const usage = await t.run((ctx) => ctx.db.query("usage").collect());
    expect(usage.map((u) => u.userId)).toEqual(["u1"]);

    const owner = await t.query(internal.retrieval.searchChunks, { userId: "u1", spaceId: null, keywords: ["order"], limit: 5 });
    expect(owner.map((h) => h.sourceName)).toEqual(["Orders API", "Orders API"]);
    const other = await t.query(internal.retrieval.searchChunks, { userId: "u2", spaceId: null, keywords: ["order"], limit: 5 });
    expect(other).toEqual([]);
  });

  it("records a Claude failure as error on the spec", async () => {
    const t = setup();
    const specId = await insertSpec(t);
    fake = installFakeClaude(() => {
      throw new Error("spec boom");
    });

    await expect(t.action(internal.indexing.indexSpec, { specId })).resolves.toBeNull();
    expect(await t.run((ctx) => ctx.db.get(specId))).toMatchObject({
      indexStatus: "error",
      indexError: "spec boom",
    });
  });

  it("does nothing for a deleted spec", async () => {
    const t = setup();
    const specId = await insertSpec(t);
    await t.run((ctx) => ctx.db.delete(specId));
    fake = installFakeClaude(replyFor(() => ["x"]));

    expect(await t.action(internal.indexing.indexSpec, { specId })).toBeNull();
    expect(fake.calls).toHaveLength(0);
  });
});

describe("searchText includes the source name (lead)", () => {
  it("finds a document's chunks by its name and rebuilds old chunks without Claude", async () => {
    const { convexTest } = await import("convex-test");
    const { internal } = await import("./_generated/api");
    const schema = (await import("./schema")).default;
    const { modules } = await import("./test.setup");
    const t = convexTest(schema, modules);
    await t.run((ctx) =>
      ctx.db.insert("chunks", {
        sourceType: "document", sourceId: "d1", sourceName: "INT140.01 Tuotteet", visibility: "shared",
        ordinal: 0, heading: "h", text: "teksti", summary: "", keywords: ["projekti"], searchText: "projekti\nh\n\nteksti",
      }),
    );
    expect(await t.query(internal.retrieval.searchChunks, { userId: "u", spaceId: null, keywords: ["int140.01"], limit: 5 })).toHaveLength(0);
    const r = await t.mutation(internal.indexing.rebuildSearchText, {});
    expect(r).toEqual({ updated: 1, done: true });
    expect(await t.query(internal.retrieval.searchChunks, { userId: "u", spaceId: null, keywords: ["int140.01"], limit: 5 })).toHaveLength(1);
  });
});
