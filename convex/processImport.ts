/**
 * T054 — bulk import of processes (SPEC-api-processes answer 7, S9). `start` stores one job and
 * its items; items run one at a time in `ordinal` order: an item whose name is already in the
 * archive is "skipped" unless `replace`; otherwise a generation run is started with
 * generate.startGeneration({ importItemId, language }) (usage kind "import"), and when that run ends
 * generate.ts schedules `onGenerationDone`, which saves the document (documents.saveDocument,
 * rank 5) or records the error, then starts the next item. The job is "done" after the last item.
 */
import { ConvexError, v } from "convex/values";
import { internal } from "./_generated/api";
import { internalMutation, mutation, query, type MutationCtx, type QueryCtx } from "./_generated/server";
import type { Doc, Id } from "./_generated/dataModel";
import { startGeneration } from "./generate";
import { inSpace, requireSpace, requireSpaceForWrite, scopeOf, spaceArg } from "./lib/space";
import { parseProcessInput } from "./lib/frendsPrompt";
import { saveDocument } from "./documents";
import { writeGraphForDocument } from "./lib/graph";
import { syncDocumentSummary } from "./lib/documentSummary";
import { docLanguage } from "./schema";

/** Most processes in one import. */
export const MAX_IMPORT_ITEMS = 50;
/** Longest single export, in characters: the same limit generate.ts applies to one run. */
const MAX_PROCESS_JSON_CHARS = 900_000;
/**
 * Total export text in one import. `start` writes every export in one transaction, so a job stays
 * well below what one Convex transaction may write.
 */
const MAX_JOB_CHARS = 6_000_000;
/** Rank given to every imported document (SPEC answer 7). */
const IMPORT_RANK = 5;
/** How many of the caller's newest jobs `latest` looks at. */
const LATEST_SCAN = 20;

export type ImportJobView = {
  job: Doc<"importJobs">;
  /** In ordinal order, without processJson. */
  items: Array<Omit<Doc<"importItems">, "processJson">>;
};

export const start = mutation({
  args: {
    specId: v.optional(v.id("specs")),
    items: v.array(
      v.object({ name: v.string(), processJson: v.string(), replace: v.boolean(), update: v.optional(v.boolean()) }),
    ),
    language: v.optional(docLanguage),
  },
  handler: async (ctx, args): Promise<Id<"importJobs">> => {
    const { userId, spaceId } = await requireSpaceForWrite(ctx);
    if (args.specId !== undefined) {
      const spec = await ctx.db.get(args.specId);
      if (!spec || spec.userId !== userId || !inSpace(spec, spaceId)) throw new ConvexError("Spec not found");
    }
    if (args.items.length < 1 || args.items.length > MAX_IMPORT_ITEMS) {
      throw new ConvexError("Choose 1–50 processes to import");
    }
    const items = args.items.map((item) => {
      const name = item.name.trim();
      if (name === "") throw new ConvexError("Every process needs a name");
      if (item.processJson.trim() === "") throw new ConvexError("Process JSON is required");
      if (item.processJson.length > MAX_PROCESS_JSON_CHARS) {
        throw new ConvexError(`Process JSON must be at most ${MAX_PROCESS_JSON_CHARS} characters`);
      }
      return { name, processJson: item.processJson, replace: item.replace, update: item.update === true };
    });
    if (items.reduce((sum, item) => sum + item.processJson.length, 0) > MAX_JOB_CHARS) {
      throw new ConvexError("The selected processes are too large for one import: import them in smaller groups");
    }

    // The job's space is where every item's document is saved and checked against (see runNext).
    const jobId = await ctx.db.insert("importJobs", {
      userId,
      ...(spaceId === undefined ? {} : { spaceId }),
      ...(args.specId === undefined ? {} : { specId: args.specId }),
      ...(args.language === undefined ? {} : { language: args.language }),
      status: "running",
      createdAt: Date.now(),
    });
    for (const [ordinal, item] of items.entries()) {
      const itemId = await ctx.db.insert("importItems", {
        jobId,
        userId,
        ordinal,
        name: item.name,
        replace: item.replace,
        ...(item.update ? { update: true } : {}),
        status: "queued",
      });
      // The export has its own row: progress views read item rows, so they never read it.
      await ctx.db.insert("importPayloads", { itemId, processJson: item.processJson });
    }
    await ctx.scheduler.runAfter(0, internal.processImport.runNext, { jobId });
    return jobId;
  },
});

/** Own job in the current space only; null otherwise. */
export const get = query({
  args: { jobId: v.id("importJobs") },
  handler: async (ctx, { jobId }): Promise<ImportJobView | null> => {
    const { userId, spaceId } = await requireSpace(ctx);
    const job = await ctx.db.get(jobId);
    if (!job || job.userId !== userId || !inSpace(job, spaceId)) return null;
    return viewOf(ctx, job);
  },
});

/** The caller's newest job in the current space for the spec (or with no spec when specId is omitted); null if none. */
export const latest = query({
  args: { specId: v.optional(v.id("specs")) },
  handler: async (ctx, { specId }): Promise<ImportJobView | null> => {
    const { userId, spaceId } = await requireSpace(ctx);
    const recent = await ctx.db
      .query("importJobs")
      .withIndex("by_space_user", (q) => q.eq("spaceId", spaceId).eq("userId", userId))
      .order("desc")
      .take(LATEST_SCAN);
    const job = recent.find((candidate) => candidate.specId === specId);
    return job ? viewOf(ctx, job) : null;
  },
});

/**
 * Starts the next queued item, or marks the job done when none is left. An item that is already
 * in the archive is skipped (unless `replace`); an item whose run cannot start is recorded as an
 * error and the loop continues. Scheduled by `start` and by `onGenerationDone`.
 *
 * Only the item being processed has its payload row read, and that row is deleted once the item has
 * finished (updated, skipped, saved or failed): nothing reads the export after that.
 */
export const runNext = internalMutation({
  args: { jobId: v.id("importJobs") },
  handler: async (ctx, { jobId }): Promise<null> => {
    const job = await ctx.db.get(jobId);
    if (!job || job.status === "done") return null;
    const items = await ctx.db
      .query("importItems")
      .withIndex("by_job", (q) => q.eq("jobId", jobId))
      .collect();
    for (const item of items) {
      if (item.status !== "queued") continue;
      // "Already in the archive" means in the job's space: another space's document of that name does not count.
      const archived = await ctx.db
        .query("documents")
        .withIndex("by_space_name", (q) => q.eq("spaceId", job.spaceId).eq("name", item.name))
        .first();
      if (archived && item.update === true) {
        // T083: a fresh export of a documented process — keep the documentation, refresh the file and graph.
        const payload = await payloadRow(ctx, item._id);
        const processJson = jsonOf(item, payload);
        if (processJson === null) {
          await ctx.db.patch(item._id, { status: "error", error: missingExportMessage(item.name) });
        } else {
          await ctx.db.patch(archived._id, { bpmn: processJson, updatedAt: Date.now(), updatedBy: item.userId });
          await syncDocumentSummary(ctx, archived._id);
          await writeGraphForDocument(ctx, archived._id, processJson);
          await ctx.db.patch(item._id, { status: "updated" });
        }
        if (payload) await ctx.db.delete(payload._id);
        continue;
      }
      if (archived && !item.replace) {
        await ctx.db.patch(item._id, { status: "skipped" });
        await deletePayloadOf(ctx, item._id);
        continue;
      }
      try {
        const processJson = await payloadOf(ctx, item);
        const generationId = await startGeneration(ctx, {
          userId: item.userId,
          spaceId: job.spaceId,
          processJson,
          importItemId: item._id,
          ...(job.language === undefined ? {} : { language: job.language }),
        });
        // The payload row stays until onGenerationDone has saved the document.
        await ctx.db.patch(item._id, { status: "running", generationId });
        return null;
      } catch (error) {
        await ctx.db.patch(item._id, { status: "error", error: errorMessage(error) });
        await deletePayloadOf(ctx, item._id);
      }
    }
    await ctx.db.patch(jobId, { status: "done" });
    return null;
  },
});

/**
 * T092 — the "Update the file only" import step for one archived document, runnable by an operator
 * (`npx convex run processImport:refreshArchivedExport`): replaces its stored Frends export and graph,
 * keeps the documentation. `spaceId` is the space the document is in (null before spaces are set up).
 * Returns false when no document has that name in that space.
 */
export const refreshArchivedExport = internalMutation({
  args: { name: v.string(), processJson: v.string(), updatedBy: v.string(), spaceId: spaceArg },
  handler: async (ctx, { name, processJson, updatedBy, spaceId }): Promise<boolean> => {
    const archived = await ctx.db
      .query("documents")
      .withIndex("by_space_name", (q) => q.eq("spaceId", scopeOf(spaceId)).eq("name", name))
      .first();
    if (!archived) return false;
    await ctx.db.patch(archived._id, { bpmn: processJson, updatedAt: Date.now(), updatedBy });
    await syncDocumentSummary(ctx, archived._id);
    await writeGraphForDocument(ctx, archived._id, processJson);
    return true;
  },
});

/** Scheduled by generate.ts when a run with importItemId ends (done or error). */
export const onGenerationDone = internalMutation({
  args: { generationId: v.id("generations") },
  handler: async (ctx, { generationId }): Promise<null> => {
    const generation = await ctx.db.get(generationId);
    if (!generation || generation.importItemId === undefined) return null;
    const item = await ctx.db.get(generation.importItemId);
    if (!item || item.status !== "running") return null;
    // The document goes into the job's space, not the space the user is in now.
    const job = await ctx.db.get(item.jobId);
    if (!job) return null;

    const payload = await payloadRow(ctx, item._id);
    const processJson = jsonOf(item, payload);
    const document = generation.document;
    if (generation.status === "done" && document !== undefined && document.trim() !== "" && processJson !== null) {
      await saveDocument(ctx, item.userId, job.spaceId, {
        name: item.name,
        description: parseProcessInput(processJson).description,
        bpmn: processJson,
        document,
        rank: IMPORT_RANK,
      });
      // A run cut off at the output limit is still saved; its note stays on the item.
      await ctx.db.patch(item._id, {
        status: "saved",
        ...(generation.error === undefined ? {} : { error: generation.error }),
      });
    } else {
      await ctx.db.patch(item._id, {
        status: "error",
        error: generation.error ?? (processJson === null ? missingExportMessage(item.name) : "Generation failed"),
      });
    }
    // The item has finished, so its export is no longer needed. Either way the rest of the job goes on.
    if (payload) await ctx.db.delete(payload._id);
    await ctx.scheduler.runAfter(0, internal.processImport.runNext, { jobId: item.jobId });
    return null;
  },
});

async function viewOf(ctx: QueryCtx, job: Doc<"importJobs">): Promise<ImportJobView> {
  const rows = await ctx.db
    .query("importItems")
    .withIndex("by_job", (q) => q.eq("jobId", job._id))
    .collect();
  return { job, items: rows.map(withoutProcessJson) };
}

function withoutProcessJson(item: Doc<"importItems">): Omit<Doc<"importItems">, "processJson"> {
  const { processJson, ...rest } = item;
  void processJson;
  return rest;
}

type ReadCtx = Pick<QueryCtx, "db">;

/** The item's payload row (its export), or null for items from before round 20, which keep it on the item. */
async function payloadRow(ctx: ReadCtx, itemId: Id<"importItems">): Promise<Doc<"importPayloads"> | null> {
  return ctx.db
    .query("importPayloads")
    .withIndex("by_item", (q) => q.eq("itemId", itemId))
    .first();
}

/** The export from the payload row, else from the item row; null when neither has it. */
function jsonOf(item: Doc<"importItems">, payload: Doc<"importPayloads"> | null): string | null {
  return payload?.processJson ?? item.processJson ?? null;
}

/** The item's single-export JSON (see jsonOf); throws a clear error when neither source has it. */
async function payloadOf(ctx: ReadCtx, item: Doc<"importItems">): Promise<string> {
  const processJson = jsonOf(item, await payloadRow(ctx, item._id));
  if (processJson === null) throw new ConvexError(missingExportMessage(item.name));
  return processJson;
}

/** Deletes the item's payload row, if it has one; for when the row is not already in hand. */
async function deletePayloadOf(ctx: MutationCtx, itemId: Id<"importItems">): Promise<void> {
  const rows = await ctx.db
    .query("importPayloads")
    .withIndex("by_item", (q) => q.eq("itemId", itemId))
    .collect();
  for (const row of rows) await ctx.db.delete(row._id);
}

function missingExportMessage(name: string): string {
  return `The export of "${name}" is missing`;
}

/** What the item shows when its run cannot start: a ConvexError's message, else the error's. */
function errorMessage(error: unknown): string {
  if (error instanceof ConvexError && typeof error.data === "string") return error.data;
  if (error instanceof Error && error.message) return error.message;
  return "Generation failed";
}
