import { convexTest } from "convex-test";
import { describe, expect, it } from "vitest";
import { api } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import schema from "./schema";
import { modules } from "./test.setup";
import { summaryFields } from "./lib/documentSummary";
import { writeGraphForDocument } from "./lib/graph";
import { readySpaces, useSpace } from "./lib/space.testkit";

const newTest = () => convexTest(schema, modules);
type Test = ReturnType<typeof newTest>;
const asUser = (t: Test, user = "user1") => t.withIdentity({ subject: `${user}|session1` });

const SPEC = {
  openapi: "3.0.1",
  info: { title: "Sample API", version: "1.0.0" },
  servers: [{ url: "https://api.example.com/api/v1/sample" }],
  paths: {
    "/items": { get: { summary: "List items" }, post: { summary: "Create item" } },
    "/items/{id}": { get: { summary: "Get item" } },
    "/proxy/x": { delete: {} },
  },
};

/** A minimal Frends export exposing `method route` through an HttpApiTrigger. */
function processJson(name: string, uid: string, routes: Array<[string, string]>): string {
  return JSON.stringify({
    name,
    uniqueIdentifier: uid,
    bpmn: "<xml/>",
    elementParameters: routes.map(([method, route], i) => ({
      id: `start${i}`,
      type: "Start",
      name: route,
      selectedTypeId: route.includes("{*") ? "HttpTrigger" : "HttpApiTrigger",
      parameters: { routeTemplate: route, httpMethod: method },
    })),
  });
}

async function seedDocument(t: Test, name: string, bpmn: string): Promise<Id<"documents">> {
  return t.run(async (ctx) => {
    const id = await ctx.db.insert("documents", {
      name,
      description: "",
      bpmn,
      document: "# doc",
      rank: 5,
      updatedAt: 1,
      updatedBy: "user1",
      indexStatus: "indexed",
    });
    await writeGraphForDocument(ctx, id, bpmn);
    return id;
  });
}

async function seedSpec(t: Test, userId = "user1", spec: unknown = SPEC): Promise<Id<"specs">> {
  return t.run((ctx) =>
    ctx.db.insert("specs", {
      userId,
      specName: "Sample API",
      fullSpec: JSON.stringify(spec),
      updatedAt: 1,
      indexStatus: "indexed",
    }),
  );
}

describe("apiLinks.forSpec", () => {
  it("matches archived processes by route and counts coverage", async () => {
    const t = newTest();
    await seedDocument(t, "Get item", processJson("Get item", "uid-1", [["GET", "api/v1/sample/items/{itemId}"]]));
    await seedDocument(t, "Get item twin", processJson("Get item", "uid-1", [["GET", "api/v1/sample/items/{itemId}"]]));
    await seedDocument(t, "Proxy", processJson("Proxy", "uid-2", [["ANY", "api/v1/sample/proxy/{*path}"]]));
    await seedDocument(t, "Other", processJson("Other", "uid-3", [["POST", "api/v1/other/items"]]));
    const specId = await seedSpec(t);

    const result = await asUser(t).query(api.apiLinks.forSpec, { specId });
    expect(result.coverage).toEqual({ covered: 2, total: 4 });
    expect(result.endpoints).toEqual([
      { method: "GET", path: "/items", summary: "List items", process: null, routeMatches: [] },
      { method: "POST", path: "/items", summary: "Create item", process: null, routeMatches: [] },
      {
        method: "GET",
        path: "/items/{id}",
        summary: "Get item",
        process: { documentName: "Get item", origin: "route" },
        routeMatches: ["Get item", "Get item twin"],
      },
      { method: "DELETE", path: "/proxy/x", process: { documentName: "Proxy", origin: "route" }, routeMatches: ["Proxy"] },
    ]);
  });

  it("is own-spec only", async () => {
    const t = newTest();
    const specId = await seedSpec(t, "user2");
    await expect(asUser(t).query(api.apiLinks.forSpec, { specId })).rejects.toThrow("Spec not found");
  });

  it("handles a spec that is not JSON-parsable or has no paths", async () => {
    const t = newTest();
    const specId = await t.run((ctx) =>
      ctx.db.insert("specs", { userId: "user1", specName: "x", fullSpec: "{", updatedAt: 1, indexStatus: "indexed" }),
    );
    expect(await asUser(t).query(api.apiLinks.forSpec, { specId })).toEqual({ endpoints: [], coverage: { covered: 0, total: 0 } });
  });
});

describe("apiLinks.link / unlink", () => {
  it("a stored link wins over a route match; unlink shows the route match again", async () => {
    const t = newTest();
    await seedDocument(t, "Get item", processJson("Get item", "uid-1", [["GET", "api/v1/sample/items/{id}"]]));
    await seedDocument(t, "Hand picked", processJson("Hand picked", "uid-9", []));
    const specId = await seedSpec(t);
    const user = asUser(t);

    await user.mutation(api.apiLinks.link, { specId, method: "GET", path: "/items/{id}", documentName: " Hand picked ", origin: "manual" });
    let rows = (await user.query(api.apiLinks.forSpec, { specId })).endpoints;
    expect(rows[2]!.process).toEqual({ documentName: "Hand picked", origin: "manual" });
    expect(rows[2]!.routeMatches).toEqual(["Get item"]);

    // Relinking replaces the row instead of adding one.
    await user.mutation(api.apiLinks.link, { specId, method: "GET", path: "/items/{id}", documentName: "Get item", origin: "imported" });
    expect(await t.run((ctx) => ctx.db.query("apiLinks").collect())).toHaveLength(1);

    await user.mutation(api.apiLinks.link, { specId, method: "POST", path: "/items", documentName: "Hand picked", origin: "generated" });
    const result = await user.query(api.apiLinks.forSpec, { specId });
    expect(result.coverage).toEqual({ covered: 2, total: 4 });

    await user.mutation(api.apiLinks.unlink, { specId, method: "GET", path: "/items/{id}" });
    rows = (await user.query(api.apiLinks.forSpec, { specId })).endpoints;
    expect(rows[2]!.process).toEqual({ documentName: "Get item", origin: "route" });
    // Unlinking again is a no-op.
    await user.mutation(api.apiLinks.unlink, { specId, method: "GET", path: "/items/{id}" });
  });

  it("ignores links to deleted documents and to endpoints no longer in the spec", async () => {
    const t = newTest();
    const docId = await seedDocument(t, "Gone", processJson("Gone", "uid-5", []));
    await seedDocument(t, "Kept", processJson("Kept", "uid-6", []));
    const specId = await seedSpec(t);
    const user = asUser(t);
    await user.mutation(api.apiLinks.link, { specId, method: "GET", path: "/items", documentName: "Gone", origin: "manual" });
    await user.mutation(api.apiLinks.link, { specId, method: "DELETE", path: "/proxy/x", documentName: "Kept", origin: "manual" });
    await t.run((ctx) => ctx.db.delete(docId));
    await t.run(async (ctx) => {
      const spec = { ...SPEC, paths: { "/items": SPEC.paths["/items"] } };
      await ctx.db.patch(specId, { fullSpec: JSON.stringify(spec) });
    });
    const result = await user.query(api.apiLinks.forSpec, { specId });
    expect(result.coverage).toEqual({ covered: 0, total: 2 });
  });

  it("rejects unknown endpoints, unknown documents and other users' specs", async () => {
    const t = newTest();
    await seedDocument(t, "Doc", processJson("Doc", "uid-7", []));
    const specId = await seedSpec(t);
    const otherSpec = await seedSpec(t, "user2");
    const user = asUser(t);
    await expect(
      user.mutation(api.apiLinks.link, { specId, method: "PUT", path: "/items", documentName: "Doc", origin: "manual" }),
    ).rejects.toThrow("Endpoint not found in the spec");
    await expect(
      user.mutation(api.apiLinks.link, { specId, method: "GET", path: "/items", documentName: "Nope", origin: "manual" }),
    ).rejects.toThrow("Document not found");
    await expect(
      user.mutation(api.apiLinks.link, { specId: otherSpec, method: "GET", path: "/items", documentName: "Doc", origin: "manual" }),
    ).rejects.toThrow("Spec not found");
    await expect(user.mutation(api.apiLinks.unlink, { specId: otherSpec, method: "GET", path: "/items" })).rejects.toThrow(
      "Spec not found",
    );
  });

  it("removing a spec removes its links", async () => {
    const t = newTest();
    await seedDocument(t, "Doc", processJson("Doc", "uid-8", []));
    const specId = await seedSpec(t);
    const user = asUser(t);
    await user.mutation(api.apiLinks.link, { specId, method: "GET", path: "/items", documentName: "Doc", origin: "manual" });
    await user.mutation(api.specs.remove, { id: specId });
    expect(await t.run((ctx) => ctx.db.query("apiLinks").collect())).toEqual([]);
  });
});

/**
 * Round 20 (S6, S7): Connections for an API take document names from `documentSummaries` once the backfill's
 * `migrations` row exists, and read full rows before that. Both paths must return the same rows.
 */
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

describe("apiLinks on document summaries (round 20, S6, S7)", () => {
  /** Route matches (with a twin), a stored link, and a stored link whose document has since been deleted. */
  async function seedApi(t: Test) {
    await seedDocument(t, "Get item", processJson("Get item", "uid-1", [["GET", "api/v1/sample/items/{itemId}"]]));
    await seedDocument(t, "Get item twin", processJson("Get item", "uid-1", [["GET", "api/v1/sample/items/{itemId}"]]));
    await seedDocument(t, "Proxy", processJson("Proxy", "uid-2", [["ANY", "api/v1/sample/proxy/{*path}"]]));
    await seedDocument(t, "Hand picked", processJson("Hand picked", "uid-9", []));
    const gone = await seedDocument(t, "Gone", processJson("Gone", "uid-5", []));
    const specId = await seedSpec(t);
    const user = asUser(t);
    await user.mutation(api.apiLinks.link, { specId, method: "POST", path: "/items", documentName: "Hand picked", origin: "manual" });
    await user.mutation(api.apiLinks.link, { specId, method: "GET", path: "/items", documentName: "Gone", origin: "manual" });
    await t.run((ctx) => ctx.db.delete(gone));
    return specId;
  }

  it("forSpec returns the same rows on both paths", async () => {
    const t = newTest();
    const specId = await seedApi(t);
    const kit = summaryKit(t);
    const forSpec = () => asUser(t).query(api.apiLinks.forSpec, { specId });
    const expected = await forSpec();

    // Not a vacuous comparison: a route match with its twin, a stored link, and a stale link that is ignored.
    expect(expected.endpoints.map((e) => e.process)).toEqual([
      null,
      { documentName: "Hand picked", origin: "manual" },
      { documentName: "Get item", origin: "route" },
      { documentName: "Proxy", origin: "route" },
    ]);
    expect(expected.endpoints[2]!.routeMatches).toEqual(["Get item", "Get item twin"]);

    await kit.copy();
    expect(await forSpec()).toEqual(expected); // summaries exist, flag not set: full rows
    await kit.ready();
    expect(await forSpec()).toEqual(expected); // flag set: summaries
  });

  it("once ready, no document row is needed (forSpec and link); before that, the summaries are ignored", async () => {
    const t = newTest();
    const specId = await seedApi(t);
    const kit = summaryKit(t);
    const user = asUser(t);
    const expected = await user.query(api.apiLinks.forSpec, { specId });

    await kit.copy();
    await kit.dropDocuments();
    // Not ready: the readers still go to the (now missing) documents.
    expect((await user.query(api.apiLinks.forSpec, { specId })).coverage).toEqual({ covered: 0, total: 4 });
    await expect(
      user.mutation(api.apiLinks.link, { specId, method: "GET", path: "/items", documentName: "Proxy", origin: "manual" }),
    ).rejects.toThrow("Document not found");

    await kit.ready();
    expect(await user.query(api.apiLinks.forSpec, { specId })).toEqual(expected);
    // link finds the document by name in the summaries; an unknown or deleted name is still refused.
    await user.mutation(api.apiLinks.link, { specId, method: "GET", path: "/items", documentName: "Proxy", origin: "manual" });
    await expect(
      user.mutation(api.apiLinks.link, { specId, method: "GET", path: "/items", documentName: "Gone", origin: "manual" }),
    ).rejects.toThrow("Document not found");
    const rows = (await user.query(api.apiLinks.forSpec, { specId })).endpoints;
    expect(rows[0]!.process).toEqual({ documentName: "Proxy", origin: "manual" });
  });

  it("a name in another space is not a document here, and routes match only the spec's space", async () => {
    const t = newTest();
    const { def, byName } = await readySpaces(t, ["B"]);
    const b = byName.B!;
    const spaced = (spaceId: Id<"spaces">, name: string, uid: string) =>
      t.run(async (ctx) => {
        const bpmn = processJson(name, uid, [["GET", "api/v1/sample/items/{itemId}"]]);
        const id = await ctx.db.insert("documents", {
          name, description: "", bpmn, document: "# doc", rank: 5, updatedAt: 1, updatedBy: "user1", indexStatus: "indexed", spaceId,
        });
        await writeGraphForDocument(ctx, id, bpmn);
        return id;
      });
    await spaced(def, "Get item", "uid-1");
    await spaced(b, "Get item in B", "uid-1");
    await spaced(b, "Only in B", "uid-2");
    const specId = await t.run((ctx) =>
      ctx.db.insert("specs", { userId: "user1", specName: "Sample API", fullSpec: JSON.stringify(SPEC), updatedAt: 1, indexStatus: "indexed", spaceId: def }),
    );
    await useSpace(t, "user1", def);
    const user = asUser(t);
    const read = async () => ({
      rows: await user.query(api.apiLinks.forSpec, { specId }),
      onlyInB: await user.mutation(api.apiLinks.link, { specId, method: "GET", path: "/items", documentName: "Only in B", origin: "manual" }).then(
        () => "linked",
        (e: Error) => String(e.message),
      ),
    });
    const expected = await read();
    expect(expected.rows.endpoints[2]!.routeMatches).toEqual(["Get item"]);
    expect(expected.onlyInB).toContain("Document not found");

    const kit = summaryKit(t);
    await kit.copy();
    await kit.ready();
    await kit.dropDocuments();
    expect(await read()).toEqual(expected);
  });
});
