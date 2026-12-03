import { convexTest } from "convex-test";
import { afterEach, describe, expect, it, vi } from "vitest";
import { api, internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import schema from "./schema";
import { modules } from "./test.setup";
import { installFakeClaude } from "./lib/claude.fake";
import { readySpaces, useSpace } from "./lib/space.testkit";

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

/** Every Claude call answers with plain text, so keywords fall back to the question's own words. */
function fakeClaude() {
  fake = installFakeClaude(() => ({ text: "Vastaus." }));
}

/** Asks, then runs the scheduled answer. `between` runs after the ask and before the answer (e.g. to switch spaces). */
async function ask(
  t: Test,
  args: { question: string; chatId?: Id<"chats">; fromQuestionId?: Id<"questions"> },
  between?: () => Promise<void>,
) {
  vi.useFakeTimers();
  try {
    const out = await asUser(t).mutation(api.ask.ask, args);
    if (between) await between();
    await t.finishAllScheduledFunctions(vi.runAllTimers);
    return out;
  } finally {
    vi.useRealTimers();
  }
}

/** Ready spaces (Default and B), each with one chunk about "ajastin": ALPHA-DOC in Default, BETA-DOC in B. */
async function seedTwoSpaces(t: Test) {
  const spaces = await readySpaces(t, ["B"]);
  const beta = spaces.byName.B!;
  await t.run(async (ctx) => {
    const chunk = { sourceType: "document" as const, visibility: "shared" as const, ordinal: 0, heading: "Ajastin", summary: "Ajastin.", keywords: ["ajastin"], searchText: "ajastin käynnistys" };
    await ctx.db.insert("chunks", { ...chunk, sourceId: "alpha", sourceName: "ALPHA-DOC", text: "ALPHA-DOC ajastin käynnistys.", spaceId: spaces.def });
    await ctx.db.insert("chunks", { ...chunk, sourceId: "beta", sourceName: "BETA-DOC", text: "BETA-DOC ajastin käynnistys.", spaceId: beta });
  });
  return spaces;
}

async function sourcesOf(t: Test, questionId: Id<"questions">): Promise<string[]> {
  const row = await t.run((ctx) => ctx.db.get(questionId));
  return (row?.sources ?? []).map((s) => s.sourceName);
}

/** A finished legacy row shape; tests override the fields they care about. */
const done = { status: "done" as const, keywords: [], answer: "a", sources: [], citations: [] };

describe("ask in client spaces (T105)", () => {
  it("a new chat and its turns take the current space, and a follow-up keeps its chat's history (S2)", async () => {
    const t = newTest();
    const { def, byName } = await readySpaces(t, ["B"]);
    const beta = byName.B!;
    fakeClaude();
    const inDefault = await ask(t, { question: "Ajastin oletus" });
    await useSpace(t, USER, beta);
    const inB = await ask(t, { question: "Ajastin B" });
    const followUp = await ask(t, { question: "Ajastin jatko", chatId: inB.chatId });

    expect((await t.run((ctx) => ctx.db.get(inDefault.chatId)))?.spaceId).toBe(def);
    expect((await t.run((ctx) => ctx.db.get(inDefault.questionId)))?.spaceId).toBe(def);
    expect((await t.run((ctx) => ctx.db.get(inB.chatId)))?.spaceId).toBe(beta);
    expect((await t.run((ctx) => ctx.db.get(inB.questionId)))?.spaceId).toBe(beta);
    expect((await t.run((ctx) => ctx.db.get(followUp.questionId)))?.spaceId).toBe(beta);
    const history = await t.query(internal.ask.historyFor, { questionId: followUp.questionId });
    expect(history.map((turn) => turn.question)).toEqual(["Ajastin B"]);
  });

  it("lists only the current space's chats and legacy questions, newest first (S2)", async () => {
    const t = newTest();
    const { def, byName } = await readySpaces(t, ["B"]);
    const beta = byName.B!;
    await t.run(async (ctx) => {
      const oletus = await ctx.db.insert("chats", { userId: USER, title: "Oletus", createdAt: 1, updatedAt: 300, spaceId: def });
      await ctx.db.insert("chats", { userId: USER, title: "Beta", createdAt: 1, updatedAt: 400, spaceId: beta });
      await ctx.db.insert("questions", { ...done, userId: USER, question: "Oletuksen turn", createdAt: 300, chatId: oletus, spaceId: def });
      await ctx.db.insert("questions", { ...done, userId: USER, question: "Vanha oletus", createdAt: 200, spaceId: def });
      await ctx.db.insert("questions", { ...done, userId: USER, question: "Vanha beta", createdAt: 500, spaceId: beta });
    });
    expect((await asUser(t).query(api.ask.listConversations, {})).map((c) => c.title)).toEqual(["Oletus", "Vanha oletus"]);
    await useSpace(t, USER, beta);
    expect((await asUser(t).query(api.ask.listConversations, {})).map((c) => c.title)).toEqual(["Vanha beta", "Beta"]);
  });

  it("turns, remove, get and listMine treat another space's rows as missing, and refused removals delete nothing (S2)", async () => {
    const t = newTest();
    const { def, byName } = await readySpaces(t, ["B"]);
    const beta = byName.B!;
    const ids = await t.run(async (ctx) => {
      const ownChat = await ctx.db.insert("chats", { userId: USER, title: "Oma", createdAt: 1, updatedAt: 1, spaceId: def });
      const ownQuestion = await ctx.db.insert("questions", { ...done, userId: USER, question: "Oma kysymys", createdAt: 2, spaceId: def });
      const bChat = await ctx.db.insert("chats", { userId: USER, title: "B", createdAt: 1, updatedAt: 1, spaceId: beta });
      const bTurn = await ctx.db.insert("questions", { ...done, userId: USER, question: "B kysymys", createdAt: 2, chatId: bChat, spaceId: beta });
      const bLegacy = await ctx.db.insert("questions", { ...done, userId: USER, question: "B vanha", createdAt: 3, spaceId: beta });
      return { ownChat, ownQuestion, bChat, bTurn, bLegacy };
    });
    const me = asUser(t);

    expect(await me.query(api.ask.turns, { chatId: ids.ownChat })).not.toBeNull();
    expect(await me.query(api.ask.turns, { chatId: ids.bChat })).toBeNull();
    await expect(me.mutation(api.ask.remove, { chatId: ids.bChat })).rejects.toThrow("Conversation not found");
    await expect(me.mutation(api.ask.remove, { questionId: ids.bLegacy })).rejects.toThrow("Question not found");
    expect(await me.query(api.ask.get, { id: ids.bLegacy })).toBeNull();
    expect(await me.query(api.ask.get, { id: ids.ownQuestion })).not.toBeNull();
    expect((await me.query(api.ask.listMine, {})).map((q) => q.question)).toEqual(["Oma kysymys"]);
    expect(await t.run((ctx) => ctx.db.get(ids.bChat))).not.toBeNull();
    expect(await t.run((ctx) => ctx.db.get(ids.bTurn))).not.toBeNull();
    expect(await t.run((ctx) => ctx.db.get(ids.bLegacy))).not.toBeNull();

    // The same rows are visible once the user is in B.
    await useSpace(t, USER, beta);
    expect(await me.query(api.ask.turns, { chatId: ids.bChat })).not.toBeNull();
    expect(await me.query(api.ask.get, { id: ids.bLegacy })).not.toBeNull();
    expect((await me.query(api.ask.listMine, {})).map((q) => q.question).sort()).toEqual(["B kysymys", "B vanha"]);
  });

  it("refuses asking into another space's chat or from its question, and writes nothing (S2)", async () => {
    const t = newTest();
    const { byName } = await readySpaces(t, ["B"]);
    const beta = byName.B!;
    const ids = await t.run(async (ctx) => {
      const bChat = await ctx.db.insert("chats", { userId: USER, title: "B", createdAt: 1, updatedAt: 1, spaceId: beta });
      await ctx.db.insert("questions", { ...done, userId: USER, question: "B kysymys", createdAt: 2, chatId: bChat, spaceId: beta });
      const bLegacy = await ctx.db.insert("questions", { ...done, userId: USER, question: "B vanha", createdAt: 3, spaceId: beta });
      return { bChat, bLegacy };
    });
    const me = asUser(t);
    await expect(me.mutation(api.ask.ask, { question: "Ajastin", chatId: ids.bChat })).rejects.toThrow("This chat is in another space.");
    await expect(me.mutation(api.ask.ask, { question: "Ajastin", fromQuestionId: ids.bLegacy })).rejects.toThrow("This chat is in another space.");
    const counts = await t.run(async (ctx) => ({
      chats: (await ctx.db.query("chats").collect()).length,
      questions: (await ctx.db.query("questions").collect()).length,
    }));
    expect(counts).toEqual({ chats: 1, questions: 2 });
  });

  it("a legacy question keeps its own space when it becomes a chat (S2)", async () => {
    const t = newTest();
    const { def } = await readySpaces(t, ["B"]);
    const legacy = await t.run((ctx) =>
      ctx.db.insert("questions", { ...done, userId: USER, question: "Vanha", createdAt: 1000, spaceId: def }),
    );
    fakeClaude();
    const out = await ask(t, { question: "Jatko", fromQuestionId: legacy });
    expect(await t.run((ctx) => ctx.db.get(out.chatId))).toMatchObject({ title: "Vanha", spaceId: def });
    expect(await t.run((ctx) => ctx.db.get(out.questionId))).toMatchObject({ spaceId: def, chatId: out.chatId });
  });

  it("the answer searches the question's own space, even after the user switched (S3)", async () => {
    const t = newTest();
    const { byName } = await seedTwoSpaces(t);
    fakeClaude();
    const first = await ask(t, { question: "Miten ajastin toimii?" }, () => useSpace(t, USER, byName.B!));
    expect(await sourcesOf(t, first.questionId)).toEqual(["ALPHA-DOC"]);
    // Control: a question asked while in B searches B, so the first answer was not empty by accident.
    const second = await ask(t, { question: "Miten ajastin toimii?" });
    expect(await sourcesOf(t, second.questionId)).toEqual(["BETA-DOC"]);
  });

  it("a follow-up answers from its chat's space after the user switched (S3)", async () => {
    const t = newTest();
    const { byName } = await seedTwoSpaces(t);
    fakeClaude();
    const chat = await ask(t, { question: "Miten ajastin toimii?" });
    const follow = await ask(t, { question: "Ajastin jatko?", chatId: chat.chatId }, () => useSpace(t, USER, byName.B!));
    expect(await sourcesOf(t, follow.questionId)).toEqual(["ALPHA-DOC"]);
    expect((await t.run((ctx) => ctx.db.get(follow.questionId)))?.spaceId).toBe((await t.run((ctx) => ctx.db.get(chat.chatId)))?.spaceId);
  });

  it("before spaces are ready, rows carry no space and the list works as before", async () => {
    const t = newTest();
    fakeClaude();
    const out = await ask(t, { question: "Ajastin" });
    expect((await t.run((ctx) => ctx.db.get(out.chatId)))?.spaceId).toBeUndefined();
    expect((await t.run((ctx) => ctx.db.get(out.questionId)))?.spaceId).toBeUndefined();
    expect((await asUser(t).query(api.ask.listConversations, {})).map((c) => c.chatId)).toEqual([out.chatId]);
  });
});
