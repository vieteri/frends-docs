import type Anthropic from "@anthropic-ai/sdk";
import { convexTest } from "convex-test";
import { afterEach, describe, expect, it, vi } from "vitest";
import { api, internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import schema from "./schema";
import { modules } from "./test.setup";
import { installFakeClaude } from "./lib/claude.fake";
import { answerLanguageNote } from "./lib/language";

const newTest = () => convexTest(schema, modules);
type Test = ReturnType<typeof newTest>;

const USER = "user1";
const asUser = (t: Test) => t.withIdentity({ subject: `${USER}|session1` });
const NO_MATCH_ANSWER =
  "En löytänyt aiheeseen liittyviä dokumentteja. (No matching documents found.)";

let fake: ReturnType<typeof installFakeClaude> | null = null;
afterEach(() => {
  fake?.restore();
  fake = null;
  vi.useRealTimers();
});

/** A text content block, optionally with citations (the fake client's `content`). */
function textBlock(
  text: string,
  citations: unknown[] = [],
): Anthropic.ContentBlock {
  return { type: "text", text, citations } as unknown as Anthropic.ContentBlock;
}

function docCitation(documentIndex: number, citedText: string) {
  return {
    type: "char_location",
    cited_text: citedText,
    document_index: documentIndex,
    document_title: "source",
    start_char_index: 0,
    end_char_index: citedText.length,
    file_id: null,
  };
}

/** One shared doc chunk and one spec chunk for USER; another user's spec must never be retrieved. */
async function seedLibrary(t: Test) {
  return await t.run(async (ctx) => {
    const docId = await ctx.db.insert("chunks", {
      sourceType: "document",
      sourceId: "doc-1",
      sourceName: "Laskutus",
      visibility: "shared",
      ordinal: 0,
      heading: "Tilaukset",
      text: "Tilaukset lähetetään SAP-järjestelmään SFTP-yhteyden kautta.",
      summary: "Tilausten lähetys SAP-järjestelmään.",
      keywords: ["tilaus", "sap"],
      searchText: "tilaus tilaukset sap järjestelmään sftp",
    });
    const specId = await ctx.db.insert("chunks", {
      sourceType: "spec",
      sourceId: "spec-1",
      sourceName: "Orders API",
      visibility: USER,
      ordinal: 0,
      heading: "GET /orders",
      text: "Lista tilauksista.",
      summary: "Palauttaa tilaukset.",
      keywords: ["tilaus", "api"],
      searchText: "tilaus api orders",
    });
    await ctx.db.insert("chunks", {
      sourceType: "spec",
      sourceId: "spec-2",
      sourceName: "Private API",
      visibility: "user2",
      ordinal: 0,
      heading: "secret",
      text: "Tilaus salaisuus.",
      summary: "",
      keywords: ["tilaus"],
      searchText: "tilaus secret",
    });
    return { docId, specId };
  });
}

async function seedQuestion(
  t: Test,
  overrides: { userId?: string; question?: string; createdAt?: number } = {},
): Promise<Id<"questions">> {
  return await t.run((ctx) =>
    ctx.db.insert("questions", {
      userId: overrides.userId ?? USER,
      question: overrides.question ?? "Mihin tilauksia lähetetään?",
      status: "pending",
      keywords: [],
      answer: "",
      sources: [],
      citations: [],
      createdAt: overrides.createdAt ?? Date.now(),
    }),
  );
}

describe("ask", () => {
  it("requires sign-in", async () => {
    const t = newTest();
    await expect(
      t.mutation(api.ask.ask, { question: "Mikä on API?" }),
    ).rejects.toThrow("Not signed in");
  });

  it.each(["", "   \n\t "])(
    "rejects a blank question (%j)",
    async (question) => {
      const t = newTest();
      await expect(
        asUser(t).mutation(api.ask.ask, { question }),
      ).rejects.toThrow("between 1 and 2000");
    },
  );

  it("rejects a question over 2000 characters", async () => {
    const t = newTest();
    await expect(
      asUser(t).mutation(api.ask.ask, { question: "a".repeat(2001) }),
    ).rejects.toThrow("between 1 and 2000");
  });

  it("accepts exactly 2000 characters after trimming", async () => {
    fake = installFakeClaude(() => ({ json: { keywords: [] } }));
    const t = newTest();
    const id = await askAndDrain(t, `  ${"a".repeat(2000)}  `);
    const row = await t.run((ctx) => ctx.db.get(id));
    expect(row?.question).toHaveLength(2000);
    expect(row?.userId).toBe(USER);
  });

  it("stores a pending question, then the scheduled answer runs cited retrieval", async () => {
    const t = newTest();
    await seedLibrary(t);
    fake = installFakeClaude((_p, i) =>
      i === 0 ? { json: { keywords: ["tilaus"] } } : { text: "Vastaus." },
    );
    vi.useFakeTimers();
    const { questionId: id } = await asUser(t).mutation(api.ask.ask, {
      question: "  Mihin tilauksia lähetetään?  ",
    });
    const before = await t.run((ctx) => ctx.db.get(id));
    expect(before).toMatchObject({
      status: "pending",
      question: "Mihin tilauksia lähetetään?",
    });
    await t.finishAllScheduledFunctions(vi.runAllTimers);
    vi.useRealTimers();

    const row = await t.run((ctx) => ctx.db.get(id));
    expect(row).toMatchObject({
      status: "done",
      answer: "Vastaus.",
      citations: [],
    });
    expect(fake.calls).toHaveLength(2);
  });
});

describe("answer", () => {
  it("answers from the retrieved documents with sources and citations, streamed", async () => {
    const t = newTest();
    const { docId, specId } = await seedLibrary(t);
    const questionId = await seedQuestion(t);
    fake = installFakeClaude((_p, i) =>
      i === 0
        ? { json: { keywords: ["tilaus"] } }
        : {
            content: [
              textBlock("Tilaukset lähetetään SAP-järjestelmään.", [
                docCitation(
                  0,
                  "Tilaukset lähetetään SAP-järjestelmään SFTP-yhteyden kautta.",
                ),
              ]),
              textBlock(" Tilauksia listataan API:n kautta.", [
                docCitation(1, "Lista tilauksista."),
              ]),
            ],
          },
    );

    await t.action(internal.ask.answer, { questionId });

    const row = await t.run((ctx) => ctx.db.get(questionId));
    expect(row).toMatchObject({
      status: "done",
      keywords: ["tilaus"],
      answer:
        "Tilaukset lähetetään SAP-järjestelmään.[1] Tilauksia listataan API:n kautta.[2]",
      sources: [
        {
          chunkId: docId,
          sourceType: "document",
          sourceId: "doc-1",
          sourceName: "Laskutus",
          heading: "Tilaukset",
        },
        {
          chunkId: specId,
          sourceType: "spec",
          sourceId: "spec-1",
          sourceName: "Orders API",
          heading: "GET /orders",
        },
      ],
      citations: [
        {
          sourceIndex: 0,
          citedText:
            "Tilaukset lähetetään SAP-järjestelmään SFTP-yhteyden kautta.",
        },
        { sourceIndex: 1, citedText: "Lista tilauksista." },
      ],
    });

    expect(fake.calls).toHaveLength(2);
    expect(fake.calls[0]!.streamed).toBe(false);
    expect(fake.calls[1]!.streamed).toBe(true);
    const params = fake.calls[1]!.params as unknown as {
      model: string;
      max_tokens: number;
      output_config: Record<string, unknown>;
      system: string;
      messages: Array<{
        role: string;
        content: Array<Record<string, unknown>>;
      }>;
    };
    expect(params).toMatchObject({
      model: "claude-haiku-5-5",
      max_tokens: 4096,
      output_config: { effort: "low" },
    });
    expect(params).not.toHaveProperty("temperature");
    expect(params).not.toHaveProperty("top_p");
    expect(params).not.toHaveProperty("top_k");
    expect(params.output_config).not.toHaveProperty("format");
    expect(params.messages).toHaveLength(1);
    expect(params.messages[0]!.role).toBe("user");
    const blocks = params.messages[0]!.content;
    // Two documents, the question, then the round 22 answer-language note (the question is Finnish).
    expect(blocks).toHaveLength(4);
    expect(blocks[0]).toMatchObject({
      type: "document",
      source: {
        type: "text",
        media_type: "text/plain",
        data: "Tilaukset lähetetään SAP-järjestelmään SFTP-yhteyden kautta.",
      },
      title: "Laskutus — Tilaukset",
      context: "Tilausten lähetys SAP-järjestelmään.",
      citations: { enabled: true },
    });
    expect(blocks[1]).toMatchObject({
      type: "document",
      title: "Orders API — GET /orders",
      citations: { enabled: true },
    });
    expect(blocks[2]).toEqual({
      type: "text",
      text: "Mihin tilauksia lähetetään?",
    });
    expect(blocks[3]).toEqual({ type: "text", text: answerLanguageNote("Mihin tilauksia lähetetään?") });
    expect((blocks[3] as { text: string }).text).toMatch(/^Kirjoita koko vastaus suomeksi/);
  });

  it("omits an empty chunk summary from the document block (the API rejects empty context)", async () => {
    const t = newTest();
    await t.run((ctx) =>
      ctx.db.insert("chunks", {
        sourceType: "document",
        sourceId: "doc-9",
        sourceName: "Tyhjä tiivistelmä",
        visibility: "shared",
        ordinal: 0,
        heading: "Tilaukset",
        text: "Tilaukset kulkevat SFTP:llä.",
        summary: "",
        keywords: ["tilaus"],
        searchText: "tilaus tilaukset sftp",
      }),
    );
    fake = installFakeClaude((_params, i) => (i === 0 ? { json: { keywords: ["tilaus"] } } : { text: "SFTP:llä." }));
    await askAndDrain(t, "Miten tilaukset kulkevat?");
    const params = fake.calls[1]!.params as unknown as { messages: Array<{ content: Array<Record<string, unknown>> }> };
    expect(params.messages[0]!.content[0]).toMatchObject({ type: "document", title: "Tyhjä tiivistelmä — Tilaukset" });
    expect(params.messages[0]!.content[0]).not.toHaveProperty("context");
  });

  it("says so and makes no answer call when nothing matches", async () => {
    const t = newTest();
    await seedLibrary(t);
    const questionId = await seedQuestion(t, {
      question: "Mikä on kvanttitietokone?",
    });
    fake = installFakeClaude(() => ({
      json: { keywords: ["kvanttitietokone"] },
    }));

    await t.action(internal.ask.answer, { questionId });

    const row = await t.run((ctx) => ctx.db.get(questionId));
    expect(row).toMatchObject({
      status: "done",
      keywords: ["kvanttitietokone"],
      answer: NO_MATCH_ANSWER,
      sources: [],
      citations: [],
    });
    expect(fake.calls).toHaveLength(1);
  });

  it("marks the question as error when Claude refuses", async () => {
    const t = newTest();
    await seedLibrary(t);
    const questionId = await seedQuestion(t);
    fake = installFakeClaude((_p, i) =>
      i === 0
        ? { json: { keywords: ["tilaus"] } }
        : { text: "", stopReason: "refusal" },
    );

    await t.action(internal.ask.answer, { questionId });

    const row = await t.run((ctx) => ctx.db.get(questionId));
    expect(row).toMatchObject({
      status: "error",
      error: "Claude declined this request. Try rephrasing it.",
    });
  });

  it("marks the question as error with the Error message when the Claude call throws", async () => {
    const t = newTest();
    await seedLibrary(t);
    const questionId = await seedQuestion(t);
    fake = installFakeClaude((_p, i) => {
      if (i === 0) return { json: { keywords: ["tilaus"] } };
      throw new Error("Anthropic API unavailable");
    });

    await t.action(internal.ask.answer, { questionId });

    const row = await t.run((ctx) => ctx.db.get(questionId));
    expect(row).toMatchObject({
      status: "error",
      error: "Anthropic API unavailable",
    });
    expect(fake.calls).toHaveLength(2);
  });

  it("fails before calling Claude when the monthly budget is spent", async () => {
    const t = newTest();
    await seedLibrary(t);
    await t.run((ctx) =>
      ctx.db.insert("spend", {
        month: new Date().toISOString().slice(0, 7),
        costUsd: 999,
        calls: 1,
      }),
    );
    const questionId = await seedQuestion(t);
    fake = installFakeClaude(() => ({ json: { keywords: ["tilaus"] } }));

    await t.action(internal.ask.answer, { questionId });

    const row = await t.run((ctx) => ctx.db.get(questionId));
    expect(row).toMatchObject({ status: "error" });
    expect(row?.error).toMatch(/Monthly Claude budget reached/);
    expect(fake.calls).toHaveLength(0);
  });

  it("does nothing when the question row is gone", async () => {
    const t = newTest();
    const questionId = await seedQuestion(t);
    await t.run((ctx) => ctx.db.delete(questionId));
    fake = installFakeClaude(() => ({ json: { keywords: ["tilaus"] } }));

    await expect(
      t.action(internal.ask.answer, { questionId }),
    ).resolves.toBeNull();
    expect(fake.calls).toHaveLength(0);
  });
});

describe("get", () => {
  it("returns the caller's own question", async () => {
    const t = newTest();
    const id = await seedQuestion(t, { question: "Oma kysymys?" });
    const row = await asUser(t).query(api.ask.get, { id });
    expect(row).toMatchObject({ question: "Oma kysymys?", userId: USER });
  });

  it("returns null for another user's question", async () => {
    const t = newTest();
    const id = await seedQuestion(t, { userId: "user2" });
    expect(await asUser(t).query(api.ask.get, { id })).toBeNull();
  });

  it("requires sign-in", async () => {
    const t = newTest();
    const id = await seedQuestion(t);
    await expect(t.query(api.ask.get, { id })).rejects.toThrow("Not signed in");
  });
});

describe("listMine", () => {
  it("returns the caller's 20 newest questions, newest first", async () => {
    const t = newTest();
    for (let i = 1; i <= 25; i++) {
      await seedQuestion(t, { question: `q${i}`, createdAt: i });
    }
    await seedQuestion(t, {
      userId: "user2",
      question: "not mine",
      createdAt: 1000,
    });

    const rows = await asUser(t).query(api.ask.listMine, {});
    expect(rows).toHaveLength(20);
    expect(rows.map((r) => r.createdAt)).toEqual(
      Array.from({ length: 20 }, (_, i) => 25 - i),
    );
    expect(rows.every((r) => r.userId === USER)).toBe(true);
  });

  it("requires sign-in", async () => {
    const t = newTest();
    await expect(t.query(api.ask.listMine, {})).rejects.toThrow(
      "Not signed in",
    );
  });
});

/** Calls `ask` with fake timers, then runs the scheduled answer to completion. */
async function askAndDrain(
  t: Test,
  question: string,
): Promise<Id<"questions">> {
  vi.useFakeTimers();
  try {
    const { questionId } = await asUser(t).mutation(api.ask.ask, { question });
    await t.finishAllScheduledFunctions(vi.runAllTimers);
    return questionId;
  } finally {
    vi.useRealTimers();
  }
}

describe("answerWithMarkers", () => {
  it("hugs markers to the cited text, dedupes and sorts sources, leaves uncited blocks alone", async () => {
    const { answerWithMarkers } = await import("./ask");
    const msg = {
      content: [
        { type: "text", text: "Ensin. ", citations: [{ type: "char_location", document_index: 2, cited_text: "a" }, { type: "char_location", document_index: 0, cited_text: "b" }, { type: "char_location", document_index: 2, cited_text: "c" }] },
        { type: "text", text: "Ilman lähdettä.", citations: null },
      ],
    } as unknown as Parameters<typeof answerWithMarkers>[0];
    expect(answerWithMarkers(msg)).toBe("Ensin.[1][3] Ilman lähdettä.");
  });
});
