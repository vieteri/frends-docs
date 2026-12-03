/**
 * T043 — Process map: the drawn dependency map. The browser lays it out (dagre) and draws it (React Flow).
 *
 * Two shapes, both read from `graphEdges` (env group names from `graphSystems`):
 * - `map({ documentId })`: the document's process with its triggers, env groups, subprocesses, hosts,
 *   exposed endpoints and the processes that call it.
 * - `map({})`: the whole archive as one map: processes, env groups, subprocesses and hosts.
 *
 * Node ids are the graph keys (`process:<guid>`, `envg:<Group>`, `host:<name>`, `ep:<METHOD> /<route>`),
 * except triggers, which are per process (`<processKey>|<trigger key>`).
 *
 * Client spaces (round 17): both shapes are limited to the caller's current space, system names included.
 */
import { v } from "convex/values";
import { query, type QueryCtx } from "./_generated/server";
import type { Doc, Id } from "./_generated/dataModel";
import { readDocHead, type DocHead } from "./graph";
import { summariesReady } from "./lib/documentSummary";
import { inSpace, requireSpace, type SpaceScope } from "./lib/space";
import { combineDirections, directionOf, type Direction } from "./lib/graphDirection";
import type { GraphRel } from "./lib/graphTypes";

export type MapNodeKind = "process" | "subprocess" | "trigger" | "envGroup" | "host" | "endpoint";
export type MapNode = {
  id: string;
  kind: MapNodeKind;
  label: string;
  sublabel?: string;
  documentId?: Id<"documents">;
  focus?: boolean;
};
export type MapEdge = {
  id: string;
  source: string;
  target: string;
  rel: GraphRel;
  /**
   * Outbound calls (CALLS_HTTP / CALLS_SFTP) to the target: does the process read from it, write to it or both?
   * Edges are always drawn process → target; the browser flips the "reads" ones. Absent when the process
   * makes no outbound call to the target.
   */
  direction?: Direction;
};
export type ProcessMapData = { nodes: MapNode[]; edges: MapEdge[]; truncated: boolean };

/** Past these caps the map is cut (deterministically) and `truncated` is set. */
const MAX_NODES = 400;
const MAX_EDGES = 1200;
/** Bounded reads: edges per process or target, and edges of the whole archive. */
const PER_KEY_LIMIT = 500;
const ARCHIVE_EDGE_LIMIT = 8000;

/** Node order: the contract's kind order, so processes survive the cap first. */
const KIND_ORDER: readonly MapNodeKind[] = ["process", "subprocess", "trigger", "envGroup", "host", "endpoint"];
const CALL_RELS: ReadonlySet<GraphRel> = new Set(["CALLS_SUBPROCESS", "ERROR_HANDLER"]);
const HOST_RELS: ReadonlySet<GraphRel> = new Set(["CALLS_HTTP", "CALLS_SFTP"]);

/**
 * One edge per source→target pair; the higher rank wins. An HTTP/SFTP call says more about an env group
 * than a plain "uses" does; an error handler is a narrower role than a plain subprocess call.
 */
const REL_RANK: Record<GraphRel, number> = {
  TRIGGERED_BY: 0,
  EXPOSES: 0,
  USES_ENV: 0,
  USES_ENV_GROUP: 1,
  CALLS_SUBPROCESS: 2,
  ERROR_HANDLER: 3,
  CALLS_HTTP: 4,
  CALLS_SFTP: 4,
};

type Rep = { _id: Id<"documents">; name: string };

/** The newest document of a process in this space (twins share a process; one node is drawn for them). */
async function newestDocOf(ctx: QueryCtx, processKey: string, spaceId: SpaceScope, fromSummaries: boolean): Promise<Rep | null> {
  const rows = await ctx.db
    .query("graphEdges")
    .withIndex("by_space_process", (q) => q.eq("spaceId", spaceId).eq("processKey", processKey))
    .take(PER_KEY_LIMIT);
  const ids = [...new Set(rows.map((r) => r.sourceId))];
  const docs = await Promise.all(ids.map((id) => readDocHead(ctx, id, fromSummaries)));
  let best: DocHead | null = null;
  for (const d of docs) if (d && inSpace(d, spaceId) && (!best || d.updatedAt > best.updatedAt)) best = d;
  return best ? { _id: best._id, name: best.name } : null;
}

/** The confirmed name of an env group in this space, if one exists. Suggested names are not drawn. */
async function confirmedName(ctx: QueryCtx, group: string, spaceId: SpaceScope): Promise<string | null> {
  const rows = await ctx.db
    .query("graphSystems")
    .withIndex("by_space_group", (q) => q.eq("spaceId", spaceId).eq("group", group))
    .take(PER_KEY_LIMIT);
  let best: Doc<"graphSystems"> | null = null;
  for (const row of rows) {
    if (row.status === "confirmed" && (!best || row.updatedAt > best.updatedAt)) best = row;
  }
  return best?.name ?? null;
}

/** A process node: labelled with its representative document's name, else the export's name. */
function processNode(id: string, rep: Rep | null, fallback: string): MapNode {
  const label = rep?.name || fallback || id;
  return rep ? { id, kind: "process", label, documentId: rep._id } : { id, kind: "process", label };
}

/** Trigger labels are the Frends type without its suffix: "ScheduleTrigger" → "Schedule". */
function triggerName(toLabel: string): string {
  return toLabel.replace(/Trigger$/, "") || toLabel;
}

function compareNodes(a: MapNode, b: MapNode): number {
  if (a.focus !== b.focus) return a.focus ? -1 : 1;
  return (
    KIND_ORDER.indexOf(a.kind) - KIND_ORDER.indexOf(b.kind) ||
    a.label.localeCompare(b.label) ||
    (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)
  );
}

/** Collects nodes and one edge per pair, then applies the caps so every kept edge has both ends. */
class MapBuilder {
  private readonly nodes = new Map<string, MapNode>();
  private readonly edges = new Map<string, MapEdge>();
  /** Per edge id: the direction of all outbound calls to the target, whichever call wins the rel. */
  private readonly directions = new Map<string, Direction>();

  /** First node for an id wins; callers add the richest version first. */
  addNode(node: MapNode): void {
    if (!this.nodes.has(node.id)) this.nodes.set(node.id, node);
  }

  addEdge(source: string, target: string, rel: GraphRel, direction?: Direction): void {
    if (direction) this.noteDirection(source, target, direction);
    const id = `${source}>${target}`;
    const current = this.edges.get(id);
    if (current && REL_RANK[current.rel] >= REL_RANK[rel]) return;
    this.edges.set(id, { id, source, target, rel });
  }

  /** Joins the direction of one more outbound call to an edge that is (or will be) drawn. */
  noteDirection(source: string, target: string, direction: Direction): void {
    const id = `${source}>${target}`;
    this.directions.set(id, combineDirections(this.directions.get(id) ?? "unknown", direction));
  }

  /** Env group nodes carry their group as the label until the confirmed name of this space is looked up here. */
  async nameEnvGroups(ctx: QueryCtx, spaceId: SpaceScope): Promise<void> {
    const groups = [...this.nodes.values()].filter((n) => n.kind === "envGroup");
    const names = await Promise.all(groups.map((n) => confirmedName(ctx, n.label, spaceId)));
    groups.forEach((n, i) => {
      const name = names[i];
      if (name) this.nodes.set(n.id, { id: n.id, kind: "envGroup", label: name, sublabel: n.label });
    });
  }

  finish(truncated: boolean): ProcessMapData {
    let cut = truncated;
    let nodes = [...this.nodes.values()].sort(compareNodes);
    if (nodes.length > MAX_NODES) {
      nodes = nodes.slice(0, MAX_NODES);
      cut = true;
    }
    const kept = new Set(nodes.map((n) => n.id));
    let edges = [...this.edges.values()]
      .filter((e) => kept.has(e.source) && kept.has(e.target))
      .sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
      .map((e) => {
        const direction = this.directions.get(e.id);
        return direction ? { ...e, direction } : e;
      });
    if (edges.length > MAX_EDGES) {
      edges = edges.slice(0, MAX_EDGES);
      cut = true;
    }
    return { nodes, edges, truncated: cut };
  }
}

/** The map around one document's process. */
async function egoMap(ctx: QueryCtx, documentId: Id<"documents">, spaceId: SpaceScope, fromSummaries: boolean): Promise<ProcessMapData> {
  // A document of another space behaves like a missing one.
  if (!inSpace(await readDocHead(ctx, documentId, fromSummaries), spaceId)) return { nodes: [], edges: [], truncated: false };
  const read = await ctx.db
    .query("graphEdges")
    .withIndex("by_source", (q) => q.eq("sourceId", documentId))
    .take(MAX_EDGES + 1);
  const rows = read.slice(0, MAX_EDGES);
  const first = rows[0];
  if (!first) return { nodes: [], edges: [], truncated: false };

  const { processKey } = first;
  const repCache = new Map<string, Promise<Rep | null>>();
  const repOf = (key: string) => {
    let found = repCache.get(key);
    if (!found) {
      found = newestDocOf(ctx, key, spaceId, fromSummaries);
      repCache.set(key, found);
    }
    return found;
  };

  const b = new MapBuilder();
  const focus = await repOf(processKey);
  b.addNode({ ...processNode(processKey, focus, first.processLabel), focus: true });

  for (const e of rows) {
    if (e.rel === "TRIGGERED_BY" && e.toType === "trigger") {
      const id = `${processKey}|${e.toKey}`;
      b.addNode({ id, kind: "trigger", label: triggerName(e.toLabel) });
      b.addEdge(id, processKey, e.rel);
    } else if (e.rel === "EXPOSES" && e.toType === "endpoint") {
      b.addNode({ id: e.toKey, kind: "endpoint", label: e.toLabel });
      b.addEdge(e.toKey, processKey, e.rel);
    } else if (e.toType === "envGroup" && (e.rel === "USES_ENV_GROUP" || HOST_RELS.has(e.rel))) {
      b.addNode({ id: e.toKey, kind: "envGroup", label: e.toLabel });
      b.addEdge(processKey, e.toKey, e.rel, HOST_RELS.has(e.rel) ? directionOf(e) : undefined);
    } else if (e.toType === "host" && HOST_RELS.has(e.rel)) {
      b.addNode({ id: e.toKey, kind: "host", label: e.toLabel });
      b.addEdge(processKey, e.toKey, e.rel, directionOf(e));
    } else if (e.toType === "process" && CALL_RELS.has(e.rel) && e.toKey !== processKey) {
      const target = await repOf(e.toKey);
      b.addNode(target ? processNode(e.toKey, target, e.toLabel) : { id: e.toKey, kind: "subprocess", label: e.toLabel || e.toKey });
      b.addEdge(processKey, e.toKey, e.rel);
    }
    // USES_ENV (variable level), dynamic targets and anything else are not drawn.
  }

  // Processes that call this one: caller → this process.
  const callerRows = (
    await ctx.db
      .query("graphEdges")
      .withIndex("by_space_to", (q) => q.eq("spaceId", spaceId).eq("toKey", processKey))
      .take(PER_KEY_LIMIT)
  ).filter((e) => CALL_RELS.has(e.rel) && e.processKey !== processKey);
  for (const e of callerRows) {
    b.addNode(processNode(e.processKey, await repOf(e.processKey), e.processLabel));
    b.addEdge(e.processKey, processKey, e.rel);
  }

  await b.nameEnvGroups(ctx, spaceId);
  return b.finish(read.length > MAX_EDGES);
}

/** The whole archive (of this space) as one map. Archived subprocesses are the process nodes they resolve to. */
async function archiveMap(ctx: QueryCtx, spaceId: SpaceScope, fromSummaries: boolean): Promise<ProcessMapData> {
  const read = await ctx.db
    .query("graphEdges")
    .withIndex("by_space_process", (q) => q.eq("spaceId", spaceId))
    .take(ARCHIVE_EDGE_LIMIT + 1);
  const rows = read.slice(0, ARCHIVE_EDGE_LIMIT);

  const ids = [...new Set(rows.map((r) => r.sourceId))];
  const docs = new Map((await Promise.all(ids.map(async (id) => [id, await readDocHead(ctx, id, fromSummaries)] as const))));

  // Newest document per process, and the export's name as a fallback label.
  const rep = new Map<string, Rep>();
  const repUpdated = new Map<string, number>();
  const exportLabel = new Map<string, string>();
  for (const e of rows) {
    if (!exportLabel.has(e.processKey)) exportLabel.set(e.processKey, e.processLabel);
    const d = docs.get(e.sourceId);
    if (!d || !inSpace(d, spaceId)) continue;
    if ((repUpdated.get(e.processKey) ?? -Infinity) < d.updatedAt) {
      repUpdated.set(e.processKey, d.updatedAt);
      rep.set(e.processKey, { _id: d._id, name: d.name });
    }
  }

  const b = new MapBuilder();
  for (const [key, label] of exportLabel) b.addNode(processNode(key, rep.get(key) ?? null, label));

  for (const e of rows) {
    if (e.rel === "USES_ENV_GROUP" && e.toType === "envGroup") {
      b.addNode({ id: e.toKey, kind: "envGroup", label: e.toLabel });
      b.addEdge(e.processKey, e.toKey, e.rel);
    } else if (CALL_RELS.has(e.rel) && e.toType === "process" && e.toKey !== e.processKey) {
      // Archived targets are already process nodes; only unarchived ones are subprocesses.
      if (!exportLabel.has(e.toKey)) b.addNode({ id: e.toKey, kind: "subprocess", label: e.toLabel || e.toKey });
      b.addEdge(e.processKey, e.toKey, e.rel);
    } else if (HOST_RELS.has(e.rel) && e.toType === "host") {
      b.addNode({ id: e.toKey, kind: "host", label: e.toLabel });
      b.addEdge(e.processKey, e.toKey, e.rel, directionOf(e));
    } else if (HOST_RELS.has(e.rel) && e.toType === "envGroup") {
      // The archive draws an env group by USES_ENV_GROUP only; its calls add the direction, not a second edge.
      b.noteDirection(e.processKey, e.toKey, directionOf(e));
    }
  }

  await b.nameEnvGroups(ctx, spaceId);
  return b.finish(read.length > ARCHIVE_EDGE_LIMIT);
}

export const map = query({
  args: { documentId: v.optional(v.id("documents")) },
  handler: async (ctx, { documentId }): Promise<ProcessMapData> => {
    const { spaceId } = await requireSpace(ctx);
    const fromSummaries = await summariesReady(ctx);
    return documentId ? egoMap(ctx, documentId, spaceId, fromSummaries) : archiveMap(ctx, spaceId, fromSummaries);
  },
});
