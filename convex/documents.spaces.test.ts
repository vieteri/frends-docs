import { convexTest } from "convex-test";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { api, internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import schema from "./schema";
import { modules } from "./test.setup";
import { installFakeClaude } from "./lib/claude.fake";
import { argOf } from "./lib/space";
import { readySpaces, useSpace } from "./lib/space.testkit";

const USER = "user1";
const ME = { subject: `${USER}|s1` };

const setup = () => convexTest(schema, modules);
type T = ReturnType<typeof setup>;

let fake: ReturnType<typeof installFakeClaude> | null = null;

beforeEach(() => {
  // Scheduled indexing runs only when a test drains it with finishAllScheduledFunctions, never in the background.
  vi.useFakeTimers();
});
afterEach(() => {
  fake?.restore();
  fake = null;
  vi.useRealTimers();
});

function input(name: string, description = `About ${name}`) {
  return { name, description, bpmn: "{}", document: `# ${name}\nText of ${name}.` };
}

/** Saves through the public upsert, as the signed-in user, into their current space. */
function save(t: T, name: string, description?: string) {
  return t.withIdentity(ME).mutation(api.documents.upsert, input(name, description));
}

async function insertDocument(t: T, name: string, spaceId: Id<"spaces"> | undefined, updatedAt = 1): Promise<Id<"documents">> {
  return t.run((ctx) =>
    ctx.db.insert("documents", {
      name,
      description: `About ${name}`,
      bpmn: "{}",
      document: `# ${name}`,
      rank: 5,
      updatedAt,
      updatedBy: USER,
      indexStatus: "indexed",
      ...(spaceId === undefined ? {} : { spaceId }),
    }),
  );
}

async function insertChunk(t: T, documentId: Id<"documents">, spaceId: Id<"spaces"> | undefined): Promise<void> {
  await t.run((ctx) =>
    ctx.db.insert("chunks", {
      sourceType: "document",
      sourceId: documentId,
      sourceName: "Order sync",
      visibility: "shared",
      ordinal: 0,
      heading: "Order sync",
      text: "text",
      summary: "",
      keywords: [],
      searchText: "order sync",
      ...(spaceId === undefined ? {} : { spaceId }),
    }),
  );
}

const row = (t: T, id: Id<"documents">) => t.run((ctx) => ctx.db.get(id));

const chunksOf = (t: T, documentId: Id<"documents">) =>
  t.run((ctx) =>
    ctx.db
      .query("chunks")
      .withIndex("by_source", (q) => q.eq("sourceType", "document").eq("sourceId", documentId))
      .collect(),
  );

describe("list and get read only the current space (S2)", () => {
  it("list shows the current space's documents only, newest first", async () => {
    const t = setup();
    const { def, byName } = await readySpaces(t, ["B"]);
    await insertDocument(t, "Alpha", def, 1);
    await insertDocument(t, "Beta", byName.B, 2);
    await insertDocument(t, "Gamma", byName.B, 3);
    await insertDocument(t, "Delta", def, 4);

    expect((await t.withIdentity(ME).query(api.documents.list, {})).map((d) => d.name)).toEqual(["Delta", "Alpha"]);

    await useSpace(t, USER, byName.B);
    expect((await t.withIdentity(ME).query(api.documents.list, {})).map((d) => d.name)).toEqual(["Gamma", "Beta"]);
  });

  it("get finds a document by name in the current space; another space's document is not found", async () => {
    const t = setup();
    const { def, byName } = await readySpaces(t, ["B"]);
    await useSpace(t, USER, byName.B);
    const { id } = await save(t, "Order sync");

    await useSpace(t, USER, def);
    expect(await t.withIdentity(ME).query(api.documents.get, { name: "Order sync" })).toBeNull();

    await useSpace(t, USER, byName.B);
    expect(await t.withIdentity(ME).query(api.documents.get, { name: "Order sync" })).toMatchObject({
      _id: id,
      spaceId: byName.B,
    });
  });
});

describe("upsert and remove write into the current space (S2, S3)", () => {
  it("a name can be used once per space: saving in each space creates its own document", async () => {
    const t = setup();
    const { def, byName } = await readySpaces(t, ["B"]);
    const inDefault = await save(t, "Order sync", "Default version");

    await useSpace(t, USER, byName.B);
    const inB = await save(t, "Order sync", "B version");
    expect(inDefault.created).toBe(true);
    expect(inB.created).toBe(true);
    expect(inB.id).not.toBe(inDefault.id);

    expect(await save(t, "Order sync", "B version, edited")).toEqual({ id: inB.id, created: false });
    expect(await row(t, inDefault.id)).toMatchObject({ spaceId: def, description: "Default version" });
    expect(await row(t, inB.id)).toMatchObject({ spaceId: byName.B, description: "B version, edited" });
  });

  it("a document keeps the space it was saved in when the user switches", async () => {
    const t = setup();
    const { def, byName } = await readySpaces(t, ["B"]);
    const { id } = await save(t, "Order sync", "first");

    await useSpace(t, USER, byName.B);
    expect(await t.withIdentity(ME).query(api.documents.list, {})).toEqual([]);
    await save(t, "Order sync", "from B");
    expect(await row(t, id)).toMatchObject({ spaceId: def, description: "first" });

    await useSpace(t, USER, def);
    expect(await save(t, "Order sync", "second")).toEqual({ id, created: false });
    expect(await row(t, id)).toMatchObject({ spaceId: def, description: "second" });
  });

  it("remove deletes only the current space's document and its chunks", async () => {
    const t = setup();
    const { def, byName } = await readySpaces(t, ["B"]);
    const inDefault = await insertDocument(t, "Order sync", def);
    const inB = await insertDocument(t, "Order sync", byName.B);
    await insertChunk(t, inDefault, def);
    await insertChunk(t, inB, byName.B);

    await t.withIdentity(ME).mutation(api.documents.remove, { name: "Order sync" });
    expect(await row(t, inDefault)).toBeNull();
    expect(await chunksOf(t, inDefault)).toEqual([]);
    expect(await row(t, inB)).not.toBeNull();
    expect(await chunksOf(t, inB)).toHaveLength(1);

    // The copy in B is not found from Default: it acts as a missing document.
    await expect(t.withIdentity(ME).mutation(api.documents.remove, { name: "Order sync" })).rejects.toThrow(
      /Document not found/,
    );
    expect(await row(t, inB)).not.toBeNull();

    await useSpace(t, USER, byName.B);
    await t.withIdentity(ME).mutation(api.documents.remove, { name: "Order sync" });
    expect(await row(t, inB)).toBeNull();
    expect(await chunksOf(t, inB)).toEqual([]);
  });

  it("refuses public writes while the backfill runs", async () => {
    const t = setup();
    await t.run((ctx) =>
      ctx.db.insert("spaces", { name: "Default", createdAt: 1, createdBy: "test", isDefault: true, ready: false }),
    );
    await expect(save(t, "Order sync")).rejects.toThrow(/being set up/);
    await expect(t.withIdentity(ME).mutation(api.documents.remove, { name: "Order sync" })).rejects.toThrow(
      /being set up/,
    );
    expect(await t.run((ctx) => ctx.db.query("documents").collect())).toEqual([]);
  });
});

describe("indexing keeps chunks in the source's space", () => {
  it("a document's chunks carry its space, even when the user switched before indexing ran", async () => {
    const t = setup();
    const { def, byName } = await readySpaces(t, ["B"]);
    fake = installFakeClaude(() => ({ json: { chunks: [] } }));

    const inDefault = await save(t, "Default doc");
    await useSpace(t, USER, byName.B);
    const inB = await save(t, "B doc");
    await useSpace(t, USER, def);
    await t.finishAllScheduledFunctions(vi.runAllTimers);

    const defChunks = await chunksOf(t, inDefault.id);
    const bChunks = await chunksOf(t, inB.id);
    expect(defChunks.length).toBeGreaterThan(0);
    expect(defChunks.every((c) => c.spaceId === def)).toBe(true);
    expect(bChunks.length).toBeGreaterThan(0);
    expect(bChunks.every((c) => c.spaceId === byName.B)).toBe(true);
    expect(await row(t, inB.id)).toMatchObject({ indexStatus: "indexed" });
  });

  it("a spec's chunks take the spec's space", async () => {
    const t = setup();
    const { byName } = await readySpaces(t, ["B"]);
    fake = installFakeClaude(() => ({ json: { chunks: [] } }));
    const specId = await t.run((ctx) =>
      ctx.db.insert("specs", {
        userId: USER,
        specName: "Orders API",
        fullSpec: JSON.stringify({
          openapi: "3.0.3",
          info: { title: "Orders API", version: "1" },
          paths: { "/orders": { get: { summary: "List orders", responses: { "200": { description: "OK" } } } } },
        }),
        updatedAt: 1,
        indexStatus: "pending",
        spaceId: byName.B,
      }),
    );

    await t.action(internal.indexing.indexSpec, { specId });

    const chunks = await t.run((ctx) =>
      ctx.db
        .query("chunks")
        .withIndex("by_source", (q) => q.eq("sourceType", "spec").eq("sourceId", specId))
        .collect(),
    );
    expect(chunks.length).toBeGreaterThan(0);
    expect(chunks.every((c) => c.spaceId === byName.B)).toBe(true);
  });

  it("a document row without a space fails indexing instead of writing chunks no space can see", async () => {
    const t = setup();
    await readySpaces(t, []);
    fake = installFakeClaude(() => ({ json: { chunks: [] } }));
    const documentId = await insertDocument(t, "Untagged", undefined);

    await t.action(internal.indexing.indexDocument, { documentId });

    const doc = await row(t, documentId);
    expect(doc?.indexStatus).toBe("error");
    expect(doc?.indexError).toMatch(/run spaces\.backfill/);
    expect(await chunksOf(t, documentId)).toEqual([]);
  });
});

describe("internal reads by name take the space as an argument (S2)", () => {
  it("getManyByName returns only documents of the given space", async () => {
    const t = setup();
    const { def, byName } = await readySpaces(t, ["B"]);
    await insertDocument(t, "Order sync", def);
    await insertDocument(t, "Invoices", byName.B);

    const inB = await t.query(internal.documents.getManyByName, {
      names: ["Order sync", "Invoices"],
      spaceId: argOf(byName.B),
    });
    expect(inB.map((d) => d.name)).toEqual(["Invoices"]);

    const inDefault = await t.query(internal.documents.getManyByName, {
      names: ["Order sync", "Invoices"],
      spaceId: argOf(def),
    });
    expect(inDefault.map((d) => d.name)).toEqual(["Order sync"]);
  });
});
