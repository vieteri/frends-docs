import type Anthropic from "@anthropic-ai/sdk";
import { convexTest } from "convex-test";
import { afterEach, describe, expect, it, vi } from "vitest";
import { api, internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import schema from "./schema";
import { modules } from "./test.setup";
import { installFakeClaude } from "./lib/claude.fake";
import { ANSWER_SYSTEM, CHAT_SYSTEM_NOTE, HISTORY_ANSWER_CHARS, historyMessages, retrievalText } from "./lib/answer";

const newTest = () => convexTest(schema, modules);
type Test = ReturnType<typeof newTest>;

const USER = "user1";
const asUser = (t: Test, user = USER) => t.withIdentity({ subject: `${user}|session1` });

let fake: ReturnType<typeof installFakeClaude> | null = null;
afterEach(() => {
  fake?.restore();
  fake = null;
  vi.useRealTimers();
});

async function seedChunk(t: Test) {
  await t.run(async (ctx) => {
    await ctx.db.insert("chunks", {
      sourceType: "document",
      sourceId: "doc-1",
      sourceName: "INT140.01",
      visibility: "shared",
      ordinal: 0,
      heading: "Käynnistys",
      text: "INT140.01 käynnistyy ajastimella. Ympäristömuuttujat: PlannerAPI.Url.",
      summary: "Käynnistys ja muuttujat.",
      keywords: ["int140.01", "ajastin"],
      searchText: "int140.01 käynnistyy ajastin ympäristömuuttujat plannerapi",
    });
  });
}

/** Runs `ask` and its scheduled answer to completion. */
async function askAndDrain(t: Test, args: { question: string; chatId?: Id<"chats">; fromQuestionId?: Id<"questions"> }) {
  vi.useFakeTimers();
  try {
    const out = await asUser(t).mutation(api.ask.ask, args);
    await t.finishAllScheduledFunctions(vi.runAllTimers);
    return out;
  } finally {
    vi.useRealTimers();
  }
}

type Params = { system: string; messages: Array<{ role: string; content: unknown }> };

describe("chats (round 16)", () => {
  it("starts a chat titled by the question, and a follow-up reads the earlier turn (S2)", async () => {
    const t = newTest();
    await seedChunk(t);
    fake = installFakeClaude((_p, i) =>
      i % 2 === 0
        ? { json: { keywords: ["int140.01"] } }
        : {
            content: [
              { type: "text", text: i === 1 ? "Se käynnistyy ajastimella." : "PlannerAPI.Url.", citations: [] },
            ] as unknown as Anthropic.ContentBlock[],
          },
    );

    const first = await askAndDrain(t, { question: "Miten INT140.01 käynnistyy?" });
    const chat = await t.run((ctx) => ctx.db.get(first.chatId));
    expect(chat).toMatchObject({ userId: USER, title: "Miten INT140.01 käynnistyy?" });
    // The first turn is answered exactly like a single question.
    expect((fake.calls[1]!.params as unknown as Params).messages).toHaveLength(1);
    expect((fake.calls[1]!.params as unknown as Params).system).toBe(ANSWER_SYSTEM);

    // The earlier answer is stored with a citation marker; history strips it.
    await t.run((ctx) => ctx.db.patch(first.questionId, { answer: "Se käynnistyy ajastimella.[1]" }));
    const second = await askAndDrain(t, { question: "Mitä ympäristömuuttujia se käyttää?", chatId: first.chatId });
    expect(second.chatId).toBe(first.chatId);

    const keywordCall = fake.calls[2]!.params as unknown as Params;
    expect(keywordCall.messages[0]!.content).toBe(
      "Mitä ympäristömuuttujia se käyttää?\n\nEarlier in this conversation: Miten INT140.01 käynnistyy?",
    );
    const answerCall = fake.calls[3]!.params as unknown as Params;
    expect(answerCall.system).toBe(`${ANSWER_SYSTEM}\n${CHAT_SYSTEM_NOTE}`);
    expect(answerCall.messages.slice(0, 2)).toEqual([
      { role: "user", content: "Miten INT140.01 käynnistyy?" },
      { role: "assistant", content: "Se käynnistyy ajastimella." },
    ]);
    const last = answerCall.messages[2]!;
    expect(last.role).toBe("user");
    // The question, then the round 22 answer-language note.
    expect((last.content as Array<{ type: string; text?: string }>).at(-2)).toEqual({ type: "text", text: "Mitä ympäristömuuttujia se käyttää?" });
    expect((last.content as Array<{ type: string; text?: string }>).at(-1)?.text).toMatch(/^Kirjoita koko vastaus suomeksi/);

    const listed = await asUser(t).query(api.ask.turns, { chatId: first.chatId });
    expect(listed?.turns.map((turn) => turn.question)).toEqual(["Miten INT140.01 käynnistyy?", "Mitä ympäristömuuttujia se käyttää?"]);
  });

  it("turns an older single question into a chat on its first follow-up", async () => {
    const t = newTest();
    const legacy = await t.run((ctx) =>
      ctx.db.insert("questions", { userId: USER, question: "Vanha kysymys", status: "done", keywords: [], answer: "Vanha vastaus", sources: [], citations: [], createdAt: 1000 }),
    );
    fake = installFakeClaude((_p, i) => (i === 0 ? { json: { keywords: ["x"] } } : { text: "ok" }));
    const out = await askAndDrain(t, { question: "Jatkokysymys", fromQuestionId: legacy });
    const chat = await t.run((ctx) => ctx.db.get(out.chatId));
    expect(chat).toMatchObject({ title: "Vanha kysymys", createdAt: 1000 });
    expect((await t.run((ctx) => ctx.db.get(legacy)))?.chatId).toBe(out.chatId);
    // Asking from the same legacy question again continues the same chat.
    const again = await asUser(t).mutation(api.ask.ask, { question: "Kolmas", fromQuestionId: legacy });
    expect(again.chatId).toBe(out.chatId);
  });

  it("refuses another user's chat and question", async () => {
    const t = newTest();
    const other = await t.run((ctx) => ctx.db.insert("chats", { userId: "user2", title: "x", createdAt: 1, updatedAt: 1 }));
    const otherQuestion = await t.run((ctx) =>
      ctx.db.insert("questions", { userId: "user2", question: "q", status: "done", keywords: [], answer: "", sources: [], citations: [], createdAt: 1 }),
    );
    await expect(asUser(t).mutation(api.ask.ask, { question: "hi", chatId: other })).rejects.toThrow("Conversation not found");
    await expect(asUser(t).mutation(api.ask.ask, { question: "hi", fromQuestionId: otherQuestion })).rejects.toThrow("Question not found");
    expect(await asUser(t).query(api.ask.turns, { chatId: other })).toBeNull();
    await expect(asUser(t).mutation(api.ask.remove, { chatId: other })).rejects.toThrow("Conversation not found");
  });

  it("titles a chat by the first line, cut to 80 characters", async () => {
    const t = newTest();
    const out = await asUser(t).mutation(api.ask.ask, { question: `${"a".repeat(100)}\nsecond line` });
    const chat = await t.run((ctx) => ctx.db.get(out.chatId));
    expect(chat?.title).toBe(`${"a".repeat(79)}…`);
  });

  it("lists chats and older questions together, newest first, with the running flag (S5)", async () => {
    const t = newTest();
    await t.run(async (ctx) => {
      const chat = await ctx.db.insert("chats", { userId: USER, title: "Chat", createdAt: 100, updatedAt: 300 });
      await ctx.db.insert("questions", { userId: USER, question: "in chat", status: "running", keywords: [], answer: "", sources: [], citations: [], createdAt: 300, chatId: chat });
      await ctx.db.insert("questions", { userId: USER, question: "Old one", status: "done", keywords: [], answer: "a", sources: [], citations: [], createdAt: 200 });
      await ctx.db.insert("questions", { userId: USER, question: "Newest old", status: "done", keywords: [], answer: "a", sources: [], citations: [], createdAt: 400 });
      await ctx.db.insert("chats", { userId: "user2", title: "Not mine", createdAt: 1, updatedAt: 999 });
    });
    const list = await asUser(t).query(api.ask.listConversations, {});
    expect(list.map((c) => [c.title, c.running, c.chatId !== undefined])).toEqual([
      ["Newest old", false, false],
      ["Chat", true, true],
      ["Old one", false, false],
    ]);
  });

  it("deletes a chat with its turns, and a running answer then stops writing quietly", async () => {
    const t = newTest();
    fake = installFakeClaude((_p, i) => (i === 0 ? { json: { keywords: ["x"] } } : { text: "late" }));
    const out = await asUser(t).mutation(api.ask.ask, { question: "Poistettava" });
    await asUser(t).mutation(api.ask.remove, { chatId: out.chatId });
    expect(await t.run((ctx) => ctx.db.get(out.chatId))).toBeNull();
    expect(await t.run((ctx) => ctx.db.get(out.questionId))).toBeNull();
    await expect(t.action(internal.ask.answer, { questionId: out.questionId })).resolves.toBeNull();
  });

  it("deletes an older single question", async () => {
    const t = newTest();
    const legacy = await t.run((ctx) =>
      ctx.db.insert("questions", { userId: USER, question: "q", status: "done", keywords: [], answer: "", sources: [], citations: [], createdAt: 1 }),
    );
    await asUser(t).mutation(api.ask.remove, { questionId: legacy });
    expect(await t.run((ctx) => ctx.db.get(legacy))).toBeNull();
  });

  it("reads at most 6 earlier finished turns, oldest first, never later ones or failed ones", async () => {
    const t = newTest();
    const ids = await t.run(async (ctx) => {
      const chat = await ctx.db.insert("chats", { userId: USER, title: "c", createdAt: 0, updatedAt: 0 });
      const out: Id<"questions">[] = [];
      for (let i = 1; i <= 9; i++) {
        out.push(
          await ctx.db.insert("questions", {
            userId: USER,
            question: `q${i}`,
            status: i === 2 ? "error" : "done",
            keywords: [],
            answer: `a${i}`,
            sources: [],
            citations: [],
            createdAt: i,
            chatId: chat,
          }),
        );
      }
      return out;
    });
    const history = await t.query(internal.ask.historyFor, { questionId: ids[8]! });
    expect(history.map((turn) => turn.question)).toEqual(["q3", "q4", "q5", "q6", "q7", "q8"]);
    expect(await t.query(internal.ask.historyFor, { questionId: ids[0]! })).toEqual([]);
  });

  it("counts chats with a follow-up for the success signal", async () => {
    const t = newTest();
    await t.run(async (ctx) => {
      const one = await ctx.db.insert("chats", { userId: USER, title: "one", createdAt: 0, updatedAt: 0 });
      const two = await ctx.db.insert("chats", { userId: USER, title: "two", createdAt: 0, updatedAt: 0 });
      const row = (chatId: Id<"chats"> | undefined, createdAt: number) => ({
        userId: USER, question: "q", status: "done" as const, keywords: [], answer: "", sources: [], citations: [], createdAt, ...(chatId ? { chatId } : {}),
      });
      await ctx.db.insert("questions", row(one, 1));
      await ctx.db.insert("questions", row(two, 2));
      await ctx.db.insert("questions", row(two, 3));
      await ctx.db.insert("questions", row(undefined, 4));
    });
    expect(await t.query(internal.ask.chatStats, {})).toEqual({ chats: 2, withFollowUp: 1, legacyQuestions: 1 });
  });
});

describe("history helpers", () => {
  it("leaves the retrieval text unchanged without history and adds the last two questions, newest first", () => {
    expect(retrievalText("Q", [])).toBe("Q");
    expect(retrievalText("Q", [{ question: "a", answer: "x" }, { question: "b", answer: "y" }, { question: "c", answer: "z" }])).toBe(
      "Q\n\nEarlier in this conversation: c / b",
    );
  });

  it("strips citation markers and cuts long answers", () => {
    const long = "x".repeat(HISTORY_ANSWER_CHARS + 50);
    expect(historyMessages([{ question: " q ", answer: "Yes.[1][2] More[3]." }, { question: "q2", answer: long }])).toEqual([
      { role: "user", content: "q" },
      { role: "assistant", content: "Yes. More." },
      { role: "user", content: "q2" },
      { role: "assistant", content: `${"x".repeat(HISTORY_ANSWER_CHARS)}…` },
    ]);
  });
});
