/**
 * T005 — Q&A. `ask` inserts a questions row and schedules `answer`, which runs the shared
 * Ask core (lib/answer.answerQuestion) and streams the cited answer into the row.
 * Round 16: every question belongs to a chat; the answer reads the chat's earlier turns.
 * Round 23: `ask` also schedules `expireIfStuck` (lib/watchdog), which marks a question still pending or running after STUCK_AFTER_MS as an error.
 */
import { ConvexError, v } from "convex/values";
import { internalAction, internalMutation, internalQuery, mutation, query } from "./_generated/server";
import { internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import { createTextBuffer } from "./lib/claude";
import { answerQuestion, defaultAskMode, HISTORY_TURNS, type ChatTurn } from "./lib/answer";
import { STUCK_AFTER_MS, STUCK_ANSWER } from "./lib/watchdog";
import { argOf, inSpace, requireSpace, requireSpaceForWrite, spaceOfParent, withSpace } from "./lib/space";
import { runStatus, sourceType } from "./schema";

// Re-exported for existing imports (tests, UI helpers).
export { answerWithMarkers } from "./lib/answer";

const MAX_QUESTION_CHARS = 2000;
/** Refused when a question or chat id points into a space other than the current one. */
const OTHER_SPACE = "This chat is in another space.";
/** Characters of the first question kept as a chat's title. */
const TITLE_CHARS = 80;
/** Conversations listed in the sidebar. */
const CONVERSATION_LIMIT = 40;

const sourceRef = v.object({
  chunkId: v.optional(v.id("chunks")),
  origin: v.optional(v.literal("graph")),
  sourceType,
  sourceId: v.string(),
  sourceName: v.string(),
  heading: v.string(),
});
const citationRef = v.object({
  sourceIndex: v.number(),
  citedText: v.string(),
});

export const ask = mutation({
  args: {
    question: v.string(),
    /** Continue this chat. */
    chatId: v.optional(v.id("chats")),
    /** Continue a question asked before chats existed: it becomes the chat's first turn. */
    fromQuestionId: v.optional(v.id("questions")),
  },
  handler: async (ctx, { question, chatId, fromQuestionId }): Promise<{ chatId: Id<"chats">; questionId: Id<"questions"> }> => {
    const { userId, spaceId } = await requireSpaceForWrite(ctx);
    const text = question.trim();
    if (text.length < 1 || text.length > MAX_QUESTION_CHARS) {
      throw new ConvexError(
        `Question must be between 1 and ${MAX_QUESTION_CHARS} characters.`,
      );
    }
    const now = Date.now();
    let chat: Id<"chats">;
    if (chatId !== undefined) {
      const row = await ctx.db.get(chatId);
      if (!row || row.userId !== userId) throw new ConvexError("Conversation not found");
      if (!inSpace(row, spaceId)) throw new ConvexError(OTHER_SPACE);
      chat = chatId;
    } else if (fromQuestionId !== undefined) {
      const first = await ctx.db.get(fromQuestionId);
      if (!first || first.userId !== userId) throw new ConvexError("Question not found");
      if (!inSpace(first, spaceId)) throw new ConvexError(OTHER_SPACE);
      if (first.chatId !== undefined) {
        chat = first.chatId;
      } else {
        // The old question keeps its own space, and so does the chat made from it.
        chat = await ctx.db.insert("chats", { userId, title: titleOf(first.question), createdAt: first.createdAt, updatedAt: now, ...withSpace(first.spaceId) });
        await ctx.db.patch(fromQuestionId, { chatId: chat });
      }
    } else {
      chat = await ctx.db.insert("chats", { userId, title: titleOf(text), createdAt: now, updatedAt: now, ...withSpace(spaceId) });
    }
    await ctx.db.patch(chat, { updatedAt: now });
    // The turn takes its chat's space, never the current setting.
    const chatRow = await ctx.db.get(chat);
    const questionId = await ctx.db.insert("questions", {
      userId,
      question: text,
      status: "pending",
      keywords: [],
      answer: "",
      sources: [],
      citations: [],
      createdAt: now,
      chatId: chat,
      ...withSpace(await spaceOfParent(ctx, chatRow)),
    });
    await ctx.scheduler.runAfter(0, internal.ask.answer, { questionId });
    await ctx.scheduler.runAfter(STUCK_AFTER_MS, internal.ask.expireIfStuck, { questionId });
    return { chatId: chat, questionId };
  },
});

/** The first line of a question, cut to TITLE_CHARS. */
function titleOf(question: string): string {
  const line = question.trim().split(/\r?\n/)[0]!.trim();
  return line.length > TITLE_CHARS ? `${line.slice(0, TITLE_CHARS - 1).trimEnd()}…` : line;
}

export type Conversation = {
  /** Present for a chat; missing for a question asked before chats existed. */
  chatId?: Id<"chats">;
  /** The legacy question; missing for a chat. */
  questionId?: Id<"questions">;
  title: string;
  updatedAt: number;
  /** The latest turn is still being answered. */
  running: boolean;
};

/** The caller's conversations, newest first: chats plus older single questions shown as one-turn chats. */
export const listConversations = query({
  args: {},
  handler: async (ctx): Promise<Conversation[]> => {
    const { userId, spaceId } = await requireSpace(ctx);
    const chats = await ctx.db
      .query("chats")
      .withIndex("by_space_user", (q) => q.eq("spaceId", spaceId).eq("userId", userId))
      .order("desc")
      .take(CONVERSATION_LIMIT);
    const out: Conversation[] = [];
    for (const chat of chats) {
      const last = await ctx.db
        .query("questions")
        .withIndex("by_chat", (q) => q.eq("chatId", chat._id))
        .order("desc")
        .first();
      out.push({ chatId: chat._id, title: chat.title, updatedAt: chat.updatedAt, running: last !== null && isRunning(last) });
    }
    // Older single questions have no chatId; the index reaches them without reading every chat turn (round 20).
    const legacy = await ctx.db
      .query("questions")
      .withIndex("by_space_user_chat", (q) => q.eq("spaceId", spaceId).eq("userId", userId).eq("chatId", undefined))
      .order("desc")
      .take(CONVERSATION_LIMIT);
    for (const question of legacy) {
      out.push({ questionId: question._id, title: titleOf(question.question), updatedAt: question.createdAt, running: isRunning(question) });
    }
    return out.sort((a, b) => b.updatedAt - a.updatedAt).slice(0, CONVERSATION_LIMIT);
  },
});

function isRunning(question: Doc<"questions">): boolean {
  return question.status === "pending" || question.status === "running";
}

/** A chat's turns, oldest first; null when it is missing or someone else's. */
export const turns = query({
  args: { chatId: v.id("chats") },
  handler: async (ctx, { chatId }): Promise<{ chat: Doc<"chats">; turns: Doc<"questions">[] } | null> => {
    const { userId, spaceId } = await requireSpace(ctx);
    const chat = await ctx.db.get(chatId);
    if (!chat || chat.userId !== userId || !inSpace(chat, spaceId)) return null;
    const rows = await ctx.db
      .query("questions")
      .withIndex("by_chat", (q) => q.eq("chatId", chatId))
      .order("asc")
      .collect();
    return { chat, turns: rows };
  },
});

/** Deletes a chat and its turns, or a single older question. A running answer then stops writing. */
export const remove = mutation({
  args: { chatId: v.optional(v.id("chats")), questionId: v.optional(v.id("questions")) },
  handler: async (ctx, { chatId, questionId }): Promise<null> => {
    const { userId, spaceId } = await requireSpaceForWrite(ctx);
    if (chatId !== undefined) {
      const chat = await ctx.db.get(chatId);
      if (!chat || chat.userId !== userId || !inSpace(chat, spaceId)) throw new ConvexError("Conversation not found");
      const rows = await ctx.db
        .query("questions")
        .withIndex("by_chat", (q) => q.eq("chatId", chatId))
        .collect();
      for (const row of rows) await ctx.db.delete(row._id);
      await ctx.db.delete(chatId);
    }
    if (questionId !== undefined) {
      const row = await ctx.db.get(questionId);
      if (!row || row.userId !== userId || !inSpace(row, spaceId)) throw new ConvexError("Question not found");
      await ctx.db.delete(questionId);
    }
    return null;
  },
});

/** Instrumentation for the round's success signal: how many chats got a follow-up. */
export const chatStats = internalQuery({
  args: {},
  handler: async (ctx): Promise<{ chats: number; withFollowUp: number; legacyQuestions: number }> => {
    const chats = await ctx.db.query("chats").collect();
    let withFollowUp = 0;
    for (const chat of chats) {
      const two = await ctx.db
        .query("questions")
        .withIndex("by_chat", (q) => q.eq("chatId", chat._id))
        .take(2);
      if (two.length >= 2) withFollowUp++;
    }
    const legacy = await ctx.db
      .query("questions")
      .withIndex("by_chat", (q) => q.eq("chatId", undefined))
      .collect();
    return { chats: chats.length, withFollowUp, legacyQuestions: legacy.length };
  },
});

/** The finished turns of the question's chat before it, oldest first (at most HISTORY_TURNS). */
export const historyFor = internalQuery({
  args: { questionId: v.id("questions") },
  handler: async (ctx, { questionId }): Promise<ChatTurn[]> => {
    const row = await ctx.db.get(questionId);
    if (!row || row.chatId === undefined) return [];
    const chatId = row.chatId;
    const earlier = await ctx.db
      .query("questions")
      .withIndex("by_chat", (q) => q.eq("chatId", chatId).lt("createdAt", row.createdAt))
      .order("desc")
      .filter((q) => q.eq(q.field("status"), "done"))
      .take(HISTORY_TURNS);
    return earlier.reverse().map((turn) => ({ question: turn.question, answer: turn.answer }));
  },
});

/** Own question only; null if missing or someone else's. */
export const get = query({
  args: { id: v.id("questions") },
  handler: async (ctx, { id }): Promise<Doc<"questions"> | null> => {
    const { userId, spaceId } = await requireSpace(ctx);
    const row = await ctx.db.get(id);
    return row && row.userId === userId && inSpace(row, spaceId) ? row : null;
  },
});

/** Caller's 20 most recent questions in the current space, newest first. */
export const listMine = query({
  args: {},
  handler: async (ctx): Promise<Doc<"questions">[]> => {
    const { userId, spaceId } = await requireSpace(ctx);
    return await ctx.db
      .query("questions")
      .withIndex("by_space_user", (q) => q.eq("spaceId", spaceId).eq("userId", userId))
      .order("desc")
      .take(20);
  },
});

export const answer = internalAction({
  args: { questionId: v.id("questions") },
  handler: async (ctx, { questionId }): Promise<null> => {
    const row: Doc<"questions"> | null = await ctx.runQuery(
      internal.ask.loadQuestion,
      { questionId },
    );
    if (!row) return null;
    const history: ChatTurn[] = await ctx.runQuery(internal.ask.historyFor, { questionId });
    const patch = (fields: Partial<Pick<Doc<"questions">, "status" | "keywords" | "sources" | "answer" | "citations" | "steps" | "error">>) =>
      ctx.runMutation(internal.ask.patchQuestion, { questionId, fields });
    // Streamed text is appended in batches; the buffer is drained even when Claude fails.
    const buf = createTextBuffer(async (text) => {
      await ctx.runMutation(internal.ask.appendAnswer, { questionId, text });
    });
    try {
      await patch({ status: "running" });
      const result = await (async () => {
        try {
          return await answerQuestion(ctx, {
            userId: row.userId,
            // The question's own space, even if the user has switched spaces since asking.
            spaceId: argOf(row.spaceId),
            question: row.question,
            mode: defaultAskMode(),
            history,
            hooks: {
              onKeywords: async (keywords) => void (await patch({ keywords })),
              onSources: async (sources) => void (await patch({ sources })),
              onText: (delta) => buf.push(delta),
              onReset: async () => {
                await buf.done();
                await patch({ answer: "" });
              },
              onSteps: async (steps) => void (await patch({ steps })),
            },
          });
        } finally {
          await buf.done();
        }
      })();
      await patch({
        status: "done",
        answer: result.answer,
        citations: result.citations,
        // Agent mode decides its sources at the end; the pipelines already reported them.
        sources: result.sources,
        ...(result.steps ? { steps: result.steps } : {}),
      });
    } catch (e) {
      await patch({ status: "error", error: errorMessage(e) });
    }
    return null;
  },
});

export const loadQuestion = internalQuery({
  args: { questionId: v.id("questions") },
  handler: async (ctx, { questionId }): Promise<Doc<"questions"> | null> => {
    return await ctx.db.get(questionId);
  },
});

const fieldsPatch = v.object({
  status: v.optional(runStatus),
  keywords: v.optional(v.array(v.string())),
  sources: v.optional(v.array(sourceRef)),
  answer: v.optional(v.string()),
  citations: v.optional(v.array(citationRef)),
  steps: v.optional(v.array(v.object({ tool: v.string(), input: v.string(), results: v.number() }))),
  error: v.optional(v.string()),
});

export const patchQuestion = internalMutation({
  args: { questionId: v.id("questions"), fields: fieldsPatch },
  handler: async (ctx, { questionId, fields }): Promise<null> => {
    // The conversation may have been deleted while it was being answered.
    // A finished answer clears any earlier error (a stuck-run note written while it was still going).
    if (await ctx.db.get(questionId)) await ctx.db.patch(questionId, fields.status === "done" ? { ...fields, error: undefined } : fields);
    return null;
  },
});

/** Appends one streamed text chunk to the answer. */
export const appendAnswer = internalMutation({
  args: { questionId: v.id("questions"), text: v.string() },
  handler: async (ctx, { questionId, text }): Promise<null> => {
    const row = await ctx.db.get(questionId);
    if (row) await ctx.db.patch(questionId, { answer: row.answer + text });
    return null;
  },
});

/** Round 23: scheduled by `ask`. An answer still pending or running by then was killed; it becomes an error. */
export const expireIfStuck = internalMutation({
  args: { questionId: v.id("questions") },
  handler: async (ctx, { questionId }): Promise<null> => {
    const row = await ctx.db.get(questionId);
    if (row && isRunning(row)) await ctx.db.patch(questionId, { status: "error", error: STUCK_ANSWER });
    return null;
  },
});

function errorMessage(e: unknown): string {
  if (e instanceof ConvexError && typeof e.data === "string") return e.data;
  if (e instanceof Error) return e.message;
  return String(e);
}
