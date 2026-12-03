/**
 * T034 — Dependency graph contract (spec: viet/archive/SPEC-dependency-graph.md).
 *
 * The graph is a star per document: every edge starts at the document's own process node
 * (`process:<uniqueIdentifier>`) and points at a target node. Nodes are not stored; they are
 * derived from edges by key.
 */

export const GRAPH_RELS = [
  "TRIGGERED_BY",
  "EXPOSES",
  "USES_ENV",
  "USES_ENV_GROUP",
  "CALLS_SUBPROCESS",
  "ERROR_HANDLER",
  "CALLS_HTTP",
  "CALLS_SFTP",
] as const;
export type GraphRel = (typeof GRAPH_RELS)[number];

export const GRAPH_NODE_TYPES = ["trigger", "endpoint", "envVar", "envGroup", "process", "host", "dynamic"] as const;
export type GraphNodeType = (typeof GRAPH_NODE_TYPES)[number];

/** Where in the process an edge comes from. `detail` is a short display string (≤ 300 chars). */
export type GraphUse = {
  elementId: string;
  elementName: string;
  detail?: string;
};

/**
 * One edge from the document's process node.
 *
 * Keys (`toKey`), all built by the extractor:
 * - trigger:   `trigger:<kind>`  kind = lowercased selectedTypeId without "Trigger"
 *              (e.g. `trigger:schedule`, `trigger:manual`, `trigger:http`, `trigger:httpapi`, `trigger:servicebus`);
 *              toLabel = the selectedTypeId (e.g. "ScheduleTrigger"); detail = human summary
 *              ("Daily 00:10", "Daily 00:00, every 3", "POST /api/x").
 * - endpoint:  `ep:<METHOD> /<routeTemplate>` (method uppercased, "ANY" when missing; route lowercased,
 *              leading slash added, no trailing slash). EXPOSES edges only (HTTP / HttpApi triggers).
 * - envVar:    `env:<Group>.<Var>`   (case kept, as written after `#env.`); `group` = Group.
 * - envGroup:  `envg:<Group>`        `group` = Group.
 * - process:   `process:<guid>`      (lowercased GUID); toLabel = most common element name for that GUID in this export.
 * - host:      `host:<hostname>`     (lowercased literal host from an `http(s)://` URL).
 * - dynamic:   `dynamic:http` / `dynamic:sftp` when the target is only `#var` / `#result` / `#trigger` / unknown.
 *
 * CALLS_HTTP / CALLS_SFTP point at an envGroup (`envg:<Group>` of the first `#env` ref in the
 * URL/address), a host, or dynamic. detail = "<METHOD> <url expression>" / "<address expression>",
 * whitespace-collapsed, ≤ 300 chars. Never copy `options`, credentials or auth params.
 */
export type ExtractedEdge = {
  rel: GraphRel;
  toKey: string;
  toType: GraphNodeType;
  toLabel: string;
  /** Env group for envVar / envGroup targets and for HTTP/SFTP edges whose target is an env group. */
  group?: string;
  /** One entry per element that produced this edge (deduped by elementId, ≤ 50). */
  uses: GraphUse[];
};

export type GraphExtract =
  | {
      ok: true;
      process: {
        /** `process:<uniqueIdentifier lowercased>`; falls back to `process:name:<lowercased trimmed name>` when the export has no id. */
        key: string;
        /** Export `name` (trimmed); "" when missing. */
        label: string;
        isSubprocess: boolean;
      };
      /** One edge per (rel, toKey), sorted by rel order in GRAPH_RELS then toKey. */
      edges: ExtractedEdge[];
    }
  | { ok: false; reason: "not_json" | "no_elements" };

/** Max entries in `uses` per edge and max chars in `detail`. */
export const GRAPH_MAX_USES = 50;
export const GRAPH_MAX_DETAIL = 300;
