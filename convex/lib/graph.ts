/** T036 — Graph write helpers, usable from any mutation (spec viet/archive/SPEC-dependency-graph.md). */
import type { Doc, Id } from "../_generated/dataModel";
import type { MutationCtx } from "../_generated/server";
import { extractGraph } from "./graphExtract";
import { spaceOfParent } from "./space";

/** Deletes every graph edge of one document. */
export async function deleteGraphForDocument(ctx: MutationCtx, documentId: Id<"documents">): Promise<number> {
  const rows = await ctx.db
    .query("graphEdges")
    .withIndex("by_source", (q) => q.eq("sourceId", documentId))
    .collect();
  for (const row of rows) await ctx.db.delete(row._id);
  return rows.length;
}

/**
 * Canonical text of a value: object keys sorted, `undefined` dropped, and system fields (`_id`, `_creationTime`)
 * ignored. Convex does not reserve `_` for user fields, so the prefix marks exactly the system fields.
 */
function canonical(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonical);
  if (value === null || typeof value !== "object") return value;
  const fields = value as Record<string, unknown>;
  return Object.fromEntries(
    Object.keys(fields)
      .filter((key) => !key.startsWith("_") && fields[key] !== undefined)
      .sort()
      .map((key) => [key, canonical(fields[key])]),
  );
}

/** True when the stored edges and the extracted rows hold the same fields; order does not matter. */
function sameEdges(stored: Doc<"graphEdges">[], rows: object[]): boolean {
  if (stored.length !== rows.length) return false;
  const storedKeys = stored.map((row) => JSON.stringify(canonical(row))).sort();
  const rowKeys = rows.map((row) => JSON.stringify(canonical(row))).sort();
  return storedKeys.every((key, i) => key === rowKeys[i]);
}

/**
 * Replaces the document's edges with those extracted from `bpmn` (the export JSON text).
 * Deterministic and free: no Claude call. An unreadable export leaves the document with no edges.
 * Every edge takes the space of its document (round 17, convex/lib/space.ts).
 *
 * T130: the stored edges are compared with the extracted ones first. When they match, nothing is written
 * (`changed: false`), so an unchanged save keeps the edge ids.
 */
export async function writeGraphForDocument(
  ctx: MutationCtx,
  documentId: Id<"documents">,
  bpmn: string,
): Promise<{ edges: number; reason?: "not_json" | "no_elements"; changed: boolean }> {
  const stored = await ctx.db
    .query("graphEdges")
    .withIndex("by_source", (q) => q.eq("sourceId", documentId))
    .collect();
  const graph = extractGraph(bpmn);
  if (!graph.ok) {
    for (const row of stored) await ctx.db.delete(row._id);
    return { edges: 0, reason: graph.reason, changed: stored.length > 0 };
  }
  const spaceId = await spaceOfParent(ctx, await ctx.db.get(documentId));
  const rows = graph.edges.map((edge) => ({
    sourceId: documentId,
    processKey: graph.process.key,
    processLabel: graph.process.label,
    ...edge,
    ...(spaceId === undefined ? {} : { spaceId }),
  }));
  if (sameEdges(stored, rows)) return { edges: rows.length, changed: false };
  for (const row of stored) await ctx.db.delete(row._id);
  for (const row of rows) await ctx.db.insert("graphEdges", row);
  return { edges: rows.length, changed: true };
}
