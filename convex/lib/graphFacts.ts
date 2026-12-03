/**
 * T044 — Graph facts for Ask (spec viet/archive/SPEC-best-rag.md). Pure: finds the graph entities a
 * question is about (documents, environment groups / systems, shared subprocesses, hosts)
 * and renders what the dependency graph knows about them as plain text Claude can cite.
 */
import { mentionedDocs } from "./evalScore";

export type FactEdge = {
  processKey: string;
  rel: string;
  toKey: string;
  toLabel: string;
  group?: string | undefined;
  elementNames: string[];
  /** CALLS_HTTP / CALLS_SFTP only (T048). */
  direction?: "reads" | "writes" | "both" | "unknown" | undefined;
};
export type FactDoc = { name: string; processKey: string | null; updatedAt: number };
export type FactSystem = { group: string; name: string; status: "suggested" | "confirmed" };

export type Entity =
  | { type: "process"; key: string; label: string }
  | { type: "envGroup"; key: string; label: string }
  | { type: "subprocess"; key: string; label: string }
  | { type: "host"; key: string; label: string };

export type GraphIndex = {
  docs: FactDoc[];
  edges: FactEdge[];
  systems: Map<string, FactSystem>;
  /** processKey → document names, newest first */
  docsOf: Map<string, string[]>;
  groups: string[];
  subprocesses: Array<{ key: string; label: string }>;
  hosts: Array<{ key: string; label: string }>;
};

const MAX_ENTITIES = 6;
const MAX_LIST = 30;

export function buildIndex(docs: FactDoc[], edges: FactEdge[], systems: FactSystem[]): GraphIndex {
  const docsOf = new Map<string, FactDoc[]>();
  for (const d of docs) {
    if (!d.processKey) continue;
    docsOf.set(d.processKey, [...(docsOf.get(d.processKey) ?? []), d]);
  }
  const names = new Map([...docsOf].map(([k, ds]) => [k, ds.sort((a, b) => b.updatedAt - a.updatedAt).map((d) => d.name)]));
  const groups = [...new Set(edges.filter((e) => e.rel === "USES_ENV_GROUP").map((e) => e.toLabel))].sort();
  const subLabels = new Map<string, string[]>();
  const hosts = new Map<string, string>();
  for (const e of edges) {
    if (e.rel === "CALLS_SUBPROCESS" || e.rel === "ERROR_HANDLER") subLabels.set(e.toKey, [...(subLabels.get(e.toKey) ?? []), e.toLabel]);
    if ((e.rel === "CALLS_HTTP" || e.rel === "CALLS_SFTP") && e.toKey.startsWith("host:")) hosts.set(e.toKey, e.toLabel);
  }
  return {
    docs,
    edges,
    systems: new Map(systems.map((s) => [s.group, s])),
    docsOf: names,
    groups,
    subprocesses: [...subLabels].map(([key, labels]) => ({ key, label: names.get(key)?.[0] ?? mostCommon(labels) })),
    hosts: [...hosts].map(([key, label]) => ({ key, label })),
  };
}

function norm(s: string): string {
  return s.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "");
}

function words(s: string): string[] {
  return (s.toLowerCase().match(/[\p{L}\p{N}_]+/gu) ?? []).filter((w) => w.length >= 3);
}

/** Entities the question names or clearly points at, most specific first, at most 6. */
export function findEntities(question: string, index: GraphIndex): Entity[] {
  const out: Entity[] = [];
  const seen = new Set<string>();
  const add = (e: Entity) => {
    if (seen.has(e.key) || out.length >= MAX_ENTITIES) return;
    seen.add(e.key);
    out.push(e);
  };
  const q = question.toLowerCase();
  const qWords = words(question);

  // Documents named in full or by integration id.
  const allNames = index.docs.map((d) => d.name);
  for (const name of mentionedDocs(question, allNames)) {
    const doc = index.docs.find((d) => d.name === name);
    if (doc?.processKey) add({ type: "process", key: doc.processKey, label: index.docsOf.get(doc.processKey)?.[0] ?? name });
  }

  // Subprocess labels written out (quoted or not).
  for (const s of index.subprocesses) {
    if (s.label.length >= 6 && q.includes(s.label.toLowerCase())) add({ type: "subprocess", key: s.key, label: s.label });
  }

  // Environment groups: the group name, a word that starts it ("planner" → PlannerAPI), or a confirmed system name.
  for (const g of index.groups) {
    const ng = norm(g);
    const system = index.systems.get(g);
    const byName = new RegExp(`(^|[^\\p{L}\\p{N}_])${escape(g.toLowerCase())}([^\\p{L}\\p{N}_]|$)`, "u").test(q);
    const byPrefix = qWords.some((w) => {
      const nw = norm(w);
      if (nw.length < 4 || ng.length < 4) return false;
      // A prefix either way ("d365" ⊂ "d365ään"), or a long shared stem for inflected words ("plannerin" ~ "plannerapi").
      return ng.startsWith(nw) || nw.startsWith(ng) || commonPrefix(nw, ng) >= 6;
    });
    const bySystem = system?.status === "confirmed" && system.name.length >= 3 && q.includes(system.name.toLowerCase());
    if (byName || byPrefix || bySystem) add({ type: "envGroup", key: `envg:${g}`, label: g });
  }

  for (const h of index.hosts) if (q.includes(h.label.toLowerCase())) add({ type: "host", key: h.key, label: h.label });
  return out;
}

function commonPrefix(a: string, b: string): number {
  let i = 0;
  while (i < a.length && i < b.length && a[i] === b[i]) i++;
  return i;
}

function escape(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function processName(index: GraphIndex, processKey: string): string {
  const names = index.docsOf.get(processKey) ?? [];
  if (names.length === 0) return processKey;
  return names.length === 1 ? names[0]! : `${names[0]} (also documented as ${names.slice(1).join(", ")})`;
}

function systemSuffix(index: GraphIndex, group: string): string {
  const s = index.systems.get(group);
  if (!s || s.status !== "confirmed") return "";
  return s.name ? ` (system: ${s.name})` : " (process-specific settings)";
}

/** Plain-text facts for the entities; "" when there are none. */
export function renderFacts(entities: Entity[], index: GraphIndex): string {
  const blocks: string[] = [];
  for (const e of entities) {
    if (e.type === "envGroup") {
      const group = e.label;
      const users = new Map<string, string[]>();
      for (const edge of index.edges) {
        if (edge.rel === "USES_ENV" && edge.group === group) {
          users.set(edge.processKey, [...(users.get(edge.processKey) ?? []), edge.toLabel.slice(group.length + 1)]);
        }
      }
      const lines = [...users]
        .map(([p, vars]) => `- ${processName(index, p)} — variables: ${[...new Set(vars)].sort().join(", ")}`)
        .sort()
        .slice(0, MAX_LIST);
      blocks.push(`Environment group ${group}${systemSuffix(index, group)} is used by ${users.size} integration(s):\n${lines.join("\n")}`);
    } else if (e.type === "subprocess") {
      const callers = callersOf(index, e.key);
      const archived = index.docsOf.get(e.key);
      blocks.push(
        `Subprocess "${e.label}"${archived ? ` (documented as ${archived[0]})` : " (not in the archive)"} is called by ${callers.length} integration(s):\n` +
          callers.slice(0, MAX_LIST).map((c) => `- ${c}`).join("\n"),
      );
    } else if (e.type === "host") {
      const users = [...new Set(index.edges.filter((x) => x.toKey === e.key).map((x) => x.processKey))].map((p) => processName(index, p)).sort();
      blocks.push(`External host ${e.label} is called by ${users.length} integration(s):\n${users.slice(0, MAX_LIST).map((u) => `- ${u}`).join("\n")}`);
    } else {
      blocks.push(processFacts(index, e.key));
    }
  }
  return blocks.join("\n\n");
}

function callersOf(index: GraphIndex, key: string): string[] {
  const callers = new Set(
    index.edges.filter((x) => (x.rel === "CALLS_SUBPROCESS" || x.rel === "ERROR_HANDLER") && x.toKey === key && x.processKey !== key).map((x) => x.processKey),
  );
  return [...callers].map((p) => processName(index, p)).sort();
}

function processFacts(index: GraphIndex, key: string): string {
  const mine = index.edges.filter((e) => e.processKey === key);
  const list = (rel: string, f: (e: FactEdge) => string) => [...new Set(mine.filter((e) => e.rel === rel).map(f))];
  const triggers = list("TRIGGERED_BY", (e) => e.toLabel.replace(/Trigger$/, ""));
  const exposes = list("EXPOSES", (e) => e.toLabel);
  const groups = list("USES_ENV_GROUP", (e) => `${e.toLabel}${systemSuffix(index, e.toLabel)}`);
  const subs = [...new Set(mine.filter((e) => e.rel === "CALLS_SUBPROCESS").map((e) => index.docsOf.get(e.toKey)?.[0] ?? e.toLabel))];
  const calls = mine.filter((e) => e.rel === "CALLS_HTTP" || e.rel === "CALLS_SFTP");
  const target = (e: FactEdge) => `${e.rel === "CALLS_SFTP" ? "SFTP" : "HTTP"} → ${e.toKey.startsWith("dynamic:") ? "target set at run time" : e.toLabel}`;
  const byDirection = (d: FactEdge["direction"]) => [...new Set(calls.filter((e) => e.direction === d).map(target))];
  const reads = byDirection("reads");
  const writes = byDirection("writes");
  const both = byDirection("both");
  const other = [...new Set(calls.filter((e) => !e.direction || e.direction === "unknown").map(target))];
  const directed = reads.length + writes.length + both.length > 0;
  const callers = callersOf(index, key);
  const lines = [
    `Integration ${processName(index, key)}:`,
    triggers.length ? `- started by: ${triggers.join(", ")}` : null,
    exposes.length ? `- exposes: ${exposes.join(", ")}` : null,
    groups.length ? `- environment groups: ${groups.join(", ")}` : null,
    subs.length ? `- calls subprocesses: ${subs.join(", ")}` : null,
    reads.length ? `- reads from: ${reads.join(", ")}` : null,
    writes.length ? `- writes to: ${writes.join(", ")}` : null,
    both.length ? `- reads and writes: ${both.join(", ")}` : null,
    other.length ? `- ${directed ? "other outbound calls" : "outbound calls"}: ${other.join(", ")}` : null,
    callers.length ? `- called by: ${callers.join(", ")}` : null,
  ].filter(Boolean);
  return lines.join("\n");
}

function mostCommon(values: string[]): string {
  const counts = new Map<string, number>();
  for (const v of values) counts.set(v, (counts.get(v) ?? 0) + 1);
  let best = values[0] ?? "";
  for (const [v, c] of counts) if (c > (counts.get(best) ?? 0)) best = v;
  return best;
}
