/** T044/T045 — Read-only data for the Ask modes: archive catalog + graph, and chunks of named documents. */
import { v } from "convex/values";
import { internalQuery, type QueryCtx } from "./_generated/server";
import type { Id } from "./_generated/dataModel";
import type { ChunkHit } from "./retrieval";
import type { FactEdge, FactSystem } from "./lib/graphFacts";
import { readDocHead } from "./graph";
import { summariesReady } from "./lib/documentSummary";
import { directionOf } from "./lib/graphDirection";
import { inSpace, scopeOf, spaceArg, type SpaceScope } from "./lib/space";

export type CatalogDoc = { documentId: Id<"documents">; name: string; description: string; processKey: string | null; updatedAt: number };
export type AnswerContext = { docs: CatalogDoc[]; edges: FactEdge[]; systems: FactSystem[] };

const EDGE_LIMIT = 8000;
const CATALOG_LIMIT = 2000;

/** The catalog's documents in `by_space_updatedAt` order (oldest update first). Summaries once ready: no bpmn or markdown is read (round 20, S6). */
async function catalogDocs(ctx: QueryCtx, scope: SpaceScope): Promise<Array<Omit<CatalogDoc, "processKey">>> {
  if (await summariesReady(ctx)) {
    const summaries = await ctx.db
      .query("documentSummaries")
      .withIndex("by_space_updatedAt", (q) => q.eq("spaceId", scope))
      .take(CATALOG_LIMIT);
    return summaries.map((s) => ({ documentId: s.documentId, name: s.name, description: s.description, updatedAt: s.updatedAt }));
  }
  const documents = await ctx.db
    .query("documents")
    .withIndex("by_space_updatedAt", (q) => q.eq("spaceId", scope))
    .take(CATALOG_LIMIT);
  return documents.map((d) => ({ documentId: d._id, name: d.name, description: d.description, updatedAt: d.updatedAt }));
}

/** Catalog + graph of one space (round 17; null = unscoped). */
export const context = internalQuery({
  args: { spaceId: spaceArg },
  handler: async (ctx, { spaceId }): Promise<AnswerContext> => {
    const scope = scopeOf(spaceId);
    const documents = await catalogDocs(ctx, scope);
    const rows = await ctx.db
      .query("graphEdges")
      .withIndex("by_space_to", (q) => q.eq("spaceId", scope))
      .take(EDGE_LIMIT);
    const processOf = new Map<Id<"documents">, string>();
    for (const e of rows) processOf.set(e.sourceId, e.processKey);
    const systems = await ctx.db
      .query("graphSystems")
      .withIndex("by_space_group", (q) => q.eq("spaceId", scope))
      .take(2000);
    return {
      docs: documents.map((d) => ({
        documentId: d.documentId,
        name: d.name,
        description: d.description,
        processKey: processOf.get(d.documentId) ?? null,
        updatedAt: d.updatedAt,
      })),
      edges: rows.map((e) => ({
        processKey: e.processKey,
        rel: e.rel,
        toKey: e.toKey,
        toLabel: e.toLabel,
        group: e.group,
        elementNames: e.uses.map((u) => u.elementName),
        ...(e.rel === "CALLS_HTTP" || e.rel === "CALLS_SFTP" ? { direction: directionOf(e) } : {}),
      })),
      systems: systems.map((s) => ({ group: s.group, name: s.name, status: s.status })),
    };
  },
});

/** The first `perDoc` chunks (in document order) of each shared document in the space. */
export const docChunks = internalQuery({
  args: { documentIds: v.array(v.id("documents")), perDoc: v.number(), spaceId: spaceArg },
  handler: async (ctx, { documentIds, perDoc, spaceId }): Promise<ChunkHit[]> => {
    const out: ChunkHit[] = [];
    const fromSummaries = await summariesReady(ctx);
    for (const id of documentIds.slice(0, 5)) {
      if (!inSpace(await readDocHead(ctx, id, fromSummaries), scopeOf(spaceId))) continue;
      const rows = await ctx.db
        .query("chunks")
        .withIndex("by_source", (q) => q.eq("sourceType", "document").eq("sourceId", id))
        .take(200);
      rows.sort((a, b) => a.ordinal - b.ordinal);
      for (const r of rows.slice(0, Math.max(0, Math.min(perDoc, 40)))) {
        out.push({ _id: r._id, sourceType: r.sourceType, sourceId: r.sourceId, sourceName: r.sourceName, heading: r.heading, text: r.text, summary: r.summary });
      }
    }
    return out;
  },
});
