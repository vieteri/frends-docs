import { convexTest } from "convex-test";
import { describe, expect, it } from "vitest";
import { api } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import schema from "./schema";
import { modules } from "./test.setup";

const SIGNED_IN = { subject: "user1|session1" };
const OTHER_USER = { subject: "user2|session2" };

const SPEC = JSON.stringify({
  openapi: "3.0.0",
  info: { title: "Orders", version: "1.0.0" },
  paths: {},
});

/** Inserts a specs row directly, for tests that need explicit timestamps or state. */
async function insertSpec(
  t: ReturnType<typeof convexTest>,
  over: {
    userId?: string;
    specName?: string;
    specVersion?: string;
    fullSpec?: string;
    updatedAt?: number;
    indexStatus?: "pending" | "indexed" | "error";
    indexError?: string;
  } = {},
): Promise<Id<"specs">> {
  return t.run((ctx) =>
    ctx.db.insert("specs", {
      userId: over.userId ?? "user1",
      specName: over.specName ?? "Orders",
      specVersion: over.specVersion,
      fullSpec: over.fullSpec ?? SPEC,
      updatedAt: over.updatedAt ?? 1,
      indexStatus: over.indexStatus ?? "indexed",
      indexError: over.indexError,
    }),
  );
}

/** Inserts a chunks row for one source, for remove's cleanup. */
async function insertChunk(
  t: ReturnType<typeof convexTest>,
  sourceType: "document" | "spec",
  sourceId: string,
): Promise<Id<"chunks">> {
  return t.run((ctx) =>
    ctx.db.insert("chunks", {
      sourceType,
      sourceId,
      sourceName: "Orders",
      visibility: "user1",
      ordinal: 0,
      heading: "h",
      text: "t",
      summary: "s",
      keywords: [],
      searchText: "t",
    }),
  );
}

/** Scheduled jobs other than the round 23 stuck-index checks (indexing.runs.test covers those). */
async function scheduledJobs(t: ReturnType<typeof convexTest>) {
  const jobs = await t.run((ctx) => ctx.db.system.query("_scheduled_functions").collect());
  return jobs.filter((job) => job.name !== "indexing:expireIfStuck");
}

describe("auth (S2)", () => {
  it("rejects every public function when signed out and writes nothing", async () => {
    const t = convexTest(schema, modules);
    const id = await insertSpec(t);

    await expect(t.query(api.specs.list, {})).rejects.toThrow(/Not signed in/);
    await expect(t.query(api.specs.get, { id })).rejects.toThrow(/Not signed in/);
    await expect(
      t.mutation(api.specs.create, { specName: "New", fullSpec: SPEC }),
    ).rejects.toThrow(/Not signed in/);
    await expect(t.mutation(api.specs.update, { id, specName: "Renamed" })).rejects.toThrow(/Not signed in/);
    await expect(t.mutation(api.specs.remove, { id })).rejects.toThrow(/Not signed in/);

    const rows = await t.run((ctx) => ctx.db.query("specs").collect());
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ specName: "Orders" });
    expect(await scheduledJobs(t)).toHaveLength(0);
  });
});

describe("create (S8 import)", () => {
  it("stores the trimmed name, the version and the JSON text as given, as pending", async () => {
    const t = convexTest(schema, modules);
    const before = Date.now();
    const id = await t.withIdentity(SIGNED_IN).mutation(api.specs.create, {
      specName: "  Orders  ",
      specVersion: "1.0.0",
      fullSpec: SPEC,
    });
    const after = Date.now();

    const row = await t.run((ctx) => ctx.db.get(id));
    expect(row).toMatchObject({
      userId: "user1",
      specName: "Orders",
      specVersion: "1.0.0",
      fullSpec: SPEC,
      indexStatus: "pending",
    });
    expect(row!.updatedAt).toBeGreaterThanOrEqual(before);
    expect(row!.updatedAt).toBeLessThanOrEqual(after);
  });

  it("accepts a spec without a version", async () => {
    const t = convexTest(schema, modules);
    const id = await t.withIdentity(SIGNED_IN).mutation(api.specs.create, { specName: "Orders", fullSpec: SPEC });
    const row = await t.run((ctx) => ctx.db.get(id));
    expect(row!.specVersion).toBeUndefined();
  });

  it("rejects a blank name and writes nothing", async () => {
    const t = convexTest(schema, modules);
    await expect(
      t.withIdentity(SIGNED_IN).mutation(api.specs.create, { specName: "   ", fullSpec: SPEC }),
    ).rejects.toThrow(/Spec name is required/);
    expect(await t.run((ctx) => ctx.db.query("specs").collect())).toHaveLength(0);
    expect(await scheduledJobs(t)).toHaveLength(0);
  });

  it.each([
    ["YAML text", "openapi: 3.0.0\ninfo:\n  title: Orders"],
    ["an empty string", ""],
    ["truncated JSON", '{"openapi": "3.0.0"'],
  ])("rejects %s that is not valid JSON and writes nothing", async (_label, fullSpec) => {
    const t = convexTest(schema, modules);
    await expect(
      t.withIdentity(SIGNED_IN).mutation(api.specs.create, { specName: "Orders", fullSpec }),
    ).rejects.toThrow(/Spec must be valid JSON/);
    expect(await t.run((ctx) => ctx.db.query("specs").collect())).toHaveLength(0);
    expect(await scheduledJobs(t)).toHaveLength(0);
  });

  it("schedules indexing:indexSpec for the new spec", async () => {
    const t = convexTest(schema, modules);
    const id = await t.withIdentity(SIGNED_IN).mutation(api.specs.create, { specName: "Orders", fullSpec: SPEC });

    const jobs = await scheduledJobs(t);
    expect(jobs).toHaveLength(1);
    expect(jobs[0]).toMatchObject({ name: "indexing:indexSpec", args: [{ specId: id }] });
  });
});

describe("list and get (S8 read)", () => {
  it("lists only the caller's specs, newest updatedAt first", async () => {
    const t = convexTest(schema, modules);
    await insertSpec(t, { specName: "Oldest", updatedAt: 1 });
    await insertSpec(t, { specName: "Newest", updatedAt: 3 });
    await insertSpec(t, { specName: "Middle", updatedAt: 2 });
    await insertSpec(t, { userId: "user2", specName: "Not mine", updatedAt: 9 });

    const mine = await t.withIdentity(SIGNED_IN).query(api.specs.list, {});
    expect(mine.map((s) => s.specName)).toEqual(["Newest", "Middle", "Oldest"]);
  });

  it("returns an empty list when the caller has no specs", async () => {
    const t = convexTest(schema, modules);
    await insertSpec(t, { userId: "user2" });
    expect(await t.withIdentity(SIGNED_IN).query(api.specs.list, {})).toEqual([]);
  });

  it("get returns the caller's own spec and null for someone else's or a deleted one", async () => {
    const t = convexTest(schema, modules);
    const id = await insertSpec(t, { specName: "Orders", specVersion: "1.0.0" });
    const gone = await insertSpec(t);
    await t.run((ctx) => ctx.db.delete(gone));

    expect(await t.withIdentity(SIGNED_IN).query(api.specs.get, { id })).toMatchObject({
      _id: id,
      specName: "Orders",
      specVersion: "1.0.0",
    });
    expect(await t.withIdentity(OTHER_USER).query(api.specs.get, { id })).toBeNull();
    expect(await t.withIdentity(SIGNED_IN).query(api.specs.get, { id: gone })).toBeNull();
  });
});

describe("update (S8 edit save)", () => {
  it("owner changes only the version: no re-index, updatedAt stamped", async () => {
    const t = convexTest(schema, modules);
    const id = await insertSpec(t, { specVersion: "1.0.0", updatedAt: 1, indexStatus: "indexed" });

    await t.withIdentity(SIGNED_IN).mutation(api.specs.update, { id, specVersion: "2.0.0" });

    const row = await t.run((ctx) => ctx.db.get(id));
    expect(row).toMatchObject({ specVersion: "2.0.0", fullSpec: SPEC, specName: "Orders", indexStatus: "indexed" });
    expect(row!.updatedAt).toBeGreaterThan(1);
    expect(await scheduledJobs(t)).toHaveLength(0);
  });

  it("changing the spec text sets pending, clears the old error and schedules indexSpec", async () => {
    const t = convexTest(schema, modules);
    const id = await insertSpec(t, { indexStatus: "error", indexError: "boom" });
    const edited = JSON.stringify({ openapi: "3.0.0", info: { title: "Orders", version: "1.1.0" }, paths: {} });

    await t.withIdentity(SIGNED_IN).mutation(api.specs.update, { id, fullSpec: edited });

    const row = await t.run((ctx) => ctx.db.get(id));
    expect(row).toMatchObject({ fullSpec: edited, indexStatus: "pending" });
    expect(row!.indexError).toBeUndefined();
    const jobs = await scheduledJobs(t);
    expect(jobs).toHaveLength(1);
    expect(jobs[0]).toMatchObject({ name: "indexing:indexSpec", args: [{ specId: id }] });
  });

  it("changing the name sets pending and schedules indexSpec", async () => {
    const t = convexTest(schema, modules);
    const id = await insertSpec(t);

    await t.withIdentity(SIGNED_IN).mutation(api.specs.update, { id, specName: "Renamed" });

    expect(await t.run((ctx) => ctx.db.get(id))).toMatchObject({ specName: "Renamed", indexStatus: "pending" });
    expect(await scheduledJobs(t)).toHaveLength(1);
  });

  it("saving the same name and text again does not re-index", async () => {
    const t = convexTest(schema, modules);
    const id = await insertSpec(t, { indexStatus: "indexed" });

    await t.withIdentity(SIGNED_IN).mutation(api.specs.update, { id, specName: "Orders", fullSpec: SPEC });

    expect(await t.run((ctx) => ctx.db.get(id))).toMatchObject({ indexStatus: "indexed" });
    expect(await scheduledJobs(t)).toHaveLength(0);
  });

  it("trims a new name and rejects a blank one", async () => {
    const t = convexTest(schema, modules);
    const id = await insertSpec(t);
    const user = t.withIdentity(SIGNED_IN);

    await user.mutation(api.specs.update, { id, specName: "  Renamed  " });
    expect(await t.run((ctx) => ctx.db.get(id))).toMatchObject({ specName: "Renamed" });

    await expect(user.mutation(api.specs.update, { id, specName: "  " })).rejects.toThrow(/Spec name is required/);
    expect(await t.run((ctx) => ctx.db.get(id))).toMatchObject({ specName: "Renamed" });
  });

  it("rejects text that is not JSON and leaves the row alone", async () => {
    const t = convexTest(schema, modules);
    const id = await insertSpec(t);

    await expect(
      t.withIdentity(SIGNED_IN).mutation(api.specs.update, { id, fullSpec: "not json" }),
    ).rejects.toThrow(/Spec must be valid JSON/);

    expect(await t.run((ctx) => ctx.db.get(id))).toMatchObject({ fullSpec: SPEC, indexStatus: "indexed" });
    expect(await scheduledJobs(t)).toHaveLength(0);
  });

  it("another user's spec throws Spec not found and changes nothing", async () => {
    const t = convexTest(schema, modules);
    const id = await insertSpec(t, { specVersion: "1.0.0" });

    await expect(
      t.withIdentity(OTHER_USER).mutation(api.specs.update, { id, specVersion: "9.9.9", specName: "Stolen" }),
    ).rejects.toThrow(/Spec not found/);

    expect(await t.run((ctx) => ctx.db.get(id))).toMatchObject({ specName: "Orders", specVersion: "1.0.0" });
    expect(await scheduledJobs(t)).toHaveLength(0);
  });

  it("a deleted spec throws Spec not found", async () => {
    const t = convexTest(schema, modules);
    const id = await insertSpec(t);
    await t.run((ctx) => ctx.db.delete(id));

    await expect(t.withIdentity(SIGNED_IN).mutation(api.specs.update, { id, specName: "Renamed" })).rejects.toThrow(
      /Spec not found/,
    );
  });
});

describe("remove (S8 delete)", () => {
  it("deletes the spec and its own chunks, leaving document chunks and other specs' chunks", async () => {
    const t = convexTest(schema, modules);
    const id = await insertSpec(t);
    const otherSpec = await insertSpec(t, { specName: "Other" });
    const ownChunk = await insertChunk(t, "spec", id);
    const documentChunk = await insertChunk(t, "document", id);
    const otherChunk = await insertChunk(t, "spec", otherSpec);

    expect(await t.withIdentity(SIGNED_IN).mutation(api.specs.remove, { id })).toBeNull();

    expect(await t.run((ctx) => ctx.db.get(id))).toBeNull();
    expect(await t.run((ctx) => ctx.db.get(ownChunk))).toBeNull();
    expect(await t.run((ctx) => ctx.db.get(documentChunk))).not.toBeNull();
    expect(await t.run((ctx) => ctx.db.get(otherChunk))).not.toBeNull();
    expect(await t.run((ctx) => ctx.db.get(otherSpec))).not.toBeNull();
  });

  it("another user's spec throws Spec not found and deletes nothing", async () => {
    const t = convexTest(schema, modules);
    const id = await insertSpec(t);
    const chunk = await insertChunk(t, "spec", id);

    await expect(t.withIdentity(OTHER_USER).mutation(api.specs.remove, { id })).rejects.toThrow(/Spec not found/);

    expect(await t.run((ctx) => ctx.db.get(id))).not.toBeNull();
    expect(await t.run((ctx) => ctx.db.get(chunk))).not.toBeNull();
  });
});
