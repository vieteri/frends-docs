/** T041 — eval harness: suite generation (E1) and runs (E2) with a fake Claude. */
import type Anthropic from "@anthropic-ai/sdk";
import { convexTest } from "convex-test";
import { afterEach, describe, expect, it } from "vitest";
import { api, internal } from "./_generated/api";
import schema from "./schema";
import { modules } from "./test.setup";
import { installFakeClaude } from "./lib/claude.fake";

const newTest = () => convexTest(schema, modules);
type TestClient = ReturnType<typeof newTest>;
const SIGNED_IN = { subject: "user1|session1" };
let fake: ReturnType<typeof installFakeClaude> | null = null;
afterEach(() => {
  fake?.restore();
  fake = null;
});

function exportJson(uid: string, name: string, elements: Record<string, unknown>[]): string {
  return JSON.stringify({ name, description: "", uniqueIdentifier: uid, isSubprocess: false, elementParameters: elements });
}
const start = { id: "S", type: "Start", name: "Manual", selectedTypeId: "ManualTrigger", parameters: {} };
const http = (id: string, url: string) => ({
  id,
  type: "Task",
  name: id,
  selectedTypeId: "/ProcessTask/x/v1",
  parameters: { input: { Method: { mode: "text", value: "GET" }, Url: { mode: "csharp", value: url } } },
});
const call = (guid: string) => ({ id: "C", type: "CallActivity", name: "Get token", selectedTypeId: guid, parameters: {} });
const SUB = "aaaaaaaa-0000-4000-8000-000000000001";

async function seed(t: TestClient) {
  const user = t.withIdentity(SIGNED_IN);
  const docs: Array<[string, string]> = [
    ["INT100.01 Orders", exportJson("11111111-0000-4000-8000-000000000001", "INT100.01 Orders", [start, http("T1", "#env.Erp.Url"), call(SUB)])],
    ["INT100.02 Invoices", exportJson("11111111-0000-4000-8000-000000000002", "INT100.02 Invoices", [start, http("T2", "#env.Erp.Url"), call(SUB)])],
    ["INT100.02", exportJson("11111111-0000-4000-8000-000000000002", "INT100.02 Invoices", [start, http("T2", "#env.Erp.Url"), call(SUB)])],
  ];
  for (const [name, bpmn] of docs) {
    await user.mutation(api.documents.upsert, { name, description: `${name} description`, bpmn, document: `# ${name}\nSiirtää dataa ERP:iin.` });
  }
  await t.run(async (ctx) => {
    await ctx.db.insert("chunks", {
      sourceType: "document",
      sourceId: "d1",
      sourceName: "INT100.01 Orders",
      visibility: "shared",
      ordinal: 0,
      heading: "Tilaukset",
      text: "Tilaukset siirretään ERP-järjestelmään.",
      summary: "Tilausten siirto.",
      keywords: ["tilaus", "erp"],
      searchText: "int100.01 orders tilaus erp",
    });
  });
}

function textBlock(text: string, citations: unknown[] = []): Anthropic.ContentBlock {
  return { type: "text", text, citations } as unknown as Anthropic.ContentBlock;
}

describe("evals.generateSuite (E1)", () => {
  it("creates doc, named, relational and unanswerable cases; drops questions that name the document", async () => {
    const t = newTest();
    await seed(t);
    fake = installFakeClaude((params) => {
      const prompt = JSON.stringify(params.messages);
      if (prompt.includes("NOT covered")) return { json: { questions: [{ question: "Kuka omistaa palkanlaskennan?" }] } };
      return { json: { questions: [{ question: "Mihin järjestelmään tiedot siirretään?" }, { question: "What does INT100.01 do?" }] } };
    });
    const res = await t.action(internal.evals.generateSuite, { spaceId: null, suite: "t" });
    const cases = await t.query(internal.evals.cases, { spaceId: null, suite: "t" });
    expect(res.byKind).toMatchObject({ doc: 2, named: 2, unanswerable: 1 });
    expect(cases.filter((c) => c.kind === "doc").every((c) => !/INT\d/.test(c.question))).toBe(true);
    // Twins (same process under two names) are interchangeable answers.
    const invoices = cases.find((c) => c.kind === "named" && c.question.includes("INT100.02"));
    expect(invoices?.expectedDocs[0]?.split("||").sort()).toEqual(["INT100.02", "INT100.02 Invoices"]);
    // Relational truth from the graph: env group and the shared subprocess.
    const rel = cases.filter((c) => c.kind === "relational");
    expect(rel.map((c) => c.about).sort()).toEqual(["envg:Erp", `process:${SUB}`]);
    expect(rel[0]!.expectedDocs).toHaveLength(2);
    const usage = await t.run((ctx) => ctx.db.query("usage").collect());
    const generation = usage.filter((u) => u.userId === "eval:generate");
    expect(generation.length).toBeGreaterThan(0);
    expect(generation.every((u) => u.kind === "eval")).toBe(true);
  });
});

describe("evals.run (E2)", () => {
  it("scores every case, stores one run, writes no questions rows and isn't rate limited", async () => {
    const t = newTest();
    await seed(t);
    const cases = Array.from({ length: 12 }, (_, i) => ({
      kind: (i % 2 === 0 ? "doc" : "unanswerable") as "doc" | "unanswerable",
      question: `Kysymys ${i} tilaus`,
      expectedDocs: i % 2 === 0 ? ["INT100.01 Orders"] : [],
    }));
    await t.mutation(internal.evals.replaceSuite, { spaceId: null, suite: "t", cases });
    fake = installFakeClaude((params) => {
      if (params.output_config?.format) return { json: { keywords: ["tilaus"] } };
      const q = JSON.stringify(params.messages);
      const n = Number(/Kysymys (\d+)/.exec(q)?.[1]);
      return n % 2 === 0
        ? { content: [textBlock("Tilaukset menevät ERP:iin.", [{ type: "char_location", cited_text: "x", document_index: 0, document_title: "t", start_char_index: 0, end_char_index: 1, file_id: null }])] }
        : { content: [textBlock("En löytänyt tietoa tästä.")] };
    });
    const summary = await t.action(internal.evals.run, { spaceId: null, suite: "t", mode: "pipeline", concurrency: 2 });
    expect(summary.cases).toBe(12);
    expect(summary.meanScore).toBe(1);
    expect(await t.run((ctx) => ctx.db.query("questions").collect())).toEqual([]);
    const runs = await t.query(internal.evals.report, { spaceId: null, suite: "t" });
    expect(runs).toHaveLength(1);
    expect(runs[0]!.status).toBe("done");
  });

  it("rejects unknown modes and empty suites", async () => {
    const t = newTest();
    await expect(t.action(internal.evals.run, { spaceId: null, suite: "t", mode: "nope" })).rejects.toThrow(/Unknown mode/);
    await expect(t.action(internal.evals.run, { spaceId: null, suite: "empty", mode: "pipeline" })).rejects.toThrow(/empty/);
  });
});
