/**
 * T036/T038 — Dependency graph queries (spec viet/archive/SPEC-dependency-graph.md).
 *
 * Edges are a star per document (process node → target). A process (`process:<uniqueIdentifier>`)
 * can be documented by several documents ("twins"); lists of dependents show one document per
 * process: the most recently updated one.
 *
 * Client spaces (round 17): every read is limited to the caller's current space. Edges carry the space
 * of their document, so the scans go through the `spaceId`-first indexes, and a document of another
 * space is treated as missing.
 */
import { v } from "convex/values";
import { internalMutation, query, type QueryCtx } from "./_generated/server";
import { internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { summariesReady } from "./lib/documentSummary";
import { inSpace, requireSpace, type SpaceScope, withSpace } from "./lib/space";
import { writeGraphForDocument } from "./lib/graph";
import { directionOf, type Direction } from "./lib/graphDirection";
import type { GraphNodeType, GraphRel, GraphUse } from "./lib/graphTypes";

export type LinkedDoc = { documentId: Id<"documents">; name: string };

export type ConnectionEdge = {
  rel: GraphRel;
  toKey: string;
  toType: GraphNodeType;
  toLabel: string;
  group?: string;
  uses: GraphUse[];
  /** CALLS_HTTP / CALLS_SFTP only: whether the integration reads from, writes to or does both with the target. */
  direction?: Direction;
  /** Process targets: the archived documents of that process (empty = not in the archive). */
  resolved: LinkedDoc[];
  /** Other processes with an edge to the same target (one document each). Empty for triggers/dynamic. */
  alsoUsedBy: LinkedDoc[];
};

export type DocumentConnections =
  | { status: "empty" }
  | {
      status: "ok";
      processKey: string;
      processLabel: string;
      /** Other documents of the same process. */
      twins: LinkedDoc[];
      /** Processes that call this one as a subprocess or error handler. */
      calledBy: Array<LinkedDoc & { rel: GraphRel; elementNames: string[] }>;
      edges: ConnectionEdge[];
    };

export type ImpactEntry = {
  key: string;
  label: string;
  /** Processes with a direct edge to the target. `detail`: env vars used (env groups) or element names. */
  direct: Array<LinkedDoc & { detail: string[] }>;
  /** Processes that call a directly affected process as a subprocess (depth ≤ 3); `via` names the callee. */
  indirect: Array<LinkedDoc & { via: string }>;
  /** Process targets only: the archived documents of that subprocess. */
  resolved: LinkedDoc[];
};

export type GraphOverview = {
  totals: { documents: number; processes: number; edges: number };
  envGroups: ImpactEntry[];
  subprocesses: ImpactEntry[];
  hosts: ImpactEntry[];
  endpoints: ImpactEntry[];
  truncated: boolean;
};

const SHAREABLE: ReadonlySet<GraphNodeType> = new Set(["envVar", "envGroup", "process", "host", "endpoint"]);
const CALL_RELS: ReadonlySet<GraphRel> = new Set(["CALLS_SUBPROCESS", "ERROR_HANDLER"]);
const PER_TARGET_LIMIT = 500;
const OVERVIEW_EDGE_LIMIT = 8000;
const IMPACT_DEPTH = 3;

/**
 * What the graph readers need of a document: no bpmn, no markdown (round 20, S6).
 * Read from the slim `documentSummaries` row once its backfill has run (`summariesReady`), else from the full row.
 * Shared by graphMap, apiLinks and answerData, which read documents the same way.
 */
export type DocHead = { _id: Id<"documents">; spaceId?: Id<"spaces">; name: string; updatedAt: number };

/** One document's head by id, or null when it is gone. The space is not checked: pair it with `inSpace`. */
export async function readDocHead(ctx: Pick<QueryCtx, "db">, id: Id<"documents">, fromSummaries: boolean): Promise<DocHead | null> {
  if (fromSummaries) {
    const s = await ctx.db
      .query("documentSummaries")
      .withIndex("by_document", (q) => q.eq("documentId", id))
      .first();
    return s ? { _id: s.documentId, ...withSpace(s.spaceId), name: s.name, updatedAt: s.updatedAt } : null;
  }
  const d = await ctx.db.get(id);
  return d ? { _id: d._id, ...withSpace(d.spaceId), name: d.name, updatedAt: d.updatedAt } : null;
}

/** Caches document reads (a document of another space reads as missing) and picks one document per process. */
function docResolver(ctx: QueryCtx, spaceId: SpaceScope, fromSummaries: boolean) {
  const docs = new Map<Id<"documents">, DocHead | null>();
  const reps = new Map<string, LinkedDoc | null>();

  async function doc(id: Id<"documents">) {
    if (!docs.has(id)) {
      const d = await readDocHead(ctx, id, fromSummaries);
      docs.set(id, inSpace(d, spaceId) ? d : null);
    }
    return docs.get(id) ?? null;
  }

  /** All archived documents of a process in this space, newest first. */
  async function docsOfProcess(processKey: string): Promise<LinkedDoc[]> {
    const rows = await ctx.db
      .query("graphEdges")
      .withIndex("by_space_process", (q) => q.eq("spaceId", spaceId).eq("processKey", processKey))
      .take(PER_TARGET_LIMIT);
    const ids = [...new Set(rows.map((r) => r.sourceId))];
    const found = (await Promise.all(ids.map(doc))).filter((d): d is DocHead => d !== null);
    return found.sort((a, b) => b.updatedAt - a.updatedAt).map((d) => ({ documentId: d._id, name: d.name }));
  }

  async function representative(processKey: string): Promise<LinkedDoc | null> {
    if (!reps.has(processKey)) reps.set(processKey, (await docsOfProcess(processKey))[0] ?? null);
    return reps.get(processKey) ?? null;
  }

  return { doc, docsOfProcess, representative };
}

/** Connections of one document: its edges, who else shares each target, twins and callers. */
export const forDocument = query({
  args: { documentId: v.id("documents") },
  handler: async (ctx, { documentId }): Promise<DocumentConnections> => {
    const { spaceId } = await requireSpace(ctx);
    const fromSummaries = await summariesReady(ctx);
    // A document of another space behaves like a missing one.
    if (!inSpace(await readDocHead(ctx, documentId, fromSummaries), spaceId)) return { status: "empty" };
    const rows = await ctx.db
      .query("graphEdges")
      .withIndex("by_source", (q) => q.eq("sourceId", documentId))
      .take(PER_TARGET_LIMIT);
    const first = rows[0];
    if (!first) return { status: "empty" };
    const { processKey, processLabel } = first;
    const r = docResolver(ctx, spaceId, fromSummaries);

    const twins = (await r.docsOfProcess(processKey)).filter((d) => d.documentId !== documentId);

    const callerRows = (
      await ctx.db
        .query("graphEdges")
        .withIndex("by_space_to", (q) => q.eq("spaceId", spaceId).eq("toKey", processKey))
        .take(PER_TARGET_LIMIT)
    ).filter((e) => CALL_RELS.has(e.rel) && e.processKey !== processKey);
    const calledBy: Array<LinkedDoc & { rel: GraphRel; elementNames: string[] }> = [];
    const seenCallers = new Set<string>();
    for (const e of callerRows) {
      const key = `${e.processKey}|${e.rel}`;
      if (seenCallers.has(key)) continue;
      seenCallers.add(key);
      const rep = await r.representative(e.processKey);
      if (rep) calledBy.push({ ...rep, rel: e.rel, elementNames: e.uses.map((u) => u.elementName) });
    }

    const edges: ConnectionEdge[] = [];
    for (const e of rows) {
      const resolved = e.toType === "process" ? await r.docsOfProcess(e.toKey) : [];
      const alsoUsedBy: LinkedDoc[] = [];
      if (SHAREABLE.has(e.toType)) {
        const others = await ctx.db
          .query("graphEdges")
          .withIndex("by_space_to", (q) => q.eq("spaceId", spaceId).eq("toKey", e.toKey))
          .take(PER_TARGET_LIMIT);
        const processes = [...new Set(others.filter((o) => o.processKey !== processKey).map((o) => o.processKey))];
        for (const p of processes) {
          const rep = await r.representative(p);
          if (rep) alsoUsedBy.push(rep);
        }
        alsoUsedBy.sort((a, b) => a.name.localeCompare(b.name));
      }
      edges.push({
        rel: e.rel,
        toKey: e.toKey,
        toType: e.toType,
        toLabel: e.toLabel,
        ...(e.group === undefined ? {} : { group: e.group }),
        uses: e.uses,
        ...(e.rel === "CALLS_HTTP" || e.rel === "CALLS_SFTP" ? { direction: directionOf(e) } : {}),
        resolved,
        alsoUsedBy,
      });
    }

    return { status: "ok", processKey, processLabel, twins, calledBy, edges };
  },
});

/** Archive-wide view: env groups, shared subprocesses, hosts and exposed endpoints with their impact. */
export const overview = query({
  args: {},
  handler: async (ctx): Promise<GraphOverview> => {
    const { spaceId } = await requireSpace(ctx);
    const all = await ctx.db
      .query("graphEdges")
      .withIndex("by_space_process", (q) => q.eq("spaceId", spaceId))
      .take(OVERVIEW_EDGE_LIMIT + 1);
    const truncated = all.length > OVERVIEW_EDGE_LIMIT;
    const rows = all.slice(0, OVERVIEW_EDGE_LIMIT);

    // One representative document per process: the newest.
    const fromSummaries = await summariesReady(ctx);
    const docs = new Map<Id<"documents">, DocHead>();
    for (const id of new Set(rows.map((e) => e.sourceId))) {
      const d = await readDocHead(ctx, id, fromSummaries);
      if (d && inSpace(d, spaceId)) docs.set(id, d);
    }
    const rep = new Map<string, LinkedDoc>();
    const repUpdated = new Map<string, number>();
    const docsByProcess = new Map<string, LinkedDoc[]>();
    for (const e of rows) {
      const d = docs.get(e.sourceId);
      if (!d) continue;
      const list = docsByProcess.get(e.processKey) ?? [];
      if (!list.some((x) => x.documentId === d._id)) list.push({ documentId: d._id, name: d.name });
      docsByProcess.set(e.processKey, list);
      if ((repUpdated.get(e.processKey) ?? -1) < d.updatedAt) {
        repUpdated.set(e.processKey, d.updatedAt);
        rep.set(e.processKey, { documentId: d._id, name: d.name });
      }
    }

    // Reverse call index: callee process → caller processes.
    const callers = new Map<string, Set<string>>();
    for (const e of rows) {
      if (!CALL_RELS.has(e.rel) || e.processKey === e.toKey) continue;
      const set = callers.get(e.toKey) ?? new Set<string>();
      set.add(e.processKey);
      callers.set(e.toKey, set);
    }

    function impact(key: string, label: string, targetRows: typeof rows, detailOf: (e: (typeof rows)[number]) => string[]): ImpactEntry {
      const directDetail = new Map<string, Set<string>>();
      for (const e of targetRows) {
        const set = directDetail.get(e.processKey) ?? new Set<string>();
        for (const d of detailOf(e)) set.add(d);
        directDetail.set(e.processKey, set);
      }
      const direct = [...directDetail.entries()]
        .map(([p, detail]) => {
          const d = rep.get(p);
          return d ? { ...d, detail: [...detail].sort() } : null;
        })
        .filter((x): x is LinkedDoc & { detail: string[] } => x !== null)
        .sort((a, b) => a.name.localeCompare(b.name));

      // BFS up the call graph from the directly affected processes (and the target itself for subprocesses).
      const seen = new Set<string>(directDetail.keys());
      const indirect: Array<LinkedDoc & { via: string }> = [];
      let frontier = [...directDetail.keys()];
      if (key.startsWith("process:")) seen.add(key);
      for (let depth = 0; depth < IMPACT_DEPTH && frontier.length > 0; depth++) {
        const next: string[] = [];
        for (const callee of frontier) {
          for (const caller of callers.get(callee) ?? []) {
            if (seen.has(caller)) continue;
            seen.add(caller);
            next.push(caller);
            const d = rep.get(caller);
            const via = rep.get(callee)?.name ?? callee;
            if (d) indirect.push({ ...d, via });
          }
        }
        frontier = next;
      }
      indirect.sort((a, b) => a.name.localeCompare(b.name));
      const resolved = key.startsWith("process:") ? (docsByProcess.get(key) ?? []) : [];
      return { key, label, direct, indirect, resolved };
    }

    function group(types: GraphRel[], detailOf: (e: (typeof rows)[number]) => string[]): ImpactEntry[] {
      const byKey = new Map<string, typeof rows>();
      for (const e of rows) {
        if (!types.includes(e.rel)) continue;
        const list = byKey.get(e.toKey) ?? [];
        list.push(e);
        byKey.set(e.toKey, list);
      }
      return [...byKey.entries()]
        .map(([key, list]) => {
          const label = mostCommon(list.map((e) => e.toLabel));
          const resolvedName = key.startsWith("process:") ? rep.get(key)?.name : undefined;
          return impact(key, resolvedName ?? label, list, detailOf);
        })
        .sort((a, b) => b.direct.length - a.direct.length || a.label.localeCompare(b.label));
    }

    const envVarsByProcessGroup = new Map<string, Set<string>>();
    for (const e of rows) {
      if (e.rel !== "USES_ENV" || !e.group) continue;
      const k = `${e.processKey}|${e.group}`;
      const set = envVarsByProcessGroup.get(k) ?? new Set<string>();
      set.add(e.toLabel);
      envVarsByProcessGroup.set(k, set);
    }

    return {
      totals: { documents: docs.size, processes: rep.size, edges: rows.length },
      envGroups: group(["USES_ENV_GROUP"], (e) => [...(envVarsByProcessGroup.get(`${e.processKey}|${e.group ?? ""}`) ?? [])]),
      subprocesses: group(["CALLS_SUBPROCESS", "ERROR_HANDLER"], (e) => e.uses.map((u) => u.elementName)),
      hosts: group(["CALLS_HTTP", "CALLS_SFTP"], (e) => e.uses.map((u) => u.elementName)).filter((x) =>
        x.key.startsWith("host:"),
      ),
      endpoints: group(["EXPOSES"], () => []),
      truncated,
    };
  },
});

function mostCommon(values: string[]): string {
  const counts = new Map<string, number>();
  for (const v of values) counts.set(v, (counts.get(v) ?? 0) + 1);
  let best = values[0] ?? "";
  for (const [v, c] of counts) if (c > (counts.get(best) ?? 0)) best = v;
  return best;
}

/** Rebuilds one document's edges from its stored export. No-op if the document is gone. */
export const replaceForDocument = internalMutation({
  args: { documentId: v.id("documents") },
  returns: v.null(),
  handler: async (ctx, { documentId }) => {
    const doc = await ctx.db.get(documentId);
    if (doc) await writeGraphForDocument(ctx, documentId, doc.bpmn);
    return null;
  },
});

/** Backfill: schedules a rebuild for every document (used after deploy and after `convex import`). Global, not per space. */
export const rebuildAll = internalMutation({
  args: {},
  returns: v.object({ scheduled: v.number() }),
  handler: async (ctx) => {
    let scheduled = 0;
    for await (const doc of ctx.db.query("documents")) {
      await ctx.scheduler.runAfter(scheduled * 200, internal.graph.replaceForDocument, { documentId: doc._id });
      scheduled++;
    }
    return { scheduled };
  },
});
