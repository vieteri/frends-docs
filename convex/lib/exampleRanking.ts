/**
 * T047 — graph-aware example ranking for doc generation. Pure: no Convex or Node imports.
 *
 * Score per candidate document = 0.5 × BM25 + 0.5 × weighted Jaccard over graph targets, where
 * BM25 = 1 / (1 + rank) (rank 0-based, 0 when absent) and trigger targets weigh 0.5, the rest 1.
 * A document of the same process as the input (same processKey) is a twin and is never an example.
 */

/** One archived document as the ranker sees it. `targets` come from `graphTargets`. */
export type ArchiveProcess = { name: string; processKey: string | null; targets: string[] };

/** Only these rels describe similarity. ERROR_HANDLER and USES_ENV are too common or too fine. */
const SIMILARITY_RELS: ReadonlySet<string> = new Set([
  "USES_ENV_GROUP",
  "CALLS_SUBPROCESS",
  "CALLS_HTTP",
  "CALLS_SFTP",
  "TRIGGERED_BY",
]);
const TRIGGER_PREFIX = "trigger:";
const DYNAMIC_PREFIX = "dynamic:";
const TRIGGER_WEIGHT = 0.5;
const BM25_WEIGHT = 0.5;
const GRAPH_WEIGHT = 0.5;

/** Similarity keys of a document's graph edges, deduped, in first-seen order. Dynamic targets are dropped. */
export function graphTargets(edges: Array<{ rel: string; toKey: string }>): string[] {
  const keys = new Set<string>();
  for (const { rel, toKey } of edges) {
    if (!SIMILARITY_RELS.has(rel) || toKey.startsWith(DYNAMIC_PREFIX)) continue;
    keys.add(toKey);
  }
  return [...keys];
}

function weightOf(key: string): number {
  return key.startsWith(TRIGGER_PREFIX) ? TRIGGER_WEIGHT : 1;
}

/** Weight of the shared keys over the weight of all keys. 0 when both sides are empty (no NaN). */
export function weightedJaccard(a: string[], b: string[]): number {
  const setA = new Set(a);
  const setB = new Set(b);
  let shared = 0;
  let union = 0;
  for (const key of new Set([...setA, ...setB])) {
    const weight = weightOf(key);
    union += weight;
    if (setA.has(key) && setB.has(key)) shared += weight;
  }
  return union === 0 ? 0 : shared / union;
}

/**
 * Ranks example documents for the input. Candidates are the BM25 names plus every archived name;
 * the own document (case-insensitive) and twins (same processKey as the input) are excluded.
 * Returns the top `limit` names with a score above 0, best first. Ties: BM25 order, then name.
 */
export function rankExamples(args: {
  bm25Names: string[];
  inputKey: string | null;
  inputTargets: string[];
  archive: ArchiveProcess[];
  ownName: string;
  limit: number;
}): string[] {
  const { bm25Names, inputKey, inputTargets, archive, limit } = args;
  if (limit <= 0) return [];
  const own = args.ownName.trim().toLowerCase();

  const bm25Rank = new Map<string, number>();
  bm25Names.forEach((name, index) => {
    if (!bm25Rank.has(name)) bm25Rank.set(name, index);
  });
  const archived = new Map<string, ArchiveProcess>();
  const twins = new Set<string>();
  for (const doc of archive) {
    if (!archived.has(doc.name)) archived.set(doc.name, doc);
    if (inputKey !== null && doc.processKey === inputKey) twins.add(doc.name);
  }

  const ranked: Array<{ name: string; score: number; rank: number }> = [];
  for (const name of new Set([...bm25Rank.keys(), ...archived.keys()])) {
    if (name.toLowerCase() === own || twins.has(name)) continue;
    const rank = bm25Rank.get(name);
    const bm25 = rank === undefined ? 0 : 1 / (1 + rank);
    const doc = archived.get(name);
    const graph = doc === undefined ? 0 : weightedJaccard(inputTargets, doc.targets);
    const score = BM25_WEIGHT * bm25 + GRAPH_WEIGHT * graph;
    if (score > 0) ranked.push({ name, score, rank: rank ?? Infinity });
  }
  ranked.sort((a, b) => b.score - a.score || compareValues(a.rank, b.rank) || compareValues(a.name, b.name));
  return ranked.slice(0, limit).map((item) => item.name);
}

/**
 * Archive rows for `rankExamples`: each document's targets are the similarity keys of every edge
 * that shares its processKey (twins share edges by key). Documents without a processKey get none.
 */
export function archiveProcesses(context: {
  docs: Array<{ name: string; processKey: string | null }>;
  edges: Array<{ processKey: string; rel: string; toKey: string }>;
}): ArchiveProcess[] {
  const edgesByKey = new Map<string, Array<{ rel: string; toKey: string }>>();
  for (const edge of context.edges) {
    const list = edgesByKey.get(edge.processKey) ?? [];
    list.push(edge);
    edgesByKey.set(edge.processKey, list);
  }
  return context.docs.map((doc) => ({
    name: doc.name,
    processKey: doc.processKey,
    targets: doc.processKey === null ? [] : graphTargets(edgesByKey.get(doc.processKey) ?? []),
  }));
}

/**
 * Today's rule, kept only for the compare action: the first `limit` distinct BM25 names,
 * skipping the own document (case-insensitive).
 */
export function bm25ExampleNames(bm25Names: string[], ownName: string, limit: number): string[] {
  const own = ownName.trim().toLowerCase();
  const names: string[] = [];
  for (const name of bm25Names) {
    if (names.length >= limit) break;
    if (names.includes(name) || name.toLowerCase() === own) continue;
    names.push(name);
  }
  return names;
}

/**
 * How well a chosen example list fits the input: the mean weighted Jaccard of the input's targets
 * against each example's targets (0 for an empty list), and whether any example is a twin.
 */
export function exampleFit(args: {
  inputKey: string | null;
  inputTargets: string[];
  names: string[];
  archive: ArchiveProcess[];
}): { jaccard: number; hasTwin: boolean } {
  const { inputKey, inputTargets, names, archive } = args;
  const byName = new Map<string, ArchiveProcess>();
  for (const doc of archive) {
    if (!byName.has(doc.name)) byName.set(doc.name, doc);
  }
  if (names.length === 0) return { jaccard: 0, hasTwin: false };
  let total = 0;
  let hasTwin = false;
  for (const name of names) {
    const doc = byName.get(name);
    if (doc === undefined) continue;
    total += weightedJaccard(inputTargets, doc.targets);
    if (inputKey !== null && doc.processKey === inputKey) hasTwin = true;
  }
  return { jaccard: total / names.length, hasTwin };
}

function compareValues<T extends number | string>(a: T, b: T): number {
  if (a === b) return 0;
  return a < b ? -1 : 1;
}
