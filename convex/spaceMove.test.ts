import { convexTest } from "convex-test";
import type { TestConvex } from "convex-test";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { api, internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import schema from "./schema";
import { modules } from "./test.setup";
import { withSpace } from "./lib/space";
import { readySpaces, useSpace } from "./lib/space.testkit";
import { MAX_MOVE_IDS } from "./spaceMove";

type T = TestConvex<typeof schema>;
type Rows = { spaceId?: Id<"spaces"> }[];

const ME = { subject: "user1|s1" };
const asUser = (t: T, subject = ME) => t.withIdentity(subject);
const spaceIds = (rows: Rows) => rows.map((r) => r.spaceId);

// Fake timers: each move's children move through the scheduler, and a test drives them with runAllTimers.
beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

async function addDocument(
  t: T,
  name: string,
  spaceId: Id<"spaces"> | undefined,
): Promise<Id<"documents">> {
  return t.run((ctx) =>
    ctx.db.insert("documents", {
      name,
      description: "",
      bpmn: "{}",
      document: "# Doc",
      rank: 5,
      updatedAt: 1,
      updatedBy: "test",
      indexStatus: "indexed",
      ...withSpace(spaceId),
    }),
  );
}

async function addSpec(
  t: T,
  name: string,
  spaceId: Id<"spaces"> | undefined,
  userId = "user1",
): Promise<Id<"specs">> {
  return t.run((ctx) =>
    ctx.db.insert("specs", {
      userId,
      specName: name,
      fullSpec: "{}",
      updatedAt: 1,
      indexStatus: "indexed",
      ...withSpace(spaceId),
    }),
  );
}

/** `count` chunks of one source, all in `spaceId`. */
async function addChunks(
  t: T,
  sourceType: "document" | "spec",
  sourceId: string,
  count: number,
  spaceId: Id<"spaces"> | undefined,
): Promise<void> {
  await t.run(async (ctx) => {
    for (let i = 0; i < count; i++) {
      await ctx.db.insert("chunks", {
        sourceType,
        sourceId,
        sourceName: "src",
        visibility: sourceType === "document" ? "shared" : "user1",
        ordinal: i,
        heading: "h",
        text: "t",
        summary: "s",
        keywords: [],
        searchText: "t",
        ...withSpace(spaceId),
      });
    }
  });
}

/** One graph edge from a document, and one API link (on `specId`) naming it. */
async function addDocumentChildren(
  t: T,
  docId: Id<"documents">,
  name: string,
  specId: Id<"specs">,
  spaceId: Id<"spaces"> | undefined,
): Promise<void> {
  await t.run(async (ctx) => {
    await ctx.db.insert("graphEdges", {
      sourceId: docId,
      processKey: `process:${name}`,
      processLabel: name,
      rel: "EXPOSES",
      toKey: `endpoint:${name}`,
      toType: "endpoint",
      toLabel: name,
      uses: [],
      ...withSpace(spaceId),
    });
    await ctx.db.insert("apiLinks", {
      userId: "user1",
      specId,
      method: "GET",
      path: "/items",
      documentName: name,
      origin: "manual",
      updatedAt: 1,
      ...withSpace(spaceId),
    });
  });
}

/** One API link and one draft on a spec. */
async function addSpecChildren(
  t: T,
  specId: Id<"specs">,
  spaceId: Id<"spaces"> | undefined,
): Promise<void> {
  await t.run(async (ctx) => {
    await ctx.db.insert("apiLinks", {
      userId: "user1",
      specId,
      method: "GET",
      path: "/items",
      documentName: "Alpha",
      origin: "manual",
      updatedAt: 1,
      ...withSpace(spaceId),
    });
    await ctx.db.insert("processDrafts", {
      userId: "user1",
      specId,
      method: "GET",
      path: "/items",
      name: "Draft",
      description: "",
      steps: [],
      processJson: "{}",
      createdAt: 1,
      ...withSpace(spaceId),
    });
  });
}

const spaceOfDoc = (t: T, id: Id<"documents">) =>
  t.run(async (ctx) => (await ctx.db.get(id))?.spaceId);
const spaceOfSpec = (t: T, id: Id<"specs">) =>
  t.run(async (ctx) => (await ctx.db.get(id))?.spaceId);

const chunksOf = (
  t: T,
  sourceType: "document" | "spec",
  sourceId: string,
): Promise<Rows> =>
  t.run((ctx) =>
    ctx.db
      .query("chunks")
      .withIndex("by_source", (q) =>
        q.eq("sourceType", sourceType).eq("sourceId", sourceId),
      )
      .collect(),
  );

const edgesOf = (t: T, docId: Id<"documents">): Promise<Rows> =>
  t.run((ctx) =>
    ctx.db
      .query("graphEdges")
      .withIndex("by_source", (q) => q.eq("sourceId", docId))
      .collect(),
  );

/** The API links naming a document (any space). */
const linksNaming = (t: T, documentName: string): Promise<Rows> =>
  t.run(async (ctx) =>
    (await ctx.db.query("apiLinks").collect()).filter(
      (r) => r.documentName === documentName,
    ),
  );

const linksOfSpec = (t: T, specId: Id<"specs">): Promise<Rows> =>
  t.run((ctx) =>
    ctx.db
      .query("apiLinks")
      .withIndex("by_spec_endpoint", (q) => q.eq("specId", specId))
      .collect(),
  );

const draftsOfSpec = (t: T, specId: Id<"specs">): Promise<Rows> =>
  t.run((ctx) =>
    ctx.db
      .query("processDrafts")
      .withIndex("by_spec", (q) => q.eq("specId", specId))
      .collect(),
  );

describe("moveDocuments (S4)", () => {
  it("moves two documents with their chunks, graph edges and links; a bystander stays", async () => {
    const t = convexTest(schema, modules);
    const { def, byName } = await readySpaces(t, ["B"]);
    const spec = await addSpec(t, "Orders API", def);
    const alpha = await addDocument(t, "Alpha", def);
    const beta = await addDocument(t, "Beta", def);
    const keep = await addDocument(t, "Keep", def);
    for (const [id, name] of [
      [alpha, "Alpha"],
      [beta, "Beta"],
      [keep, "Keep"],
    ] as const) {
      await addChunks(t, "document", id, 2, def);
      await addDocumentChildren(t, id, name, spec, def);
    }

    const res = await asUser(t).mutation(api.spaceMove.moveDocuments, {
      ids: [alpha, beta],
      toSpaceId: byName.B,
    });
    expect(res).toEqual({ moved: [alpha, beta], blocked: [] });
    await t.finishAllScheduledFunctions(vi.runAllTimers);

    expect(await spaceOfDoc(t, alpha)).toBe(byName.B);
    expect(spaceIds(await chunksOf(t, "document", alpha))).toEqual([
      byName.B,
      byName.B,
    ]);
    expect(spaceIds(await edgesOf(t, alpha))).toEqual([byName.B]);
    expect(spaceIds(await linksNaming(t, "Alpha"))).toEqual([byName.B]);
    expect(await spaceOfDoc(t, beta)).toBe(byName.B);
    expect(spaceIds(await chunksOf(t, "document", beta))).toEqual([
      byName.B,
      byName.B,
    ]);
    expect(spaceIds(await linksNaming(t, "Beta"))).toEqual([byName.B]);

    expect(await spaceOfDoc(t, keep)).toBe(def);
    expect(spaceIds(await chunksOf(t, "document", keep))).toEqual([def, def]);
    expect(spaceIds(await edgesOf(t, keep))).toEqual([def]);
    expect(spaceIds(await linksNaming(t, "Keep"))).toEqual([def]);
  });

  it("the document moves at once; its children follow through the scheduled job", async () => {
    const t = convexTest(schema, modules);
    const { def, byName } = await readySpaces(t, ["B"]);
    const spec = await addSpec(t, "Orders API", def);
    const alpha = await addDocument(t, "Alpha", def);
    await addChunks(t, "document", alpha, 2, def);
    await addDocumentChildren(t, alpha, "Alpha", spec, def);

    await asUser(t).mutation(api.spaceMove.moveDocuments, {
      ids: [alpha],
      toSpaceId: byName.B,
    });
    expect(await spaceOfDoc(t, alpha)).toBe(byName.B);
    expect(spaceIds(await chunksOf(t, "document", alpha))).toEqual([def, def]);
    expect(spaceIds(await edgesOf(t, alpha))).toEqual([def]);
    expect(spaceIds(await linksNaming(t, "Alpha"))).toEqual([def]);

    await t.finishAllScheduledFunctions(vi.runAllTimers);
    expect(spaceIds(await chunksOf(t, "document", alpha))).toEqual([
      byName.B,
      byName.B,
    ]);
    expect(spaceIds(await edgesOf(t, alpha))).toEqual([byName.B]);
    expect(spaceIds(await linksNaming(t, "Alpha"))).toEqual([byName.B]);
  });

  it("a name already in the target blocks only that document; nothing is overwritten", async () => {
    const t = convexTest(schema, modules);
    const { def, byName } = await readySpaces(t, ["B"]);
    const alpha = await addDocument(t, "Alpha", def);
    const beta = await addDocument(t, "Beta", def);
    const inTarget = await addDocument(t, "Alpha", byName.B);
    await addChunks(t, "document", alpha, 1, def);

    const res = await asUser(t).mutation(api.spaceMove.moveDocuments, {
      ids: [alpha, beta],
      toSpaceId: byName.B,
    });
    expect(res).toEqual({
      moved: [beta],
      blocked: [
        {
          name: "Alpha",
          reason: 'A document named "Alpha" already exists in B.',
          code: "docNameTaken",
          params: { name: "Alpha", space: "B" },
        },
      ],
    });
    await t.finishAllScheduledFunctions(vi.runAllTimers);

    expect(await spaceOfDoc(t, alpha)).toBe(def);
    expect(spaceIds(await chunksOf(t, "document", alpha))).toEqual([def]);
    expect(await t.run((ctx) => ctx.db.get(inTarget))).toMatchObject({
      name: "Alpha",
      spaceId: byName.B,
    });
    expect(await spaceOfDoc(t, beta)).toBe(byName.B);
  });

  it("a document from another space is blocked and does not move", async () => {
    const t = convexTest(schema, modules);
    const { byName } = await readySpaces(t, ["B", "C"]);
    const elsewhere = await addDocument(t, "Gamma", byName.B);

    const res = await asUser(t).mutation(api.spaceMove.moveDocuments, {
      ids: [elsewhere],
      toSpaceId: byName.C,
    });
    expect(res).toEqual({
      moved: [],
      blocked: [{ name: "Gamma", reason: "not in this space", code: "notInSpace" }],
    });
    expect(await spaceOfDoc(t, elsewhere)).toBe(byName.B);
  });

  it("more than 200 chunks: one run moves 200, and the scheduled runs move the rest", async () => {
    const t = convexTest(schema, modules);
    const { def, byName } = await readySpaces(t, ["B"]);
    const big = await addDocument(t, "Big", def);
    await addChunks(t, "document", big, 450, def);

    await asUser(t).mutation(api.spaceMove.moveDocuments, {
      ids: [big],
      toSpaceId: byName.B,
    });
    await t.mutation(internal.spaceMove.moveChildren, {
      job: { kind: "document", id: big, fromSpaceId: def },
    });
    expect(
      spaceIds(await chunksOf(t, "document", big)).filter(
        (s) => s === byName.B,
      ),
    ).toHaveLength(200);

    await t.finishAllScheduledFunctions(vi.runAllTimers);
    expect(spaceIds(await chunksOf(t, "document", big))).toEqual(
      Array(450).fill(byName.B),
    );
  });

  it("a document moved again before its children drained ends with every child in the latest space", async () => {
    const t = convexTest(schema, modules);
    const { def, byName } = await readySpaces(t, ["B", "C"]);
    const spec = await addSpec(t, "Orders API", def);
    const alpha = await addDocument(t, "Alpha", def);
    await addChunks(t, "document", alpha, 3, def);
    await addDocumentChildren(t, alpha, "Alpha", spec, def);

    await asUser(t).mutation(api.spaceMove.moveDocuments, {
      ids: [alpha],
      toSpaceId: byName.B,
    });
    await useSpace(t, "user1", byName.B);
    await asUser(t).mutation(api.spaceMove.moveDocuments, {
      ids: [alpha],
      toSpaceId: byName.C,
    });
    await t.finishAllScheduledFunctions(vi.runAllTimers);

    expect(await spaceOfDoc(t, alpha)).toBe(byName.C);
    expect(spaceIds(await chunksOf(t, "document", alpha))).toEqual(
      Array(3).fill(byName.C),
    );
    expect(spaceIds(await edgesOf(t, alpha))).toEqual([byName.C]);
    expect(spaceIds(await linksNaming(t, "Alpha"))).toEqual([byName.C]);
  });

  it("refuses more than the id cap, and accepts exactly the cap", async () => {
    const t = convexTest(schema, modules);
    const { def, byName } = await readySpaces(t, ["B"]);
    const ids: Id<"documents">[] = [];
    for (let i = 0; i <= MAX_MOVE_IDS; i++)
      ids.push(await addDocument(t, `Doc ${i}`, def));

    await expect(
      asUser(t).mutation(api.spaceMove.moveDocuments, {
        ids,
        toSpaceId: byName.B,
      }),
    ).rejects.toThrow(`Move at most ${MAX_MOVE_IDS} documents at a time.`);
    const res = await asUser(t).mutation(api.spaceMove.moveDocuments, {
      ids: ids.slice(0, MAX_MOVE_IDS),
      toSpaceId: byName.B,
    });
    expect(res.moved).toHaveLength(MAX_MOVE_IDS);
    expect(res.blocked).toEqual([]);
  });

  it("refuses a target that is the current space or no longer exists", async () => {
    const t = convexTest(schema, modules);
    const { def } = await readySpaces(t, ["B"]);
    const alpha = await addDocument(t, "Alpha", def);
    const gone = await t.run(async (ctx) => {
      const id = await ctx.db.insert("spaces", {
        name: "Old",
        createdAt: 1,
        createdBy: "test",
      });
      await ctx.db.delete(id);
      return id;
    });

    await expect(
      asUser(t).mutation(api.spaceMove.moveDocuments, {
        ids: [alpha],
        toSpaceId: def,
      }),
    ).rejects.toThrow("Pick another space to move to.");
    await expect(
      asUser(t).mutation(api.spaceMove.moveDocuments, {
        ids: [alpha],
        toSpaceId: gone,
      }),
    ).rejects.toThrow("That space no longer exists.");
    expect(await spaceOfDoc(t, alpha)).toBe(def);
  });
});

describe("moveSpec (S5)", () => {
  it("moves the spec with its chunks, links and drafts, and leaves another spec in place", async () => {
    const t = convexTest(schema, modules);
    const { def, byName } = await readySpaces(t, ["B"]);
    const spec = await addSpec(t, "Orders API", def);
    const other = await addSpec(t, "Billing API", def);
    for (const id of [spec, other]) {
      await addChunks(t, "spec", id, 2, def);
      await addSpecChildren(t, id, def);
    }

    const res = await asUser(t).mutation(api.spaceMove.moveSpec, {
      specId: spec,
      toSpaceId: byName.B,
    });
    expect(res).toEqual({ moved: [spec], blocked: [] });
    await t.finishAllScheduledFunctions(vi.runAllTimers);

    expect(await spaceOfSpec(t, spec)).toBe(byName.B);
    expect(spaceIds(await chunksOf(t, "spec", spec))).toEqual([
      byName.B,
      byName.B,
    ]);
    expect(spaceIds(await linksOfSpec(t, spec))).toEqual([byName.B]);
    expect(spaceIds(await draftsOfSpec(t, spec))).toEqual([byName.B]);

    expect(await spaceOfSpec(t, other)).toBe(def);
    expect(spaceIds(await chunksOf(t, "spec", other))).toEqual([def, def]);
    expect(spaceIds(await linksOfSpec(t, other))).toEqual([def]);
    expect(spaceIds(await draftsOfSpec(t, other))).toEqual([def]);
  });

  it("another user's spec is 'Spec not found' and does not move", async () => {
    const t = convexTest(schema, modules);
    const { def, byName } = await readySpaces(t, ["B"]);
    const theirs = await addSpec(t, "Theirs", def, "user2");

    await expect(
      asUser(t).mutation(api.spaceMove.moveSpec, {
        specId: theirs,
        toSpaceId: byName.B,
      }),
    ).rejects.toThrow("Spec not found");
    expect(await spaceOfSpec(t, theirs)).toBe(def);
  });

  it("the caller's own spec in another space is blocked and does not move", async () => {
    const t = convexTest(schema, modules);
    const { byName } = await readySpaces(t, ["B", "C"]);
    const spec = await addSpec(t, "Orders API", byName.B);

    const res = await asUser(t).mutation(api.spaceMove.moveSpec, {
      specId: spec,
      toSpaceId: byName.C,
    });
    expect(res).toEqual({
      moved: [],
      blocked: [{ name: "Orders API", reason: "not in this space", code: "notInSpace" }],
    });
    expect(await spaceOfSpec(t, spec)).toBe(byName.B);
  });
});

describe("whereIsDocument (S6)", () => {
  it("null when the current space has the name; the other space's name when it does not; null when nowhere", async () => {
    const t = convexTest(schema, modules);
    const { def, byName } = await readySpaces(t, ["B"]);
    await addDocument(t, "Alpha", def);
    await addDocument(t, "Beta", byName.B);
    await addDocument(t, "Shared", def);
    await addDocument(t, "Shared", byName.B);

    expect(
      await asUser(t).query(api.spaceMove.whereIsDocument, { name: "Alpha" }),
    ).toBeNull();
    expect(
      await asUser(t).query(api.spaceMove.whereIsDocument, { name: "Shared" }),
    ).toBeNull();
    expect(
      await asUser(t).query(api.spaceMove.whereIsDocument, { name: "Beta" }),
    ).toEqual({
      spaceId: byName.B,
      spaceName: "B",
    });
    expect(
      await asUser(t).query(api.spaceMove.whereIsDocument, { name: "Gamma" }),
    ).toBeNull();

    await useSpace(t, "user1", byName.B);
    expect(
      await asUser(t).query(api.spaceMove.whereIsDocument, { name: "Alpha" }),
    ).toEqual({
      spaceId: def,
      spaceName: "Default",
    });
  });
});

describe("whereIsChat", () => {
  it("names the space of the caller's chat only when it is another space", async () => {
    const t = convexTest(schema, modules);
    const { def, byName } = await readySpaces(t, ["B"]);
    const chat = (userId: string, spaceId?: Id<"spaces">) =>
      t.run((ctx) =>
        ctx.db.insert("chats", {
          userId,
          title: "Q",
          createdAt: 1,
          updatedAt: 1,
          ...withSpace(spaceId),
        }),
      );
    const inB = await chat("user1", byName.B);
    const inDefault = await chat("user1", def);
    const theirs = await chat("user2", byName.B);
    const spaceless = await chat("user1");

    expect(
      await asUser(t).query(api.spaceMove.whereIsChat, { chatId: inB }),
    ).toEqual({
      spaceId: byName.B,
      spaceName: "B",
    });
    expect(
      await asUser(t).query(api.spaceMove.whereIsChat, { chatId: inDefault }),
    ).toBeNull();
    expect(
      await asUser(t).query(api.spaceMove.whereIsChat, { chatId: theirs }),
    ).toBeNull();
    expect(
      await asUser(t).query(api.spaceMove.whereIsChat, { chatId: spaceless }),
    ).toBeNull();
  });
});

describe("spaces not ready", () => {
  it("refuses moves and answers null when there is no Default row", async () => {
    const t = convexTest(schema, modules);
    const b = await t.run((ctx) =>
      ctx.db.insert("spaces", { name: "B", createdAt: 1, createdBy: "test" }),
    );
    const doc = await addDocument(t, "Alpha", undefined);
    const spec = await addSpec(t, "Orders API", undefined);

    await expect(
      asUser(t).mutation(api.spaceMove.moveDocuments, {
        ids: [doc],
        toSpaceId: b,
      }),
    ).rejects.toThrow("Spaces are not set up yet.");
    await expect(
      asUser(t).mutation(api.spaceMove.moveSpec, {
        specId: spec,
        toSpaceId: b,
      }),
    ).rejects.toThrow("Spaces are not set up yet.");
    expect(
      await asUser(t).query(api.spaceMove.whereIsDocument, { name: "Alpha" }),
    ).toBeNull();
    expect((await t.run((ctx) => ctx.db.get(doc)))?.spaceId).toBeUndefined();
  });

  it("refuses moves while the backfill is migrating", async () => {
    const t = convexTest(schema, modules);
    await t.run((ctx) =>
      ctx.db.insert("spaces", {
        name: "Default",
        createdAt: 1,
        createdBy: "test",
        isDefault: true,
        ready: false,
      }),
    );
    const b = await t.run((ctx) =>
      ctx.db.insert("spaces", { name: "B", createdAt: 1, createdBy: "test" }),
    );
    const doc = await addDocument(t, "Alpha", undefined);

    await expect(
      asUser(t).mutation(api.spaceMove.moveDocuments, {
        ids: [doc],
        toSpaceId: b,
      }),
    ).rejects.toThrow(/being set up/);
  });

  it("whereIsChat is null while migrating, even for a chat the backfill already tagged with Default", async () => {
    const t = convexTest(schema, modules);
    const def = await t.run((ctx) =>
      ctx.db.insert("spaces", {
        name: "Default",
        createdAt: 1,
        createdBy: "test",
        isDefault: true,
        ready: false,
      }),
    );
    const chatId = await t.run((ctx) =>
      ctx.db.insert("chats", {
        userId: "user1",
        title: "Q",
        createdAt: 1,
        updatedAt: 1,
        spaceId: def,
      }),
    );

    expect(
      await asUser(t).query(api.spaceMove.whereIsChat, { chatId }),
    ).toBeNull();
  });
});
