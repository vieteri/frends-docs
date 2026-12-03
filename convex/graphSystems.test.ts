/** T042 — system names for environment groups (G1: suggest, G2: confirm and survive a re-save). */
import type Anthropic from "@anthropic-ai/sdk";
import { convexTest } from "convex-test";
import { afterEach, describe, expect, it, vi } from "vitest";
import { api, internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { MAX_EVIDENCE_CHARS, MAX_GROUPS_PER_CALL, MAX_NAME_CHARS, SYSTEM_PROMPT_TITLE, type GroupContext } from "./graphSystems";
import { installFakeClaude, type FakeCall } from "./lib/claude.fake";
import schema from "./schema";
import { modules } from "./test.setup";

const SIGNED_IN = { subject: "user1|session1" };
const newTest = () => convexTest(schema, modules);
type TestClient = ReturnType<typeof newTest>;

const MARKER = "ZEBRA-MARKER-7741";

type Answer = Array<{ group: string; name: string; evidence: string }>;

let fake: ReturnType<typeof installFakeClaude> | null = null;
afterEach(() => {
  fake?.restore();
  fake = null;
  vi.useRealTimers();
});

function isGraphCall(params: Anthropic.MessageCreateParams): boolean {
  return typeof params.system === "string" && params.system.includes(SYSTEM_PROMPT_TITLE);
}

function sentGroups(call: FakeCall): GroupContext[] {
  const first = call.params.messages[0];
  if (!first || typeof first.content !== "string") throw new Error("expected a text message");
  return (JSON.parse(first.content) as { groups: GroupContext[] }).groups;
}

/** Installs a fake Claude; `answer` gets the groups sent in the graph call. Other calls (indexing) get an empty reply. */
function useFake(answer: (sent: string[]) => Answer | "garbage") {
  fake = installFakeClaude((params) => {
    if (!isGraphCall(params)) return { text: "{}" };
    const first = params.messages[0];
    const sent = (JSON.parse(first && typeof first.content === "string" ? first.content : "{}") as { groups: GroupContext[] }).groups.map(
      (g) => g.group,
    );
    const a = answer(sent);
    return a === "garbage" ? { text: "not json" } : { json: { systems: a } };
  });
  return fake;
}

const graphCalls = () => (fake?.calls ?? []).filter((c) => isGraphCall(c.params));

async function graphUsage(t: TestClient) {
  return (await t.run((ctx) => ctx.db.query("usage").collect())).filter((u) => u.kind === "graph");
}

/** A document with edges to env groups (and their variables), written directly: no scheduler, no extraction. */
async function seedDoc(
  t: TestClient,
  name: string,
  opts: { description?: string; body?: string; groups: Record<string, string[]> },
): Promise<Id<"documents">> {
  return await t.run(async (ctx) => {
    const sourceId = await ctx.db.insert("documents", {
      name,
      description: opts.description ?? "",
      bpmn: "{}",
      document: opts.body ?? `# ${name}`,
      rank: 5,
      updatedAt: 1,
      updatedBy: "seed",
      indexStatus: "indexed",
    });
    const base = { sourceId, processKey: `process:${name}`, processLabel: name, uses: [] };
    for (const [group, vars] of Object.entries(opts.groups)) {
      await ctx.db.insert("graphEdges", { ...base, rel: "USES_ENV_GROUP", toKey: `envg:${group}`, toType: "envGroup", toLabel: group, group });
      for (const v of vars) {
        await ctx.db.insert("graphEdges", { ...base, rel: "USES_ENV", toKey: `env:${group}.${v}`, toType: "envVar", toLabel: `${group}.${v}`, group });
      }
    }
    return sourceId;
  });
}

async function rows(t: TestClient) {
  return t.run((ctx) => ctx.db.query("graphSystems").collect());
}

describe("graphSystems.suggest (G1)", () => {
  it("stores one suggestion per group with name and short evidence, from names only", async () => {
    const t = newTest();
    await seedDoc(t, "INT100 Orders to ERP", {
      description: "Sends orders to the ERP",
      body: `# Orders\n${MARKER}`,
      groups: { ErpApi: ["baseUrl", "clientSecret"], INT140_02: ["limit"] },
    });
    await seedDoc(t, "INT101 Invoices", { description: "Invoices from the ERP", groups: { ErpApi: ["baseUrl"] } });
    const long = "x".repeat(300);
    useFake(() => [
      { group: "ErpApi", name: "SAP ERP", evidence: long },
      { group: "INT140_02", name: "", evidence: "" },
    ]);

    const res = await t.withIdentity(SIGNED_IN).action(api.graphSystems.suggest, {});

    expect(res).toEqual({ suggested: 2, skipped: 0 });
    const stored = await rows(t);
    expect(stored).toHaveLength(2);
    const erp = stored.find((r) => r.group === "ErpApi");
    expect(erp).toMatchObject({ name: "SAP ERP", status: "suggested", updatedBy: "user1" });
    expect(erp?.evidence).toHaveLength(MAX_EVIDENCE_CHARS);
    expect(stored.find((r) => r.group === "INT140_02")).toMatchObject({ name: "", status: "suggested" });

    // One call, kind "graph"; the prompt carries group, variable, document names and descriptions, never a body.
    expect(graphCalls()).toHaveLength(1);
    expect(await graphUsage(t)).toHaveLength(1);
    const call = graphCalls()[0]!;
    const sent = sentGroups(call);
    expect(sent.map((g) => g.group)).toEqual(["ErpApi", "INT140_02"]);
    expect(sent[0]).toEqual({
      group: "ErpApi",
      variables: ["baseUrl", "clientSecret"],
      documents: [
        { name: "INT100 Orders to ERP", description: "Sends orders to the ERP" },
        { name: "INT101 Invoices", description: "Invoices from the ERP" },
      ],
    });
    const prompt = JSON.stringify(call.params);
    expect(prompt).toContain("ErpApi");
    expect(prompt).toContain("clientSecret");
    expect(prompt).not.toContain(MARKER);
  });

  it("never overwrites a confirmed name and does not send confirmed groups", async () => {
    const t = newTest();
    await seedDoc(t, "INT100", { groups: { ErpApi: ["baseUrl"], Billing: ["host"] } });
    const user = t.withIdentity(SIGNED_IN);
    await user.mutation(api.graphSystems.confirm, { group: "ErpApi", name: "SAP ERP" });
    // Claude answers for the confirmed group too; that answer must be dropped.
    useFake(() => [
      { group: "ErpApi", name: "Something else", evidence: "guess" },
      { group: "Billing", name: "Netvisor", evidence: "billing host" },
    ]);

    const res = await user.action(api.graphSystems.suggest, {});

    expect(res).toEqual({ suggested: 1, skipped: 1 });
    expect(sentGroups(graphCalls()[0]!).map((g) => g.group)).toEqual(["Billing"]);
    const stored = await rows(t);
    expect(stored.find((r) => r.group === "ErpApi")).toMatchObject({ name: "SAP ERP", status: "confirmed" });
    expect(stored.find((r) => r.group === "Billing")).toMatchObject({ name: "Netvisor", status: "suggested" });
  });

  it("re-checks status inside the store mutation (a name confirmed while Claude was thinking survives)", async () => {
    const t = newTest();
    const user = t.withIdentity(SIGNED_IN);
    await user.mutation(api.graphSystems.confirm, { group: "ErpApi", name: "SAP ERP" });

    const stored = await t.mutation(internal.graphSystems.storeSuggestions, {
      spaceId: null,
      userId: "user1",
      sent: ["ErpApi"],
      suggestions: [{ group: "ErpApi", name: "Other", evidence: "late" }],
    });

    expect(stored).toBe(0);
    expect(await rows(t)).toMatchObject([{ group: "ErpApi", name: "SAP ERP", status: "confirmed" }]);
  });

  it("makes no Claude call when every group is confirmed", async () => {
    const t = newTest();
    await seedDoc(t, "INT100", { groups: { ErpApi: ["baseUrl"], Reporting: ["x"] } });
    const user = t.withIdentity(SIGNED_IN);
    await user.mutation(api.graphSystems.confirm, { group: "ErpApi", name: "SAP ERP" });
    await user.mutation(api.graphSystems.confirm, { group: "Reporting", name: "" });
    useFake(() => []);

    expect(await user.action(api.graphSystems.suggest, {})).toEqual({ suggested: 0, skipped: 2 });
    expect(graphCalls()).toHaveLength(0);
    expect(await graphUsage(t)).toHaveLength(0);
  });

  it("makes no Claude call when the archive has no environment groups", async () => {
    const t = newTest();
    useFake(() => []);
    expect(await t.withIdentity(SIGNED_IN).action(api.graphSystems.suggest, {})).toEqual({ suggested: 0, skipped: 0 });
    expect(graphCalls()).toHaveLength(0);
  });

  it("requires sign-in and calls Claude not at all when signed out", async () => {
    const t = newTest();
    await seedDoc(t, "INT100", { groups: { ErpApi: ["baseUrl"] } });
    useFake(() => []);
    await expect(t.action(api.graphSystems.suggest, {})).rejects.toThrow("Not signed in");
    expect(graphCalls()).toHaveLength(0);
    expect(await rows(t)).toEqual([]);
  });

  it("stores only groups that were sent, one row each, and one row per group over repeated runs", async () => {
    const t = newTest();
    await seedDoc(t, "INT100", { groups: { ErpApi: ["baseUrl"] } });
    const user = t.withIdentity(SIGNED_IN);
    let run = 0;
    useFake(() => {
      run++;
      return [
        { group: "ErpApi", name: run === 1 ? "SAP" : "SAP ERP", evidence: `run ${run}` },
        { group: "ErpApi", name: "Duplicate", evidence: "second entry of the same run" },
        { group: "NotSent", name: "Ghost", evidence: "not in the archive" },
      ];
    });

    expect(await user.action(api.graphSystems.suggest, {})).toEqual({ suggested: 1, skipped: 0 });
    expect(await user.action(api.graphSystems.suggest, {})).toEqual({ suggested: 1, skipped: 0 });

    const stored = await rows(t);
    expect(stored).toHaveLength(1);
    expect(stored[0]).toMatchObject({ group: "ErpApi", name: "SAP ERP", status: "suggested", evidence: "run 2" });
  });

  it("stores nothing when Claude's reply cannot be read, and the groups stay open", async () => {
    const t = newTest();
    await seedDoc(t, "INT100", { groups: { ErpApi: ["baseUrl"] } });
    useFake(() => "garbage");
    const user = t.withIdentity(SIGNED_IN);

    expect(await user.action(api.graphSystems.suggest, {})).toEqual({ suggested: 0, skipped: 0 });
    expect(await rows(t)).toEqual([]);
    expect(await graphUsage(t)).toHaveLength(1);
  });

  it("asks about at most one call's worth of groups and continues with the rest next time", async () => {
    const t = newTest();
    const names = Array.from({ length: MAX_GROUPS_PER_CALL + 1 }, (_, i) => `G${String(i + 1).padStart(3, "0")}`);
    await seedDoc(t, "INT100", { groups: Object.fromEntries(names.map((n) => [n, []])) });
    const user = t.withIdentity(SIGNED_IN);
    useFake((sent) => sent.map((group) => ({ group, name: `Sys ${group}`, evidence: "" })));

    expect(await user.action(api.graphSystems.suggest, {})).toEqual({ suggested: MAX_GROUPS_PER_CALL, skipped: 1 });
    const last = names[names.length - 1]!;
    expect(sentGroups(graphCalls()[0]!).map((g) => g.group)).not.toContain(last);

    // The group left out goes first on the next run.
    await user.action(api.graphSystems.suggest, {});
    expect(sentGroups(graphCalls()[1]!)[0]?.group).toBe(last);
    expect((await rows(t)).some((r) => r.group === last)).toBe(true);
  });
});

describe("graphSystems.confirm / reject / list (G2)", () => {
  it("confirms a trimmed name, keeps Claude's evidence only for an unchanged name, and lists sorted by group", async () => {
    const t = newTest();
    await seedDoc(t, "INT100", { groups: { Billing: ["host"], ErpApi: ["baseUrl"] } });
    const user = t.withIdentity(SIGNED_IN);
    useFake(() => [
      { group: "Billing", name: "Netvisor", evidence: "billing host" },
      { group: "ErpApi", name: "SAP", evidence: "ERP in the document name" },
    ]);
    await user.action(api.graphSystems.suggest, {});

    await user.mutation(api.graphSystems.confirm, { group: "Billing", name: "  Netvisor " });
    await user.mutation(api.graphSystems.confirm, { group: "ErpApi", name: "SAP ERP" });

    expect(await user.query(api.graphSystems.list, {})).toEqual([
      { group: "Billing", name: "Netvisor", status: "confirmed", evidence: "billing host" },
      { group: "ErpApi", name: "SAP ERP", status: "confirmed" },
    ]);
    expect((await rows(t)).every((r) => r.updatedBy === "user1")).toBe(true);
  });

  it("accepts an empty name (process settings) and creates a row for a group without a suggestion", async () => {
    const t = newTest();
    const user = t.withIdentity(SIGNED_IN);
    await user.mutation(api.graphSystems.confirm, { group: "INT140_02", name: "   " });
    expect(await user.query(api.graphSystems.list, {})).toEqual([{ group: "INT140_02", name: "", status: "confirmed" }]);
  });

  it("rejects a blank group and an over-long name", async () => {
    const t = newTest();
    const user = t.withIdentity(SIGNED_IN);
    await expect(user.mutation(api.graphSystems.confirm, { group: "  ", name: "SAP" })).rejects.toThrow("group is required");
    await expect(
      user.mutation(api.graphSystems.confirm, { group: "ErpApi", name: "x".repeat(MAX_NAME_CHARS + 1) }),
    ).rejects.toThrow("too long");
    expect(await rows(t)).toEqual([]);
  });

  it("keeps a confirmed name when the document is saved again or deleted (the table is separate from graphEdges)", async () => {
    vi.useFakeTimers(); // upsert schedules indexing; never run it here
    const t = newTest();
    const user = t.withIdentity(SIGNED_IN);
    const exportWith = (...groups: string[]) =>
      JSON.stringify({
        name: "INT1 Main",
        description: "",
        uniqueIdentifier: "bbbbbbbb-0000-4000-8000-000000000002",
        isSubprocess: false,
        bpmn: "<xml/>",
        elementParameters: groups.map((g, i) => ({
          id: `Task_${i}`,
          type: "Task",
          name: `Call ${g}`,
          selectedTypeId: "/ProcessTask/11111111-1111-4111-8111-111111111111/v4",
          parameters: {
            input: { Method: { mode: "text", value: "GET" }, Url: { mode: "csharp", value: `#env.${g}.baseURL + "x"` } },
            options: {},
          },
        })),
      });
    const save = (bpmn: string) => user.mutation(api.documents.upsert, { name: "INT1 Main", description: "", bpmn, document: "# INT1 Main" });
    const edgeKeys = async (id: Id<"documents">) =>
      (await t.run((ctx) => ctx.db.query("graphEdges").withIndex("by_source", (q) => q.eq("sourceId", id)).collect())).map((e) => e.toKey).sort();

    const { id } = await save(exportWith("Accounts"));
    expect(await edgeKeys(id)).toContain("envg:Accounts");

    // Edges written by the real extractor (not hand-seeded) reach Claude as group, variable and document name.
    useFake((sent) => sent.map((group) => ({ group, name: "Dynamics", evidence: "baseURL" })));
    await user.action(api.graphSystems.suggest, {});
    expect(sentGroups(graphCalls()[0]!)).toEqual([
      { group: "Accounts", variables: ["baseURL"], documents: [{ name: "INT1 Main", description: "" }] },
    ]);

    await user.mutation(api.graphSystems.confirm, { group: "Accounts", name: "Microsoft Dynamics 365" });

    // Re-saving rewrites the edges (Accounts is replaced by Files) but not the confirmed name.
    await save(exportWith("Files"));
    const after = await edgeKeys(id);
    expect(after).toContain("envg:Files");
    expect(after).not.toContain("envg:Accounts");
    expect(await user.query(api.graphSystems.list, {})).toEqual([{ group: "Accounts", name: "Microsoft Dynamics 365", status: "confirmed" }]);

    await user.mutation(api.documents.remove, { name: "INT1 Main" });
    expect(await edgeKeys(id)).toEqual([]);
    expect(await user.query(api.graphSystems.list, {})).toHaveLength(1);
  });

  it("reject forgets the row, is harmless for an unknown group, and lets a group be suggested again", async () => {
    const t = newTest();
    await seedDoc(t, "INT100", { groups: { ErpApi: ["baseUrl"] } });
    const user = t.withIdentity(SIGNED_IN);
    await user.mutation(api.graphSystems.confirm, { group: "ErpApi", name: "SAP ERP" });

    await user.mutation(api.graphSystems.reject, { group: "ErpApi" });
    await user.mutation(api.graphSystems.reject, { group: "Nope" });
    expect(await rows(t)).toEqual([]);

    useFake(() => [{ group: "ErpApi", name: "SAP ERP", evidence: "again" }]);
    expect(await user.action(api.graphSystems.suggest, {})).toEqual({ suggested: 1, skipped: 0 });
  });

  it("requires sign-in for list, confirm and reject", async () => {
    const t = newTest();
    await expect(t.query(api.graphSystems.list, {})).rejects.toThrow("Not signed in");
    await expect(t.mutation(api.graphSystems.confirm, { group: "ErpApi", name: "SAP" })).rejects.toThrow("Not signed in");
    await expect(t.mutation(api.graphSystems.reject, { group: "ErpApi" })).rejects.toThrow("Not signed in");
    expect(await rows(t)).toEqual([]);
  });
});
