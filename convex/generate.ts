/**
 * T007 — Doc generation. `start` inserts a generations row and schedules `run`, which:
 * parses the process export (lib/frendsPrompt), picks up to 3 example shared docs (T047: BM25 hits
 * re-ranked with the export's dependency graph, lib/exampleRanking; never a twin of the export),
 * streams Claude's doc (kind "generate") into `text`, then stores postProcessDocument(text, input)
 * in `document`. Round 23: `start` and the bulk import also schedule `expireIfStuck` (lib/watchdog), which
 * marks a run still pending or running after STUCK_AFTER_MS as an error, so a killed run cannot stall an import.
 */
import { ConvexError, v } from "convex/values";
import type Anthropic from "@anthropic-ai/sdk";
import {
  internalAction,
  internalMutation,
  internalQuery,
  mutation,
  query,
  type MutationCtx,
} from "./_generated/server";
import { internal } from "./_generated/api";
import { docLanguage } from "./schema";
import type { Doc, Id } from "./_generated/dataModel";
import { argOf, inSpace, requireSpace, requireSpaceForWrite, type SpaceScope } from "./lib/space";
import type { AnswerContext } from "./answerData";
import { callClaude, createTextBuffer, messageText } from "./lib/claude";
import { archiveProcesses, graphTargets, rankExamples } from "./lib/exampleRanking";
import { extractGraph } from "./lib/graphExtract";
import { extractQueryKeywords } from "./lib/keywords";
import {
  buildGenerationPrompt,
  parseProcessInput,
  postProcessDocument,
  retrievalText,
  type DocLanguage,
  type Example,
} from "./lib/frendsPrompt";
import { STUCK_AFTER_MS, STUCK_GENERATION } from "./lib/watchdog";

/** Longest accepted export, in characters: keeps the stored `input` well under Convex's row limit. */
const MAX_INPUT_CHARS = 900_000;
const DEFAULT_PROCESS_NAME = "Nimetön prosessi";
/** Chunk hits fetched for keyword retrieval. */
const HIT_LIMIT = 20;
/** Distinct example docs put in the prompt. */
const EXAMPLE_LIMIT = 3;
const MAX_OUTPUT_TOKENS = 64_000;

export const start = mutation({
  args: { processJson: v.string(), language: v.optional(docLanguage) },
  handler: async (ctx, { processJson, language }): Promise<Id<"generations">> => {
    const { userId, spaceId } = await requireSpaceForWrite(ctx);
    return startGeneration(ctx, { userId, spaceId, processJson, ...(language === undefined ? {} : { language }) });
  },
});

/**
 * Validates the export, inserts a generations row and schedules `run`. Shared by `start` and the
 * bulk import (T054), which passes `importItemId`: the run then uses usage kind "import" and
 * internal.processImport.onGenerationDone is scheduled when it ends (done or error).
 * `spaceId` is the space the run saves into and reads from: the user's space for `start`, the
 * import job's space for an import. The run keeps it on its own row, whatever the user switches to.
 * The document language is stored only when given: a missing one means Finnish (round 11).
 */
export async function startGeneration(
  ctx: MutationCtx,
  {
    userId,
    spaceId,
    processJson,
    importItemId,
    language,
  }: {
    userId: string;
    spaceId: SpaceScope;
    processJson: string;
    importItemId?: Id<"importItems">;
    language?: DocLanguage;
  },
): Promise<Id<"generations">> {
  if (processJson.trim() === "") throw new ConvexError("Process JSON is required");
  if (processJson.length > MAX_INPUT_CHARS) {
    throw new ConvexError(`Process JSON must be at most ${MAX_INPUT_CHARS} characters`);
  }
  const input = parseProcessInput(processJson);
  const generationId = await ctx.db.insert("generations", {
    userId,
    ...(spaceId === undefined ? {} : { spaceId }),
    processName: input.name.trim() || DEFAULT_PROCESS_NAME,
    input: processJson,
    status: "pending",
    text: "",
    exampleNames: [],
    createdAt: Date.now(),
    ...(importItemId === undefined ? {} : { importItemId }),
    ...(language === undefined ? {} : { language }),
  });
  await ctx.scheduler.runAfter(0, internal.generate.run, { generationId });
  await ctx.scheduler.runAfter(STUCK_AFTER_MS, internal.generate.expireIfStuck, { generationId });
  return generationId;
}

/** Own run in the current space only; null if missing, someone else's, or in another space. */
export const get = query({
  args: { id: v.id("generations") },
  handler: async (ctx, { id }): Promise<Doc<"generations"> | null> => {
    const { userId, spaceId } = await requireSpace(ctx);
    const row = await ctx.db.get(id);
    return row && inSpace(row, spaceId) && row.userId === userId ? row : null;
  },
});

/** Caller's 10 most recent runs in the current space, newest first. */
export const listMine = query({
  args: {},
  handler: async (ctx): Promise<Doc<"generations">[]> => {
    const { userId, spaceId } = await requireSpace(ctx);
    return await ctx.db
      .query("generations")
      .withIndex("by_space_user", (q) => q.eq("spaceId", spaceId).eq("userId", userId))
      .order("desc")
      .take(10);
  },
});

export const run = internalAction({
  args: { generationId: v.id("generations") },
  handler: async (ctx, { generationId }): Promise<null> => {
    const row: Doc<"generations"> | null = await ctx.runQuery(internal.generate.load, { generationId });
    if (!row) return null;
    try {
      await ctx.runMutation(internal.generate.markRunning, { generationId });
      const input = parseProcessInput(row.input);
      const bulk = row.importItemId !== undefined;
      const language = row.language ?? "fi";
      // The run's own space, from its row: examples come from it only, whatever space the user is in now.
      const spaceId = argOf(row.spaceId);

      // An empty text would make the keyword call fail (Claude rejects empty content), so skip it.
      const similarityText = retrievalText(input);
      const keywords: string[] =
        similarityText.trim() === ""
          ? []
          : await extractQueryKeywords(ctx, {
              userId: row.userId,
              spaceId,
              text: similarityText,
              kind: bulk ? "import" : "keywords",
            });
      const hits: Array<{ sourceName: string }> = await ctx.runQuery(internal.retrieval.searchChunks, {
        userId: row.userId,
        spaceId,
        keywords,
        limit: HIT_LIMIT,
        sourceType: "document",
      });
      const graph = extractGraph(row.input);
      const context: AnswerContext = await ctx.runQuery(internal.answerData.context, { spaceId });
      const names = rankExamples({
        bm25Names: [...new Set(hits.map((hit) => hit.sourceName))],
        inputKey: graph.ok ? graph.process.key : null,
        inputTargets: graph.ok ? graphTargets(graph.edges) : [],
        archive: archiveProcesses(context),
        ownName: input.name,
        limit: EXAMPLE_LIMIT,
      });
      const docs: Doc<"documents">[] =
        names.length === 0 ? [] : await ctx.runQuery(internal.documents.getManyByName, { names, spaceId });
      const examples: Example[] = docs.map((doc) => ({ name: doc.name, document: doc.document }));
      await ctx.runMutation(internal.generate.saveExamples, {
        generationId,
        exampleNames: examples.map((example) => example.name),
      });

      const { system, user } = buildGenerationPrompt(input, examples, language);
      const buffer = createTextBuffer(async (text) => {
        await ctx.runMutation(internal.generate.appendText, { generationId, text });
      });
      let message: Anthropic.Message;
      try {
        message = await callClaude(ctx, {
          userId: row.userId,
          kind: bulk ? "import" : "generate",
          spaceId,
          params: {
            max_tokens: MAX_OUTPUT_TOKENS,
            output_config: { effort: "medium" },
            system: [{ type: "text", text: system, cache_control: { type: "ephemeral" } }],
            messages: [{ role: "user", content: user }],
          },
          // A bulk-import run has no one watching its text: skip the streamed writes (database I/O).
          ...(bulk ? {} : { onText: (delta: string) => buffer.push(delta) }),
        });
      } finally {
        // Flush streamed text before any final status is written, even when the call failed.
        await buffer.done();
      }

      const text = messageText(message);
      if (text.trim() === "") {
        await ctx.runMutation(internal.generate.fail, {
          generationId,
          error: "Claude returned an empty document",
        });
        return null;
      }
      await ctx.runMutation(internal.generate.finish, {
        generationId,
        text,
        document: postProcessDocument(text, input, language),
        ...(message.stop_reason === "max_tokens" ? { error: "Document was cut off at the output limit" } : {}),
      });
      return null;
    } catch (error) {
      await ctx.runMutation(internal.generate.fail, { generationId, error: failureMessage(error) });
      return null;
    }
  },
});

export const load = internalQuery({
  args: { generationId: v.id("generations") },
  handler: async (ctx, { generationId }): Promise<Doc<"generations"> | null> => ctx.db.get(generationId),
});

export const markRunning = internalMutation({
  args: { generationId: v.id("generations") },
  handler: async (ctx, { generationId }): Promise<null> => {
    await patchRun(ctx, generationId, { status: "running" });
    return null;
  },
});

export const saveExamples = internalMutation({
  args: { generationId: v.id("generations"), exampleNames: v.array(v.string()) },
  handler: async (ctx, { generationId, exampleNames }): Promise<null> => {
    await patchRun(ctx, generationId, { exampleNames });
    return null;
  },
});

/** Appends one streamed delta to `text`. */
export const appendText = internalMutation({
  args: { generationId: v.id("generations"), text: v.string() },
  handler: async (ctx, { generationId, text }): Promise<null> => {
    const row = await ctx.db.get(generationId);
    if (row) await ctx.db.patch(generationId, { text: row.text + text });
    return null;
  },
});

/** Final state of a successful run; `text` replaces the streamed text. */
export const finish = internalMutation({
  args: {
    generationId: v.id("generations"),
    text: v.string(),
    document: v.string(),
    error: v.optional(v.string()),
  },
  handler: async (ctx, { generationId, text, document, error }): Promise<null> => {
    // A finish clears any earlier error (a stuck-run note written while this run was still going).
    await patchRun(ctx, generationId, { status: "done", text, document, error });
    await notifyImport(ctx, generationId);
    return null;
  },
});

export const fail = internalMutation({
  args: { generationId: v.id("generations"), error: v.string() },
  handler: async (ctx, { generationId, error }): Promise<null> => {
    await patchRun(ctx, generationId, { status: "error", error });
    await notifyImport(ctx, generationId);
    return null;
  },
});

/**
 * Round 23: scheduled by startGeneration. A run still pending or running by then was killed before it
 * reported an end; it becomes an error, and a bulk-import item moves on. A run that finishes later still writes its result.
 */
export const expireIfStuck = internalMutation({
  args: { generationId: v.id("generations") },
  handler: async (ctx, { generationId }): Promise<null> => {
    const row = await ctx.db.get(generationId);
    if (row === null || (row.status !== "pending" && row.status !== "running")) return null;
    await patchRun(ctx, generationId, { status: "error", error: STUCK_GENERATION });
    await notifyImport(ctx, generationId);
    return null;
  },
});

/** `error: undefined` removes a stored error. */
type RunFields = Partial<Pick<Doc<"generations">, "status" | "text" | "document" | "exampleNames">> & {
  error?: string | undefined;
};

/** Patches a run row; a no-op when it has been deleted meanwhile. */
async function patchRun(ctx: MutationCtx, generationId: Id<"generations">, fields: RunFields): Promise<void> {
  const row = await ctx.db.get(generationId);
  if (row) await ctx.db.patch(generationId, fields);
}

/** What the user sees when a run fails: a ConvexError's message, else the error's message. */
function failureMessage(error: unknown): string {
  if (error instanceof ConvexError && typeof error.data === "string") return error.data;
  if (error instanceof Error && error.message) return error.message;
  return "Generation failed";
}

/** A bulk-import run tells processImport that it ended, so the next item can start. */
async function notifyImport(ctx: MutationCtx, generationId: Id<"generations">): Promise<void> {
  const row = await ctx.db.get(generationId);
  if (row?.importItemId !== undefined) {
    await ctx.scheduler.runAfter(0, internal.processImport.onGenerationDone, { generationId });
  }
}
