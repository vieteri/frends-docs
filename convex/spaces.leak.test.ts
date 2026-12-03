/**
 * T112 — S2 leak test. Two ready spaces hold the same kinds of rows; every text field carries the space's marker.
 * With Default current, no public read (lists, by-id reads of B's rows, search, answer context) may return B's marker,
 * and the list reads must return Default's marker (so a test that returns nothing at all can't pass).
 */
import { convexTest } from "convex-test";
import { describe, expect, it } from "vitest";
import { api, internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import schema from "./schema";
import { modules } from "./test.setup";
import { readySpaces, useSpace } from "./lib/space.testkit";

const ME = { subject: "user1|s1" };
const A = "ALPHAMARK";
const B = "BETAMARK";

type Seeded = {
  doc: Id<"documents">;
  spec: Id<"specs">;
  chat: Id<"chats">;
  question: Id<"questions">;
  legacy: Id<"questions">;
  generation: Id<"generations">;
  job: Id<"importJobs">;
  draft: Id<"processDrafts">;
};

function seed(t: ReturnType<typeof convexTest>, spaceId: Id<"spaces">, m: string): Promise<Seeded> {
  return t.run(async (ctx) => {
    const now = Date.now();
    const name = `${m} Orders`;
    const doc = await ctx.db.insert("documents", {
      name, description: `${m} description`, bpmn: "{}", document: `# ${m}`, rank: 5, updatedAt: now, updatedBy: "u",
      indexStatus: "indexed", spaceId,
    });
    await ctx.db.insert("chunks", {
      sourceType: "document", sourceId: doc, sourceName: name, visibility: "shared", ordinal: 0, heading: m,
      text: `${m} tilaus`, summary: m, keywords: ["tilaus"], searchText: `tilaus ${m}`, spaceId,
    });
    const fullSpec = JSON.stringify({
      openapi: "3.0.0", info: { title: `${m} API`, version: "1" },
      paths: { [`/${m.toLowerCase()}`]: { get: { summary: m, responses: { "200": { description: "ok" } } } } },
    });
    const spec = await ctx.db.insert("specs", {
      userId: "user1", specName: `${m} API`, fullSpec, updatedAt: now, indexStatus: "indexed", spaceId,
    });
    await ctx.db.insert("chunks", {
      sourceType: "spec", sourceId: spec, sourceName: `${m} API`, visibility: "user1", ordinal: 0, heading: m,
      text: `${m} tilaus`, summary: m, keywords: ["tilaus"], searchText: `tilaus ${m}`, spaceId,
    });
    await ctx.db.insert("apiLinks", {
      userId: "user1", specId: spec, method: "GET", path: `/${m.toLowerCase()}`, documentName: name, origin: "manual",
      updatedAt: now, spaceId,
    });
    const draft = await ctx.db.insert("processDrafts", {
      userId: "user1", specId: spec, method: "GET", path: `/${m.toLowerCase()}`, name: `${m} draft`, description: m,
      steps: [], processJson: "{}", createdAt: now, spaceId,
    });
    const chat = await ctx.db.insert("chats", { userId: "user1", title: `${m} chat`, createdAt: now, updatedAt: now, spaceId });
    const turn = {
      userId: "user1", status: "done" as const, keywords: [], answer: `${m} answer`, sources: [], citations: [],
      createdAt: now, spaceId,
    };
    const question = await ctx.db.insert("questions", { ...turn, question: `${m} question`, chatId: chat });
    const legacy = await ctx.db.insert("questions", { ...turn, question: `${m} legacy` });
    const generation = await ctx.db.insert("generations", {
      userId: "user1", processName: `${m} process`, input: "{}", status: "done", text: m, exampleNames: [], createdAt: now,
      spaceId,
    });
    const job = await ctx.db.insert("importJobs", { userId: "user1", specId: spec, status: "done", createdAt: now, spaceId });
    for (const [rel, toKey, toType] of [
      ["EXPOSES", `endpoint:GET /${m.toLowerCase()}`, "endpoint"],
      ["USES_ENV_GROUP", `envg:${m}`, "envGroup"],
      ["CALLS_HTTP", `host:${m.toLowerCase()}.example`, "host"],
      ["USES_ENV", `env:${m}.Url`, "envVar"],
    ] as const) {
      await ctx.db.insert("graphEdges", {
        sourceId: doc, processKey: `process:${m}`, processLabel: name, rel, toKey, toType, toLabel: m, uses: [], spaceId,
      });
    }
    await ctx.db.insert("graphSystems", {
      group: m, name: `${m} system`, status: "confirmed", updatedAt: now, updatedBy: "u", spaceId,
    });
    return { doc, spec, chat, question, legacy, generation, job, draft };
  });
}

/** A read's result as text; a refusal ("not found") counts as an empty result. */
async function text(read: () => Promise<unknown>): Promise<string> {
  try {
    return JSON.stringify((await read()) ?? null);
  } catch {
    return "refused";
  }
}

describe("S2 — nothing from another space leaks into the current one", () => {
  it("every public read with Default current shows Default's rows and none of B's", async () => {
    const t = convexTest(schema, modules);
    const { def, byName } = await readySpaces(t, ["B"]);
    await seed(t, def, A);
    const b = await seed(t, byName.B, B);
    await useSpace(t, "user1", def);
    const me = t.withIdentity(ME);

    const lists: Record<string, string> = {
      "ask.listConversations": await text(() => me.query(api.ask.listConversations, {})),
      "ask.listMine": await text(() => me.query(api.ask.listMine, {})),
      "documents.list": await text(() => me.query(api.documents.list, {})),
      "generate.listMine": await text(() => me.query(api.generate.listMine, {})),
      "graph.overview": await text(() => me.query(api.graph.overview, {})),
      "graphMap.map": await text(() => me.query(api.graphMap.map, {})),
      "graphSystems.list": await text(() => me.query(api.graphSystems.list, {})),
      "processDrafts.inventory": await text(() => me.query(api.processDrafts.inventory, {})),
      "specs.list": await text(() => me.query(api.specs.list, {})),
      "retrieval.searchChunks": await text(() =>
        t.query(internal.retrieval.searchChunks, { userId: "user1", spaceId: def, keywords: ["tilaus"], limit: 20 }),
      ),
      "answerData.context": await text(() => t.query(internal.answerData.context, { spaceId: def })),
    };
    for (const [fn, out] of Object.entries(lists)) {
      expect(out, `${fn} leaks B`).not.toContain(B);
      expect(out, `${fn} lost Default`).toContain(A);
    }

    const byId: Record<string, string> = {
      "documents.get": await text(() => me.query(api.documents.get, { name: `${B} Orders` })),
      "specs.get": await text(() => me.query(api.specs.get, { id: b.spec })),
      "apiLinks.forSpec": await text(() => me.query(api.apiLinks.forSpec, { specId: b.spec })),
      "ask.turns": await text(() => me.query(api.ask.turns, { chatId: b.chat })),
      "ask.get": await text(() => me.query(api.ask.get, { id: b.question })),
      "ask.get legacy": await text(() => me.query(api.ask.get, { id: b.legacy })),
      "generate.get": await text(() => me.query(api.generate.get, { id: b.generation })),
      "graph.forDocument": await text(() => me.query(api.graph.forDocument, { documentId: b.doc })),
      "graphMap.map(doc)": await text(() => me.query(api.graphMap.map, { documentId: b.doc })),
      "processDrafts.get": await text(() => me.query(api.processDrafts.get, { id: b.draft })),
      "processDrafts.listForSpec": await text(() => me.query(api.processDrafts.listForSpec, { specId: b.spec })),
      "processDrafts.exportsForSpec": await text(() => me.query(api.processDrafts.exportsForSpec, { specId: b.spec })),
      "processImport.get": await text(() => me.query(api.processImport.get, { jobId: b.job })),
      "processImport.latest": await text(() => me.query(api.processImport.latest, { specId: b.spec })),
    };
    for (const [fn, out] of Object.entries(byId)) expect(out, `${fn} leaks B`).not.toContain(B);
  });

  it("switching to B shows B's rows and none of Default's", async () => {
    const t = convexTest(schema, modules);
    const { def, byName } = await readySpaces(t, ["B"]);
    await seed(t, def, A);
    await seed(t, byName.B, B);
    await useSpace(t, "user1", byName.B);
    const me = t.withIdentity(ME);
    for (const read of [
      () => me.query(api.documents.list, {}),
      () => me.query(api.specs.list, {}),
      () => me.query(api.ask.listConversations, {}),
      () => me.query(api.graphMap.map, {}),
      () => me.query(api.graphSystems.list, {}),
      () => me.query(api.processDrafts.inventory, {}),
    ]) {
      const out = await text(read);
      expect(out).toContain(B);
      expect(out).not.toContain(A);
    }
  });
});
