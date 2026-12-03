/**
 * T047 — eval-only comparison of example picking over the archive: today's BM25 rule against
 * rankExamples. Read-only (writes nothing). Run by hand on dev: `npx convex run generateCompare:compare '{"spaceId":null}'`
 * (`spaceId` is the space to compare: null before spaces are set up, else a spaces id). Only that space's archive
 * and chunks are read.
 *
 * Each archived document D is treated as a new export, as run() would see it: its `bpmn` gives the
 * keywords (kind "eval", no rate limit) and the input graph (extractGraph). The own document is
 * skipped by name, as run() does with the export's name. Per document:
 * - old / new: the example names from today's rule (bm25ExampleNames) and from rankExamples, limit 3;
 * - oldJaccard / newJaccard: mean weighted Jaccard of D's graph targets against each example's targets
 *   (0 for an empty list); see exampleFit;
 * - oldHasTwin / newHasTwin: some example has the same processKey as D (a twin of D).
 * `means.oldTwinRate` / `newTwinRate` are the share of compared documents with a twin.
 * Documents with a blank `bpmn` are counted in `skipped` and not compared.
 */
import { v } from "convex/values";
import type { ActionCtx } from "./_generated/server";
import { internalAction, internalQuery } from "./_generated/server";
import { internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import type { AnswerContext } from "./answerData";
import {
  archiveProcesses,
  bm25ExampleNames,
  exampleFit,
  graphTargets,
  rankExamples,
  type ArchiveProcess,
} from "./lib/exampleRanking";
import { extractGraph } from "./lib/graphExtract";
import { parseProcessInput, retrievalText } from "./lib/frendsPrompt";
import { extractQueryKeywords } from "./lib/keywords";
import { spaceArg } from "./lib/space";

const EVAL_USER = "eval:compare";
/** Chunk hits fetched for keyword retrieval (as in generate.ts). */
const HIT_LIMIT = 20;
/** Examples per document (as in generate.ts). */
const EXAMPLE_LIMIT = 3;
/** Documents whose `bpmn` is read per query. */
const BPMN_BATCH = 10;

export type CompareRow = {
  name: string;
  old: string[];
  new: string[];
  oldJaccard: number;
  newJaccard: number;
  oldHasTwin: boolean;
  newHasTwin: boolean;
};

export type CompareResult = {
  docs: CompareRow[];
  skipped: number;
  means: { oldJaccard: number; newJaccard: number; oldTwinRate: number; newTwinRate: number };
};

/** The stored export (`bpmn`) of each listed document, in the order given. Missing ids are skipped. */
export const bpmnBatch = internalQuery({
  args: { documentIds: v.array(v.id("documents")) },
  handler: async (
    ctx,
    { documentIds },
  ): Promise<Array<{ documentId: Id<"documents">; name: string; bpmn: string }>> => {
    const out: Array<{ documentId: Id<"documents">; name: string; bpmn: string }> = [];
    for (const documentId of documentIds) {
      const doc = await ctx.db.get(documentId);
      if (doc) out.push({ documentId, name: doc.name, bpmn: doc.bpmn });
    }
    return out;
  },
});

export const compare = internalAction({
  args: { spaceId: spaceArg },
  handler: async (ctx, { spaceId }): Promise<CompareResult> => {
    const context: AnswerContext = await ctx.runQuery(internal.answerData.context, { spaceId });
    const archive: ArchiveProcess[] = archiveProcesses(context);
    const rows: CompareRow[] = [];
    let skipped = 0;
    for (let start = 0; start < context.docs.length; start += BPMN_BATCH) {
      const documentIds = context.docs.slice(start, start + BPMN_BATCH).map((doc) => doc.documentId);
      const bodies: Array<{ documentId: Id<"documents">; name: string; bpmn: string }> = await ctx.runQuery(
        internal.generateCompare.bpmnBatch,
        { documentIds },
      );
      skipped += bodies.filter((body) => body.bpmn.trim() === "").length;
      const usable = bodies.filter((body) => body.bpmn.trim() !== "");
      // One batch runs in parallel; rows keep the archive order.
      rows.push(...(await Promise.all(usable.map((body) => compareOne(ctx, body, archive, spaceId)))));
    }
    return { docs: rows, skipped, means: meansOf(rows) };
  },
});

async function compareOne(
  ctx: ActionCtx,
  body: { name: string; bpmn: string },
  archive: ArchiveProcess[],
  spaceId: Id<"spaces"> | null,
): Promise<CompareRow> {
  // Same keyword path as run(): an empty text skips the Claude call.
  const text = retrievalText(parseProcessInput(body.bpmn));
  const keywords: string[] =
    text.trim() === "" ? [] : await extractQueryKeywords(ctx, { userId: EVAL_USER, spaceId, text, kind: "eval" });
  const hits: Array<{ sourceName: string }> = await ctx.runQuery(internal.retrieval.searchChunks, {
    userId: EVAL_USER,
    spaceId,
    keywords,
    limit: HIT_LIMIT,
    sourceType: "document",
  });

  const graph = extractGraph(body.bpmn);
  const inputKey = graph.ok ? graph.process.key : null;
  const inputTargets = graph.ok ? graphTargets(graph.edges) : [];
  const bm25Names = [...new Set(hits.map((hit) => hit.sourceName))];
  const oldNames = bm25ExampleNames(bm25Names, body.name, EXAMPLE_LIMIT);
  const newNames = rankExamples({
    bm25Names,
    inputKey,
    inputTargets,
    archive,
    ownName: body.name,
    limit: EXAMPLE_LIMIT,
  });
  const oldFit = exampleFit({ inputKey, inputTargets, names: oldNames, archive });
  const newFit = exampleFit({ inputKey, inputTargets, names: newNames, archive });
  return {
    name: body.name,
    old: oldNames,
    new: newNames,
    oldJaccard: oldFit.jaccard,
    newJaccard: newFit.jaccard,
    oldHasTwin: oldFit.hasTwin,
    newHasTwin: newFit.hasTwin,
  };
}

function meansOf(rows: CompareRow[]): CompareResult["means"] {
  const mean = (pick: (row: CompareRow) => number): number =>
    rows.length === 0 ? 0 : rows.reduce((sum, row) => sum + pick(row), 0) / rows.length;
  return {
    oldJaccard: mean((row) => row.oldJaccard),
    newJaccard: mean((row) => row.newJaccard),
    oldTwinRate: mean((row) => (row.oldHasTwin ? 1 : 0)),
    newTwinRate: mean((row) => (row.newHasTwin ? 1 : 0)),
  };
}
