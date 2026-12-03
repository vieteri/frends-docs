# Knowledge graph / GraphRAG for Frends docs on Convex

Researched 2026-12-01 against primary sources (papers, official docs, npm registry, this repo's code). Every external claim carries its URL. Quotes from web pages were read through a summarising fetcher, so they are paraphrases with the source linked rather than guaranteed verbatim text. Numbers marked **(derived)** are my own arithmetic or judgment from cited limits. They are not taken from a source.

Grounding in this repo:
- `convex/schema.ts`: `documents.bpmn` holds the raw Frends process export, `chunks` has `search_text`, `specs` is per user.
- `convex/indexing.ts`: chunks are deleted and re-inserted on every save, with one Claude call per 20 chunks.
- `convex/retrieval.ts`: BM25 full-text search. Shared and own-spec results are interleaved.
- `convex/ask.ts`: keyword call, then search, then a cited answer with one document block per chunk.
- `convex/lib/claude.ts`: budget guard, 10 calls/min/user, closed `UsageKind` union.
- `convex/lib/frendsPrompt.ts`: `extractEnvVariables` already parses `#env.X.Y` from `elementParameters`.
- `convex/lib/frendsPrompt.fixture.json`: a test fixture, not a real export.

---

## 0. Recommendation in one screen

1. Build a **deterministic dependency graph first, with no LLM**. Most of the value for Frends (impact analysis, "who calls endpoint X", env-var usage, subprocess chains) is already explicit in the process export JSON (`elementParameters`) and in OpenAPI specs. It costs $0 per document and contains no hallucinated edges.
2. Store it in **two plain Convex tables, `graphNodes` and `graphEdges`**. Use canonical string keys, add `visibility` like `chunks`, and record per-source provenance. Edges are replaced per source document in the same way chunks are.
3. Run traversal as **one bounded `internalQuery` BFS over the shared graph** (depth ≤ 4, ≤ 500 visited nodes, ≤ 10,000 edges read), then join the caller's private spec data once at the end. That keeps it inside Convex's 4,096 index ranges, 32,000 scanned documents, 16 MiB and 1 s limits, and gives one consistent snapshot. Use actions only for whole-graph jobs.
4. Make **Ask graph-aware without an extra Claude call**. Give Ask its own variant of the keyword call (`extractQueryPlan`) whose structured output adds `route` (`text | graph | both`) and `entities[]`. Generation keeps the existing `extractQueryKeywords`. Graph facts become one extra cited document block next to the BM25 chunks.
5. Use **Claude (Haiku 5.5, structured outputs) only for what the export does not state**: business data entities ("tilaus/order"), real system names behind env groups (`#env.ERP` → "SAP ECC"), aliases, and edges in prose-only docs. Estimated cost is about $0.001–0.003 per document **(derived)**.
6. **Skip Microsoft-style community reports / global search for now.** They were designed and evaluated for corpora of about 1M tokens ([arXiv 2404.16130](https://arxiv.org/abs/2404.16130)). Indexing is described as expensive ([microsoft/graphrag](https://github.com/microsoft/graphrag)). This corpus is unmeasured and probably far smaller. "Global" Frends questions are better answered with deterministic aggregates over the graph.
7. A **graph database (Neo4j/Memgraph) is not worth it** below roughly 100k edges with depth ≤ 4 interactive traversals **(derived)**. That is likely an order of magnitude beyond a typical Frends estate.
8. For visualization, use **React Flow (`@xyflow/react` 13, MIT) with dagre layout** for per-process and impact views. Cytoscape.js (MIT) is the option only if a whole-landscape view with graph algorithms is needed.
9. **Phase 0 must validate real exports.** The fixture's field names (e.g. trigger `Path`) differ from Frends docs (`URL`), and imported docs may have `bpmn: ""`.

---

## 1. What a knowledge graph / GraphRAG adds over chunk retrieval

### 1.1 Microsoft GraphRAG

- **Problem it targets.** Plain RAG fails on *global* questions about a whole corpus ("what are the main themes?"), which are query-focused summarisation rather than retrieval. GraphRAG builds an entity knowledge graph with an LLM, pre-generates summaries for communities of closely related entities, and at query time map-reduces partial answers from those summaries ([arXiv 2404.16130](https://arxiv.org/abs/2404.16130)).
- **Indexing pipeline** ([default dataflow](https://microsoft.github.io/graphrag/index/default_dataflow/)):
  1. Chunk into TextUnits (default 1,200 tokens).
  2. LLM-extract entities (title, type, description) and relationships (source, target, description) per chunk.
  3. Merge entities with the **same title and type**, and relationships with the same source and target, by concatenating their descriptions. An LLM then summarises each list. No fuzzier entity resolution is described.
  4. Claim extraction is optional and **off by default**.
  5. Hierarchical **Leiden** community detection.
  6. One LLM-written report per community.
  7. Embeddings of entity descriptions, text units and reports.
- **Query modes** ([overview](https://microsoft.github.io/graphrag/)):
  - **Local search** finds entities related to the query (via entity-description embeddings), fans out to neighbours, relationships, covariates, community reports and source text units, then ranks and filters to fit one context window ([local search](https://microsoft.github.io/graphrag/query/local_search/)).
  - **Global search** map-reduces over community reports at a chosen hierarchy level. Each map output carries importance-rated points. Lower levels give more thorough answers but cost more time and LLM calls ([global search](https://microsoft.github.io/graphrag/query/global_search/)).
  - **DRIFT** first compares the query with the top-K community reports to produce a primer answer and follow-up questions, then refines those with local search. The output is a ranked hierarchy of questions and answers ([DRIFT](https://microsoft.github.io/graphrag/query/drift_search/)).
  - **Basic search** is plain top-k vector RAG.
- **Reported results** ([paper HTML v2](https://arxiv.org/html/2404.16130v2), §5.1, Table 2):
  - Win rates against vector RAG were 72–83% on comprehensiveness and 62–82% on diversity.
  - Vector RAG gave the **most direct** answers in every comparison.
  - Root-level community summaries used 9x–43x fewer tokens per query than summarising the source text.
- **Reported costs and failure modes:**
  - The README warns that indexing "can be an expensive operation" and strongly recommends prompt tuning. Minor version bumps require `graphrag init --force`, which overwrites your prompts and config. The project says it is largely in maintenance mode ([microsoft/graphrag](https://github.com/microsoft/graphrag)).
  - Indexing the ~1M-token podcast corpus took 281 minutes on gpt-4-turbo (§4.1.3).
  - Smaller chunks roughly doubled entity recall (600 vs 2,400 tokens) but cost more calls. "Gleaning" passes compensate (App. A.2).
  - The evaluation covered only two ~1M-token corpora. Fabrication was not measured (§6.1).
  - Answers are less direct than plain RAG (§5.1).
- **LazyGraphRAG** (Microsoft Research, 2024-11-25):
  - It builds the index with NLP noun-phrase extraction and co-occurrence graph statistics, with **no LLM at index time**. Its indexing cost equals vector RAG, which is 0.1% of full GraphRAG.
  - It claims GraphRAG-global-level quality at more than 700x lower query cost.
  - It also says a full entity/community index "has use value beyond question answering" ([MSR blog](https://www.microsoft.com/en-us/research/blog/lazygraphrag-setting-a-new-standard-for-quality-and-cost/)).
  - Relevance here: cheap, structural indexing plus LLM work at query time is a validated pattern.

### 1.2 LightRAG

- **How it works** ([arXiv 2410.05779](https://arxiv.org/abs/2410.05779); [HTML v3](https://arxiv.org/html/2410.05779v3)):
  - An LLM extracts entities and relations per chunk, profiles each into a key/value pair (entity name is the key), and deduplicates identical entities and relations.
  - **Dual-level retrieval**: the LLM extracts *low-level* keywords from the query, which are matched to entities, and *high-level* keywords, which are matched to relations/themes. Results are expanded with one-hop neighbours.
- **Incremental update**: new documents are extracted the same way and **unioned** into the existing node and edge sets, with no community rebuild (§3.1).
- **Cost against GraphRAG on the Legal set** (§4.5):
  - GraphRAG global retrieval used about 610 communities × 1,000 tokens (≈ 610k tokens) and hundreds of calls. LightRAG used fewer than 100 tokens for keywords and one call.
  - A GraphRAG incremental update re-generates reports (≈ 1,399 × 2 × 5,000 tokens). LightRAG pays only extraction on the new text.
- **Results**: overall win rate against NaiveRAG was 60–85%. Against GraphRAG it was about 50–55%, roughly parity (Table 1, judged by GPT-4o-mini). The paper has no limitations section.
- **Repository** ([HKUDS/LightRAG](https://github.com/HKUDS/LightRAG)):
  - MIT licence. Default storage is in-memory (for testing only). Production storage options are PostgreSQL, MongoDB, OpenSearch, Neo4j and Memgraph.
  - It **requires an embedding model**, fixed before indexing.
  - It recommends a non-thinking model for extraction. Document deletion regenerates the affected parts of the knowledge graph from the extraction cache.
- **Relevance here**: LightRAG's keyword-to-entity matching maps cleanly onto this app, which already has Claude extract query keywords. That match is lexical against node names and aliases rather than by vector. Its union-style incremental update matches Convex's per-source replace pattern.

### 1.3 Anthropic guidance relevant to retrieval

- **Contextual Retrieval** ([anthropic.com](https://www.anthropic.com/news/contextual-retrieval)):
  - Before embedding and before building the **BM25** index, prepend 50–100 tokens of chunk-specific context to each chunk. The context is generated by Claude from the whole document plus the chunk.
  - Reported top-20 retrieval failure fell 35% with contextual embeddings and 49% with contextual embeddings plus contextual BM25. With reranking it fell 67% (5.7% → 1.9%).
  - One-time cost was $1.02 per M document tokens with prompt caching, assuming 800-token chunks, 8K-token documents and 100 tokens of context per chunk. The contextualiser prompt in the post was run on Claude 3 Haiku.
  - For knowledge bases **under 200k tokens**, the post suggests putting the whole corpus in the prompt instead of using RAG.
  - Relevance: this app has no embeddings, but the BM25 half applies directly. Today only the first chunk gets the document description (`withDescription` in `convex/indexing.ts`).
- **Structured outputs** ([docs](https://platform.claude.com/docs/en/build-with-claude/structured-outputs)):
  - `output_config.format` with `json_schema` uses constrained decoding, so responses are always schema-valid. `claude-haiku-5-5` is supported.
  - Limits: no recursive schemas, no numeric or string-length constraints, `additionalProperties` must be `false`, and `minItems` only 0 or 1.
  - `zodOutputFormat()` strips unsupported constraints and the SDK validates them client-side. The repo already uses it.
  - Use `z.object()` not `z.record()`: a record field can only come back as `{}`.
- **Haiku 5.5** ([models](https://platform.claude.com/docs/en/about-claude/models/overview), [pricing](https://platform.claude.com/docs/en/about-claude/pricing)):
  - 1M context window, 128K max output, adaptive thinking (default effort `medium`).
  - Prompts ≤ 100K tokens cost $0.10/MTok in, $0.50/MTok out, $0.01/MTok cache reads and $0.125/MTok 5-minute cache writes. A prompt **over 100K pays 5×** for the whole request.
  - The Batch API halves prices to $0.05/$0.25 ([batch](https://platform.claude.com/docs/en/build-with-claude/batch-processing)). Batches accept up to 100,000 requests and most finish within 1 hour, max 24 h. Caching inside batches is best-effort.
  - The minimum cacheable prompt is 512 tokens, with up to 4 breakpoints ([prompt caching](https://platform.claude.com/docs/en/build-with-claude/prompt-caching)).

### 1.4 What this means for Frends docs

| Question type | Chunk BM25 today | Graph helps? |
|---|---|---|
| "Mitä prosessi X tekee?" (describe one process) | Good: the answer is in one doc | No |
| "Mitkä prosessit käyttävät `#env.CRM.ApiKey`?" (enumerate all X) | Poor: top-8 chunks cap recall, and BM25 ranks rather than enumerates | **Yes**: exact, complete list |
| "Mikä hajoaa jos SAP muuttuu?" (multi-hop impact) | Poor: needs joins across docs | **Yes**: traversal |
| "Mitkä prosessit kutsuvat `POST /api/v2/orders`?" | Partial | **Yes**: an edge plus a key join to spec operations |
| "Mitä teemoja integraatioissa on?" (global) | Poor | GraphRAG global search, or cheaper deterministic aggregates (§3.7) |

Text RAG ranks. A graph **enumerates and joins**. The Frends questions with the most value are enumeration and join questions over facts that are already structured in the export.

---

## 2. Entity / relation schema for Frends integrations

### 2.1 What the inputs actually contain

- **Process export** (`documents.bpmn`, JSON text):
  - `name`, `description`, `bpmn` (XML) and `elementParameters[]`.
  - Each element has `id`, `type` (Start/Task/Expression/Decision/CallActivity/End), `name`, `selectedTypeId` (e.g. `HttpTrigger`, `Frends.Sql.ExecuteQuery`, `Frends.HTTP.HttpRequest`, `Frends.Process.CallProcess`, `Frends.Email.SendEmail`), `parameters{}` and `promoteResultAs`.
  - Source: `convex/lib/frendsPrompt.fixture.json`. **Fixture only; the public Frends docs don't publish the export schema.**
- **Frends semantics** (official docs):
  - `#env.VarGroup.VariableName` references centrally managed per-environment config. Bracket access `#env.Group["Var"]` is **not visible** even in Frends' own Environment Variable view ([reference values](https://docs.frends.com/reference/process-development/reference-values)).
  - Other references are `#var`, `#trigger`, `#result[Shape]` and `#process` (same page).
  - **Call Subprocess** runs a named subprocess and can be a remote call to another Agent Group ([search summary of docs.frends.com call-subprocess](https://docs.frends.com/reference/shapes/activity-shapes/call-subprocess)).
  - An **HTTP Trigger** has a method (default ANY), a URL path relative to the Agent Group base URL (with `{param}` and `{*catchAll}`), protocols, authorization, and a Public/API Gateway flag ([HTTP trigger](https://docs.frends.com/reference/triggers/http-trigger)).
  - An **API Trigger** is bound to an operation of an OpenAPI spec in API Management. Method and URL are read-only and come from the spec, so it is a first-class process-to-OpenAPI-operation link ([API trigger](https://docs.frends.com/reference/triggers/api-trigger)).
  - Other trigger types include Manual, Schedule, File, Queue, Service Bus, RabbitMQ, AMQP and others, and the set varies by Frends version ([search summary; docs.frends.com triggers collection](https://docs.frends.com/en/collections/4242926-building-processes-triggers)).
- **OpenAPI spec** (`specs.fullSpec`): `info.title/version`, `servers`, `paths.{path}.{method}` with `operationId`, `tags`, `parameters`, `requestBody`, `responses`, and `components.schemas` with `$ref`. `chunkOpenApi` already emits one chunk per operation.
- **Markdown doc** (`documents.document`): Claude-generated Finnish prose. It includes a machine-generated "2.4 Ympäristömuuttujat" table appended by `postProcessDocument`, which is a second deterministic env-var source when `bpmn` is empty.
- **Teams/owners**: there is **no source data** beyond `documents.updatedBy` (an app user id). An owner/team model needs a manual field or UI. Don't invent an extractor.

### 2.2 Node types (canonical key → example)

| Type | Canonical key | Example from the fixture | Source |
|---|---|---|---|
| `process` | `process:<lower(name)>` | `process:tilausten siirto erp-järjestelmästä crm-järjestelmään` | `documents.name` / export `name` |
| `trigger` | `trigger:<processKey>#<elementId>` | HTTP POST `/orders/sync` | export Start element |
| `endpoint` (exposed by a trigger) | `ep:<METHOD> <normalizedPath>` | `ep:POST /orders/sync` | HttpTrigger/ApiTrigger params |
| `endpoint` (called by a task; same key space, so one node per endpoint) | `ep:<METHOD> <normalizedPath>` | `ep:POST /api/v2/orders` | `Frends.HTTP.*` task `Url` + `Method` |
| `apiOperation` | `op:<specId>:<METHOD> <normalizedPath>` (per spec, private), with `props.method` and `props.path` | spec `POST /api/v2/orders` | OpenAPI `paths` |
| `api` | `api:<lower(info.title)>` | — | OpenAPI `info` |
| `schema` | `schema:<api>/<name>` | `Order` | `components.schemas` |
| `envGroup` | `envg:<Group>` | `envg:CRM`, `envg:ERP` | `#env.Group.*` |
| `envVar` | `env:<Group>.<Var>` | `env:CRM.ApiKey` | `#env.Group.Var` |
| `system` | `sys:<lower(name)>` | `sys:sap ecc` (named by Claude or a human) | Claude / manual |
| `dbTable` | `tbl:<envGroupOfConn>/<lower(table)>` | `tbl:erp/orders` | SQL text in `Frends.Sql.*` `Query` |
| `taskType` | `task:<selectedTypeId>` | `task:Frends.Sql.ExecuteQuery` | `selectedTypeId` |
| `dataEntity` | `ent:<fi-base-form>` with EN alias | `ent:tilaus` (alias `order`) | Claude |
| `queue` / `file` | `q:<name>` / `dir:<path>` | — | Queue/File trigger params, AMQP/SB tasks (**field names unverified**) |
| `team` | `team:<name>` | — | manual only |

Rules:
- Keys are normalised (lowercase, trimmed, whitespace collapsed) and the `type:` prefix makes them unique across types.
- `normalizedPath` lowercases the path, strips query and host, and replaces `{anything}` with `{}`.
- Host and env prefixes are split off: `https://#env.CRM.Host/api/v2/orders` → host env `CRM.Host`, path `/api/v2/orders`.

### 2.3 Edge types

| Edge (from → to) | Meaning | Deterministic? |
|---|---|---|
| `process -TRIGGERED_BY→ trigger` | start event | **Yes**: element `type: "Start"` + `selectedTypeId` |
| `trigger -EXPOSES→ endpoint` | HTTP/API trigger path | **Yes**: params `Method`/`Path` (fixture) or `URL` (docs). Validate on real exports |
| `process -USES_ENV→ envVar` (+ `elementId`, `paramPath`) | env reference | **Yes**: the existing regex `#env\.\w+\.\w+` in `frendsPrompt.ts`. Misses bracket access and, because the regex has no `u` flag, any non-ASCII letters (ä/ö) |
| `envVar -IN_GROUP→ envGroup` | grouping | **Yes** |
| `process -CALLS_PROCESS→ process` | Call Subprocess | **Yes**: `Frends.Process.CallProcess` / `CallActivity` `ProcessName`, joined to `documents.name` |
| `process -CALLS_ENDPOINT→ endpoint` (+ host env) | outbound HTTP | **Yes**: HTTP task `Method` + `Url` |
| `endpoint ≈ apiOperation` | endpoint implemented/documented by spec | **Joined at query time, never stored.** Load the caller's own `apiOperation` nodes via `by_type` (`visibility = userId`, `type = "apiOperation"`, `.take(2000)`) and match in JS on the same method plus path equality or path-suffix (spec `servers` base paths vary). Heuristic, so expose a confidence value. Two specs, or two versions of one spec, with the same method and path give two matches, which is why `specId` is in the `op:` key |
| `process -READS/WRITES→ dbTable` (+ conn env group) | SQL access | **Mostly**: a regex over `FROM/JOIN` (read) and `INSERT INTO/UPDATE/DELETE FROM/MERGE` (write). Dynamic SQL and stored procedures need Claude or stay unknown |
| `process -USES_TASK→ taskType` | connector usage | **Yes** |
| `process -SENDS_EMAIL/PUBLISHES→ …` | notifications/queues | Partly (by `selectedTypeId`) |
| `envGroup -REPRESENTS→ system` | `ERP` = "SAP ECC" | **Claude** (suggests a name from doc prose), then a human confirms |
| `process -MOVES→ dataEntity` (`reads/creates/updates`) | business object flow ("tilaus") | **Claude** |
| `process -FROM_SYSTEM→ system`, `-TO_SYSTEM→` | integration direction | Derivable from env groups on read vs. write steps. **Claude** for prose-only docs |
| `apiOperation -USES_SCHEMA→ schema` | request/response `$ref` | **Yes** |
| `api -HAS_OP→ apiOperation` | spec structure | **Yes** |
| `team -OWNS→ process` | ownership | **Manual** |

### 2.4 Questions it unlocks

Each question below runs as one bounded `internalQuery`, using the indexes in §3.1.

- **Impact: "what breaks if SAP changes?"** `sys:sap` ←REPRESENTS− `envGroup` ←IN_GROUP− `envVar` ←USES_ENV− processes. Then reverse `CALLS_PROCESS` up to depth 3 (callers of affected subprocesses), then their `EXPOSES` endpoints (external consumers affected).
- **"Which processes call endpoint X?"** Exact key `ep:POST /api/v2/orders` with an `in` edge scan. Add the spec operations whose key matches.
- **Env-var usage**: "where is `CRM.ApiKey` used, and in which step?" (`elementId`/`paramPath` on the edge). Also "which env vars are referenced but never …", which is an anti-join that needs a list of defined vars (not in the data today).
- **Dependency map** of one process: its out-edges to depth 2 (subprocesses, endpoints, tables, env groups).
- **Reverse dependency**: "who uses subprocess *Yleinen lokitus*?"
- **Data lineage**: "which processes write `tbl:erp/orders`?" and "which move *tilaus*?" (the second needs Claude).
- **Aggregates (global questions)**: most-used env groups, processes per system, orphan endpoints (called, but no spec operation matches).

---

## 3. Implementation on Convex without a graph DB or embeddings

### 3.1 Tables and indexes

Design constraints that come from the current code:
- **Chunk ids are unstable.** `replaceChunks` deletes and re-inserts on every save. Provenance must therefore not store `chunkId`. Store `(sourceType, sourceId, ordinal?)` and resolve to a chunk at query time. That needs the `chunks.by_source` index extended with `ordinal`, which is prefix-compatible with today's usage.
- **Visibility.** Doc-derived facts are `"shared"` and spec-derived facts carry the owner's `userId`. **Never store an edge that crosses visibilities.** Link process endpoints to spec operations by matching method + normalised path at query time, against only the caller's own `apiOperation` nodes (§2.3). A private spec then never leaks into the shared graph.
- **Per-source replace.** This mirrors `replaceChunks`. Every edge records the source that asserted it, and a re-save deletes and re-inserts that source's edges in one mutation. The "source still alive" check is reused.

```ts
// convex/schema.ts (additions) — sketch
export const nodeType = v.union(
  v.literal("process"), v.literal("trigger"), v.literal("endpoint"), v.literal("apiOperation"),
  v.literal("api"), v.literal("schema"), v.literal("envGroup"), v.literal("envVar"),
  v.literal("system"), v.literal("dbTable"), v.literal("taskType"), v.literal("dataEntity"),
  v.literal("queue"), v.literal("file"), v.literal("team"),
);
export const edgeType = v.union(
  v.literal("TRIGGERED_BY"), v.literal("EXPOSES"), v.literal("USES_ENV"), v.literal("IN_GROUP"),
  v.literal("CALLS_PROCESS"), v.literal("CALLS_ENDPOINT"), v.literal("READS"), v.literal("WRITES"),
  v.literal("USES_TASK"), v.literal("SENDS_EMAIL"), v.literal("PUBLISHES"),
  v.literal("REPRESENTS"), v.literal("MOVES"), v.literal("FROM_SYSTEM"), v.literal("TO_SYSTEM"),
  v.literal("HAS_OP"), v.literal("USES_SCHEMA"), v.literal("OWNS"),
);
export const factOrigin = v.union(v.literal("export"), v.literal("spec"), v.literal("claude"), v.literal("manual"));

graphNodes: defineTable({
  visibility: v.string(),            // "shared" | userId (same rule as chunks)
  key: v.string(),                   // canonical, e.g. "env:CRM.ApiKey"
  type: nodeType,
  name: v.string(),                  // display name
  aliases: v.array(v.string()),      // lowercase base forms, FI+EN ("tilaus","order")
  props: v.optional(v.any()),        // small typed bag: method/path, selectedTypeId, …
  /** names + aliases + type, lowercase; for lexical entity lookup (no stemming → Claude base forms). */
  searchText: v.string(),
  /** Number of edges referencing this node (GC when 0 and origin !== "manual"). */
  refCount: v.number(),
  origin: factOrigin,
})
  .index("by_key", ["visibility", "key"])
  .index("by_type", ["visibility", "type", "name"])
  .searchIndex("search_nodes", { searchField: "searchText", filterFields: ["visibility", "type"] }),

graphEdges: defineTable({
  visibility: v.string(),
  type: edgeType,
  fromKey: v.string(),               // keys, not ids: survives node re-creation, no extra db.get per hop
  toKey: v.string(),
  fromType: nodeType, toType: nodeType,   // denormalized for filtering without db.get
  /** Provenance: which source asserted the edge. */
  sourceType,                        // "document" | "spec"
  sourceId: v.string(),
  chunkOrdinal: v.optional(v.number()),   // resolved to chunk via chunks.by_source at read time
  elementId: v.optional(v.string()),      // Frends element id, e.g. "Task_2"
  evidence: v.optional(v.string()),       // ≤ 300 chars, e.g. 'Url: https://#env.CRM.Host/api/v2/orders'
  origin: factOrigin,
  confidence: v.number(),            // 1 for export/spec, Claude-reported or 0.5 for claude
})
  .index("by_from", ["visibility", "fromKey", "type"])
  .index("by_to", ["visibility", "toKey", "type"])
  .index("by_source", ["sourceType", "sourceId"]),

/** Human-confirmed merges: alias key -> canonical key. Read before writing nodes. */
graphAliases: defineTable({
  visibility: v.string(),
  aliasKey: v.string(),
  canonicalKey: v.string(),
  createdBy: v.string(),
  origin: factOrigin,                 // "claude" suggestion becomes "manual" when confirmed
}).index("by_alias", ["visibility", "aliasKey"])
  .index("by_canonical", ["visibility", "canonicalKey"]),

/** Optional (phase 5): community summaries. */
graphCommunities: defineTable({
  visibility: v.string(), level: v.number(), memberKeys: v.array(v.string()),
  title: v.string(), summary: v.string(), searchText: v.string(), builtAt: v.number(),
}).searchIndex("search_communities", { searchField: "searchText", filterFields: ["visibility", "level"] }),

// chunks: change .index("by_source", ["sourceType", "sourceId"])
//      to .index("by_source", ["sourceType", "sourceId", "ordinal"])  (prefix-compatible)
// usage: add v.literal("graph") to usageKind (UsageKind type in lib/claude.ts too)
```

Index rules ([Convex indexes](https://docs.convex.dev/database/reading-data/indexes/)):
- `.eq` must walk the fields in order before any range.
- `_creationTime` is appended automatically.
- Limits are ≤ 16 fields per index and ≤ 32 indexes per table.
- `.filter()` does not reduce the number of documents scanned. That is why `type` is part of `by_from`/`by_to`, so you can ask "only `USES_ENV` edges into X".

### 3.2 Bounded traversal inside Convex limits

Limits per query or mutation ([Convex limits](https://docs.convex.dev/production/state/limits)):
- 1 s of user code (database time excluded).
- 16 MiB read and 32,000 documents scanned. Documents skipped by `.filter` still count.
- 4,096 index ranges. Every `db.get` and every `db.query` counts as one.
- 8,192 elements per array, 1 MiB per document.

BFS arithmetic **(derived)**:
- `visibility` leads both edge indexes, so each visibility is a separate range. Expanding one node costs **directions × visibilities × filtered edge types** ranges. Traversing shared + own (2 visibilities) in both directions without a type filter is 4 ranges per node. Each edge type filtered through the index multiplies that again.
- So **traverse the shared graph only** (doc-derived; that is where processes, env vars, endpoints and tables live). Join the caller's private spec data once at the end with one bounded `by_type` load (§2.3). Leave `type` unfiltered in the index (or use at most 1–2 types) and drop unwanted edge types in JS.
- Keys and types are denormalised on edges, so no `db.get` is needed per neighbour.
- With `maxVisited = 500`, both directions, one visibility and no type filter: ≤ 1,000 ranges. Add ≤ 500 `by_key` lookups for node display data and ≤ 2 ranges for the final spec join, for a total of **≈ 1,500 of 4,096**. That leaves headroom for 2 edge-type ranges per direction (≈ 2,500).
- Use `.take(perNodeFanout = 200)` per range and stop when `edgesRead ≥ 10,000`, which stays **< 32,000 scanned**. Bytes: with `evidence` at its 300-character maximum an edge document is about 0.8 KB, so 10,000 edges ≈ 8 MB, **< 16 MiB**. 20,000 edges would reach about 16 MB, which is why the cap is 10,000.
- JavaScript work for ≤ 10k edges is a few milliseconds, well under 1 s.
- Return `truncated: true` with the reason when any cap is hit. The UI and Ask say so instead of silently under-reporting.
- Default `maxDepth = 4`. Impact analysis rarely needs more: system → group → var → process → caller process.

**Prefer one `internalQuery` over action multi-hop.** Separate `runQuery` calls from an action are separate transactions with no consistency between them, and Convex advises combining them ([actions](https://docs.convex.dev/functions/actions)). Use action paging (frontier passed between `runQuery` calls) only for whole-graph jobs such as community detection and exports, where a slightly stale view is acceptable. Actions run up to 30 min in the Convex runtime and 10 min in Node.

### 3.3 Extraction at ingest

**Step A, deterministic (no Claude)**, in a new pure module `convex/lib/graphExtract.ts`, unit-tested like `frendsPrompt.ts`:
- `extractProcessGraph(name, bpmnJson) → { nodes, edges }`. It walks `elementParameters`:
  - Start → trigger/endpoint.
  - `#env` references (reuse `collectReferences`, but widen the regex to `[\p{L}\p{N}_]` with the `u` flag).
  - `CallProcess` → `CALLS_PROCESS` by name.
  - `Frends.HTTP.*` → `CALLS_ENDPOINT`.
  - `Frends.Sql.*` → `READS`/`WRITES` via a small SQL table regex.
  - Every task → `USES_TASK`.
  - Unknown `selectedTypeId`s are kept as `taskType` nodes so coverage gaps are visible.
- `extractSpecGraph(specJson) → { nodes, edges }`: `api`, `apiOperation` (key `op:METHOD path`), `schema`, `HAS_OP` and `USES_SCHEMA`.
- `extractEnvTable(markdown)`: a fallback that parses the generated "2.4 Ympäristömuuttujat" table when `bpmn` is empty. Imported Supabase rows can have `bpmn: ""` (see `scripts/supabaseImport.lib.ts`).

**Step B, Claude enrichment (optional, per document)**. Use one Haiku 5.5 call with `zodOutputFormat`, `effort: "low"` and `UsageKind "graph"`.

Input:
- a system prompt with the schema rules (~1.5K tokens, cacheable since it's ≥ 512 tokens);
- the deterministic graph serialised compactly (0.5–2K tokens);
- the markdown document (2–8K tokens).

The doc is Finnish, and the newer tokenizer yields ~30% more tokens than older ones ([pricing](https://platform.claude.com/docs/en/about-claude/pricing)).

Output schema (all `z.object`, no records, no recursion):
```ts
const GraphEnrichment = z.object({
  systems: z.array(z.object({ envGroup: z.string(), systemName: z.string(), confidence: z.number() })),
  dataEntities: z.array(z.object({ baseFormFi: z.string(), english: z.string(),
    operation: z.enum(["reads", "creates", "updates", "deletes", "moves"]), chunkHeading: z.string() })),
  extraEdges: z.array(z.object({ type: z.enum(["CALLS_ENDPOINT", "READS", "WRITES", "FROM_SYSTEM", "TO_SYSTEM"]),
    from: z.string(), to: z.string(), evidence: z.string() })),
  aliasSuggestions: z.array(z.object({ name: z.string(), sameAs: z.string(), why: z.string() })),
});
```

Rules for enrichment output:
- It is written as `origin: "claude"` with confidence below 1.
- `evidence` must quote the doc. Facts whose `evidence` substring is not found in the doc text are dropped; this is a cheap hallucination guard.
- `chunkHeading` maps to `chunkOrdinal` for provenance.

Cost per document **(derived)**, using Haiku 5.5 ≤ 100K prices and counting adaptive thinking as output:

| | Low | High |
|---|---|---|
| Input tokens (system + graph + doc) | 4,000 | 12,000 |
| Output tokens (JSON + thinking at `effort: "low"`) | 800 | 3,000 |
| Cost = in × $0.10/M + out × $0.50/M | **$0.0008** | **$0.0027** |
| With Batch API (½ price, backfill only) | $0.0004 | $0.0014 |

- 1,000 docs cost $0.8–$2.7 online, or $0.4–$1.4 through Batch.
- Step A is free.
- The prompt stays far below the 100K tier threshold. Never send several docs in one call, which could cross that threshold and multiply cost ×5.
- For comparison, today's generation costs about $0.004 per doc (`viet/demos/rag-convex/NOTE.md`).

Budget and rate limit:
- Enrichment adds **one Claude call per save** on top of the `ceil(chunks/20)` index calls. It counts against the 10 calls/min/user limit (`convex/usage.ts`) under the saver's `userId`.
- `reindexAll` already staggers documents by 2 s. Add a separate stagger for enrichment, or run the backfill through the Batch API.

### 3.4 Entity resolution / dedup

1. **Canonical keys first.** Most Frends identities are already exact:
   - env refs (`env:CRM.ApiKey`);
   - process names (unique in `documents.by_name`);
   - `METHOD path` endpoints;
   - `selectedTypeId`s.
   Normalisation (case, whitespace, `{param}` → `{}`, host stripped) does most of the deduplication. GraphRAG itself merges only on exact title + type ([dataflow](https://microsoft.github.io/graphrag/index/default_dataflow/)), and LightRAG merges identical names ([paper §3.1](https://arxiv.org/html/2410.05779v3)).
2. **Alias table.** Before upserting a node, look up `graphAliases.by_alias` and rewrite the key to its canonical key. Aliases are lowercase base forms (FI + EN), the same normalisation as `KEYWORD_RULES`, so "tilaukset" / "order" / "tilaus" collapse to `ent:tilaus`.
3. **Claude-assisted merge.** Enrichment returns `aliasSuggestions`. A weekly or on-demand action `graph.suggestMerges` sends the node list of one type to Claude: `system` and `dataEntity` nodes are typically < 500 names, about 5K tokens, about $0.001. It writes `origin: "claude"` alias rows as **suggestions**, and a human confirms them in the UI, which flips them to `manual`. Claude never silently merges a system name: a wrong merge corrupts impact analysis.
4. **Fuzzy candidates without embeddings.** Generate merge candidates with the `search_nodes` full-text index (shared tokens) plus a normalised-edit-distance check in the action, then let Claude or a human decide.

### 3.5 Incremental update on save / delete

- **Save** (`documents.upsert` → `indexing.indexDocument`):
  - After `replaceSourceChunks`, run Step A in the same action. Then call `internal.graph.replaceForSource` with that source's nodes and edges. That mutation:
    1. deletes edges `by_source` and decrements `refCount` on their endpoint nodes;
    2. checks that the source is still alive (same as `replaceChunks`);
    3. upserts nodes by `by_key` (applying aliases);
    4. inserts edges and increments `refCount`;
    5. deletes non-manual nodes whose `refCount` reached 0.
  - A typical process has 20–100 edges, far below the 16,000 writes per mutation limit.
  - Then schedule Step B (enrichment) separately so a Claude failure keeps the deterministic graph. Enrichment edges are replaced per source too, filtered by `origin`.
- **Delete** (`documents.remove`, `specs.remove`): call `deleteGraphForSource(ctx, type, id)` next to `deleteChunksForSource` in the same mutation.
- **Specs**: `indexSpec` → `extractSpecGraph` → `replaceForSource` with `visibility = spec.userId`.
- **Edges by name to a process that doesn't exist yet** (e.g. `CALLS_PROCESS` to "Yleinen lokitus" before that doc is saved): keep the edge to `process:yleinen lokitus` with a stub node (`refCount ≥ 1`, `props.stub = true`). When the doc arrives it fills the same key. This is the LightRAG-style union update ([paper](https://arxiv.org/html/2410.05779v3)) with no global rebuild.
- **Renames** change the key. Old edges disappear on re-save, and callers' `CALLS_PROCESS` edges keep pointing at the old name until those docs are re-saved. Show "unresolved references" (stub nodes without a document) as a data-quality list.

### 3.6 Graph-aware retrieval for Ask

Routing should use **no extra Claude call**. `extractQueryKeywords` is shared: `convex/ask.ts`, `convex/generate.ts` (finding example docs) and `convex/testing.ts` all call it. So leave it unchanged, and add a sibling `extractQueryPlan` in `convex/lib/keywords.ts` that only Ask calls, as the same single call with a richer schema. If the output fails to parse, it falls back to `route: "text"` with today's word-split keywords.

```ts
const QueryPlan = z.object({
  keywords: z.array(z.string()),
  route: z.enum(["text", "graph", "both"]),
  entities: z.array(z.object({ type: z.enum(["process","envVar","envGroup","endpoint","system","dbTable","dataEntity"]), name: z.string() })),
  relation: z.enum(["usesEnv","callsEndpoint","callsProcess","calledBy","impact","reads","writes","dependsOn","none"]),
});
```

Add a deterministic pre-router so obvious cases skip guesswork:
- `#env.X.Y` or `X.Y` env patterns → `graph` + `envVar`.
- `/path` with an HTTP verb → `graph` + `endpoint`.
- "mitkä/kaikki/listaa prosessit …", "mikä hajoaa/vaikuttaa", "riippuvuu*" → `graph` or `both`.

Flow in `ask.answer`:
1. The plan comes from the keyword call (same cost as today, plus ~50 output tokens).
2. Resolve entities in an `internalQuery`: exact `by_key`, then `graphAliases`, then `search_nodes` (base-form keywords, ≤ 16 terms), visibility-filtered as `shared` + own `userId`.
3. If `route ≠ text`, run `graph.traverse` with the relation-specific edge types and caps from §3.2.
4. Serialise the result to a **"Graph facts" document block** of ≤ 3K tokens. Each line is one fact with its provenance (`process name — element — evidence`). Include `truncated` when it applies.
5. For `both`, also run `searchChunks`, and **boost or add** the chunks referenced by the facts' provenance. Use `chunks.by_source` + `ordinal` with a limit of 4, so the total stays at 8 to 12 blocks. Export-derived facts have no `chunkOrdinal`, because the export is not chunked. Resolve those to the document's "2.3.1 Selitteet" step-table chunk (match on heading, which is where the generated doc lists each element), or else to ordinal 0. Spec-derived facts resolve to the operation chunk whose heading is `METHOD path` (as `chunkOpenApi` emits).
6. Citations: `questions.sources[].chunkId` is required today. Make it `v.optional(v.id("chunks"))` and add `kind: v.optional(v.literal("graph"))`, or add a separate `graphFacts` field. Then the UI can render "Graph facts" as a citable source. Citations still map by `document_index` because the facts block is just one more document.

Why lexical entity lookup works here: entity names in this domain are identifiers (env refs, paths, process names). Claude already normalises Finnish inflection to base forms on both sides, as the spike in `viet/SPEC-rag-convex.md` shows. LightRAG's local/global keyword split ([paper §3.2](https://arxiv.org/html/2410.05779v3)) maps to `entities` and `relation`.

Related cheap improvement, independent of the graph: apply **Contextual BM25** ([Anthropic](https://www.anthropic.com/news/contextual-retrieval)) by prepending `doc name + description + process trigger summary` to *every* chunk's `searchText`, not just the first chunk. It needs no extra Claude call because the context is deterministic.

### 3.7 Optional community summaries

- Only worth building if the corpus is large and users ask global questions.
  - GraphRAG's gains were measured on ~1M-token corpora ([paper](https://arxiv.org/html/2404.16130v2)).
  - Anthropic suggests no RAG at all under ~200k tokens ([contextual retrieval](https://www.anthropic.com/news/contextual-retrieval)).
  - Haiku 5.5 prompts over 100K tokens cost 5× ([pricing](https://platform.claude.com/docs/en/about-claude/pricing)).
- How, if needed:
  1. A nightly or manual action pages all shared edges with `runQuery`.
  2. Build a `graphology` graph in memory and run **Louvain** via `graphology-communities-louvain` 2.0.2 (MIT). The graphology standard library has Louvain but **no Leiden** ([graphology std lib](https://graphology.github.io/standard-library/); npm). Louvain is fine at this scale.
  3. Summarise each community with one Haiku call (members + edge evidence, ~2–6K in, ~400 out, ≈ $0.0005–0.0008 each **(derived)**).
  4. Store the results in `graphCommunities` and answer "global" questions map-reduce style over the top-N communities found by `search_communities`.
- Cheaper alternative, recommended first: answer global questions with **deterministic aggregates** (counts per system, env group, task type and trigger type) plus the process catalogue (name + one-line description). For a few hundred processes that fits in one < 30K-token prompt.

### 3.8 React visualization options

Versions come from the npm registry (`registry.npmjs.org/<pkg>/latest`, queried 2026-12-01):

| Library | Latest | Licence | Fit |
|---|---|---|---|
| React Flow `@xyflow/react` | 13.0.3 (published 2026-11-23; peer `react >=18`) | MIT ([reactflow.dev](https://reactflow.dev/)); paid "Pro" is optional examples, support and attribution removal | **Recommended** for ego/impact views (≤ ~200 nodes) with custom node cards (method badge, env chips). Pair with `@dagrejs/dagre` 3.1.4 (MIT) for left-to-right layered layout |
| Cytoscape.js `cytoscape` | 3.35.0 | MIT ([js.cytoscape.org](https://js.cytoscape.org/)) | Whole-landscape view; built-in BFS, Dijkstra, PageRank and centrality; canvas rendering; ~70 extensions. `react-cytoscapejs` was last published 2022 (2.0.0), so wrap it yourself |
| sigma.js `sigma` + `graphology` + `@react-sigma/core` | 4.0.6 / 0.26.0 / 6.0.0 (peer `react ^18 \|\| ^19`) | MIT ([sigmajs.org](https://www.sigmajs.org/)) | WebGL, for thousands of nodes. Overkill unless the whole estate is shown at once |
| `elkjs` (layout) | 0.12.2 | **EPL-2.0 OR GPL-3.0-or-later** | Better layered layouts, but check the licence before use; dagre is the MIT alternative |

`@xyflow/react` 13.0.3 is only 8 days old. Pin an exact 13.x version, and prefer one that has been out for at least two weeks, or pin 13.0.3 after a smoke test.

---

## 4. When a dedicated graph DB would be worth it

All thresholds are **(derived)** from the Convex limits above ([limits](https://docs.convex.dev/production/state/limits)). They are judgment, not vendor guidance.

Stay on Convex while all of these hold:
- **Size**: total edges ≲ 100k, and any single traversal touches ≤ ~500–1,000 nodes and ≤ ~10,000 edges (§3.2). That fits the 4,096-range, 32,000-scan and 16 MiB budgets with headroom. A Frends estate of a few hundred to a few thousand processes × 20–50 edges is 10k–150k edges.
- **Depth**: interactive questions need depth ≤ 4–5 with explicit fan-out caps.
- **Algorithms**: graph algorithms (communities, centrality) are batch jobs, run nightly in an action over a paged edge scan with graphology/Cytoscape in memory. Each `runQuery` page is consistent but the whole scan is not, and that is acceptable for analytics.
- **One app**: the only consumer is this app, so no ad-hoc Cypher users are needed.

Move to Neo4j or Memgraph when any of these hold:
- Interactive queries need **unbounded or variable-length path matching**: all paths A→B, shortest path over > ~100k edges, or cycle detection across the whole estate on demand. This needs either more than ~4,096 index ranges in one consistent read, or multi-transaction action paging with user-visible latency of more than ~2–3 s.
- Graph size passes ~**1M edges**, or traversals routinely hit the caps and return `truncated`.
- **Graph algorithms on every request**, such as live community detection or centrality on large graphs. Neo4j GDS ([Leiden docs](https://neo4j.com/docs/graph-data-science/current/algorithms/leiden/)) and Memgraph MAGE (`leiden_community_detection`, [Memgraph docs](https://memgraph.com/docs/getting-started)) do this natively.
- **Several teams or tools** want to query the dependency graph directly with Cypher or BI tools.

Cost of switching:
- A second datastore needs sync from Convex (every save and delete → an HTTP action → the DB), auth, backups, and handling of eventual consistency.
- Neo4j AuraDB Professional starts at $0.09/GB/hour with a 1 GB minimum ([pricing](https://neo4j.com/pricing/)), which is ≈ $65/month for 1 GB **(derived: 0.09 × 24 × 30)**. That is a third of the current $180/month Claude budget.
- Self-managed Neo4j Community limits GDS to 4 CPU cores (same page).

---

## 5. Phased plan for this repo

Sizes follow the global AGENTS.md: this is **M–L**, so it needs a SPEC, `route_task`, slices and a feature flag. Flag: `GRAPH_ENABLED` Convex env var. Rollback: unset the flag. The graph tables are additive and Ask falls back to text-only.

### Phase 0: Validate inputs and measure (≈ 0.5 day, no code merged)

Goals:
- Collect 5–10 **real** Frends exports. Confirm the field names for:
  - HTTP trigger (`Path` vs `URL`), API trigger (operation binding fields), Call Subprocess (`ProcessName`?);
  - Queue/File/Schedule trigger params;
  - the `selectedTypeId` set actually used.
- Measure: number of docs, total corpus tokens (`count_tokens`), and the share of docs with empty `bpmn`.
- Write 20 gold questions: 10 enumeration/impact questions, 10 descriptive ones.
- Gate: if the corpus is < ~100K tokens **and** there are < ~100 processes, reconsider. Whole-catalogue prompting with cached context might beat both BM25 and the graph for Ask. The deterministic graph is still worth it for the impact UI.

### Phase 1: Deterministic graph (slice 1, end to end, no Claude)

- Files:
  - `convex/lib/graphExtract.ts` (pure) and `convex/lib/graphExtract.test.ts`;
  - `convex/graph.ts`;
  - schema additions; hooks in `indexing.ts`, `documents.ts` and `specs.ts`;
  - a "Riippuvuudet" (dependencies) panel on the document page as tables first.
- Functions:
  - `internal.graph.replaceForSource` (mutation)
  - `internal.graph.deleteForSource` (helper in `lib/graph.ts`, used by `remove`)
  - `graph.neighbors({ key, direction, types?, limit })` (public query, auth + visibility)
  - `graph.traverse({ startKeys, edgeTypes, direction, maxDepth, caps })` (public, plus an internal variant)
  - `graph.processesUsingEnv({ ref })`, `graph.processesCallingEndpoint({ method, path })` (with spec key join), `graph.impact({ key })`
  - `internal.graph.rebuildAll` (mutation scheduling per-source rebuilds, like `reindexAll`)

### Phase 2: Graph-aware Ask

- Add `extractQueryPlan` (route, entities, relation) for Ask only, leaving `extractQueryKeywords` unchanged for generation, and add the regex pre-router.
- Add `internal.graph.resolveEntities` and a facts serializer.
- Make `questions.sources` accept a graph source; update the UI's citation list.
- No new Claude call.

### Phase 3: Claude enrichment and entity resolution

- `internal.graph.enrichDocument` (action, `UsageKind "graph"`) with the zod schema above and the evidence-substring guard.
- `graphAliases` with `graph.suggestMerges` (action) and `graph.confirmAlias` / `graph.rejectAlias` (mutations).
- A "Systems" page that maps env groups to system names. Owners/teams are entered manually here.
- Run the backfill through the Batch API or with a stagger, respecting 10 calls/min.

### Phase 4: Visualization

- React Flow + dagre ego graph on the process page, depth 2.
- Impact view: pick a system, env group or endpoint and see the affected processes, highlighting `truncated`.

### Phase 5 (gated on Phase 0 numbers and user demand): global summaries

- Deterministic aggregates page first. Then, only if it's still needed, Louvain communities with Claude reports in `graphCommunities`.

### Acceptance scenarios

- **G1 Deterministic extraction**: Given the fixture export saved as a document, when indexing finishes, then the graph contains:
  - `process` → `TRIGGERED_BY` an HTTP trigger exposing `ep:POST /orders/sync`;
  - `USES_ENV` edges to `env:CRM.ApiKey`, `env:CRM.ClientSecret`, `env:CRM.ClientId`, `env:CRM.Host`, `env:ERP.ConnectionString`, `env:Logging.Level`, `env:Notify.Recipient`;
  - `CALLS_PROCESS` → `process:yleinen lokitus` (a stub);
  - `CALLS_ENDPOINT` → `ep:POST /api/v2/orders` with host env `CRM.Host`;
  - `READS` → `tbl:erp/orders`;
  - no Claude call recorded with kind `graph`.
- **G2 Env usage**: Given G1, when a user queries `processesUsingEnv("#env.CRM.ApiKey")`, then the result lists the process with elements `StartEvent_1`, `Task_2`, `Task_3` and their parameter paths.
- **G3 Endpoint to spec join, no leak**: Given user A owns a spec with `POST /api/v2/orders` and user B owns none, when each asks "which processes call POST /api/v2/orders", then both see the process, A also sees the matching spec operation, and B sees no spec data.
- **G4 Re-save replaces**: Given G1, when the doc is re-saved without the SQL task, then `READS tbl:erp/orders` is gone, `tbl:erp/orders` is deleted if unreferenced, and the other edges are unchanged.
- **G5 Delete**: Given G1, when the doc is deleted, then no edge has its `sourceId` and no non-manual node with `refCount 0` remains. The stub `process:yleinen lokitus` survives only if another source references it.
- **G6 Bounded impact**: Given a synthetic graph of 5,000 processes all using `env:ERP.*`, when `impact(envg:ERP)` runs, then it returns within one query, with `truncated: true` and the cap name, and without a Convex limit error.
- **G7 Ask routes to graph**: Given G1, when a user asks "Mitkä prosessit käyttävät CRM:n API-avainta?", then exactly one keyword-step Claude call and one answer call are made, the answer names the process, and a "Graph facts" source is cited.
- **G8 Text questions unchanged**: Given the existing S5 scenario, when a descriptive question is asked, then the route is `text` and the sources match today's behaviour.
- **G9 Enrichment is optional and safe**: Given the Claude budget is exhausted, when a doc is saved, then the deterministic graph is still written and enrichment is recorded as skipped. Given enrichment returns a fact whose evidence is not in the doc, then that fact is dropped.
- **G10 Alias merge needs confirmation**: Given Claude suggests `sys:sap` ≡ `sys:sap ecc`, when no human has confirmed it, then traversal treats them as separate; after confirmation it treats them as one.

### Cost estimate

**(derived)**, Haiku 5.5 ≤ 100K pricing:
- Phases 1–2 add $0 at ingest. Ask adds about +50 output tokens and ≤ 3K input tokens of facts, ≈ +$0.0003 per question.
- Phase 3 enrichment costs $0.0008–$0.0027 per doc save. A 1,000-doc backfill is ≈ $1–3 online or $0.5–1.5 through Batch.
- Merge suggestions cost ≈ $0.001 per run.
- Phase 5 community reports cost ≈ $0.0005–0.0008 each, so 200 communities ≈ $0.1–0.2 per rebuild.
- In total the graph is noise against the $180/month cap. The real limit is the **10 calls/min/user** rate limit during backfills.

### Risks

1. **Export format drift.** The fixture differs from docs (`Path` vs `URL`) and the export schema is not publicly documented. Mitigation: Phase 0, golden tests on real exports, and a list of unknown `selectedTypeId`s.
2. **Silent misses**:
   - bracket `#env.G["x"]` access, which Frends itself does not track ([reference values](https://docs.frends.com/reference/process-development/reference-values));
   - non-ASCII env names under the current regex;
   - dynamic SQL; URLs built in expressions.
   Mitigation: a "coverage" counter per doc (elements parsed vs. unparsed) shown in the UI.
3. **Endpoint to spec matching is heuristic.** The host is an env ref and spec `servers` base paths vary. Mitigation: suffix matching plus `confidence`, never asserting an edge across visibilities.
4. **Name-based subprocess links break on rename.** Mitigation: stub nodes plus an "unresolved references" list.
5. **Wrong Claude merges corrupt impact answers.** Mitigation: suggestions only, human confirmation, `origin` on every fact.
6. **Rate limit during backfill** (10 calls/min/user). Mitigation: Batch API or a stagger.
7. **Scope creep into GraphRAG global search** before the corpus justifies it. Mitigation: the Phase 0 gate and the aggregates-first rule.
8. **Citation schema change** touches `questions.sources` and the UI. Mitigation: optional fields only, with old rows still valid.

---

## 6. Claims I could not verify

- **Frends process export schema** (`elementParameters`, `selectedTypeId` values, `HttpTrigger` param names `Method`/`Path`, `CallProcess.ProcessName`): known only from `convex/lib/frendsPrompt.fixture.json`. No public Frends page documents the export JSON. The HTTP trigger docs call the path field "URL".
- **Call Subprocess and the trigger-type list**: taken from web-search summaries of docs.frends.com; I did not open those pages in full. I didn't read the Queue/File/Schedule trigger parameter names.
- **API Trigger binding key**: the docs say method and URL come from the chosen API endpoint. Whether the export stores `operationId`, path or spec id is unverified.
- **GraphRAG and LightRAG release versions**: both GitHub release sections showed no version. Latest GraphRAG version not determined.
- **DRIFT using HyDE**: not stated on the DRIFT page. **Dynamic community selection** in global search: not described on the page I read.
- **Neo4j AuraDB Free numeric limits**: the pricing page gives no numbers. **Which GDS tier includes Leiden**: not stated. **Memgraph Community licence**: not stated on the page read.
- **Contextual BM25 alone (without embeddings)**: the Anthropic post's headline numbers are for embeddings, embeddings + BM25, and reranked. I did not verify a BM25-only figure.
- **Page tails not read**: the GraphRAG paper HTML (last ~10K characters), the structured outputs page (last ~13K) and the prompt caching page (last ~55K). Facts used here came from the parts read.
- **Library versions** for React Flow, Cytoscape.js, sigma.js and the others come from the npm registry. The official sites confirmed the MIT licences, and Cytoscape's site confirmed 3.35.0, but React Flow's and sigma's sites did not show version numbers.
- **Token counts for Finnish docs** in the cost table are assumptions, not measurements. Measure in Phase 0 with token counting.
- **All thresholds in §4 and the BFS caps in §3.2** are my derivations from Convex limits, not vendor guidance.

## Sources

- GraphRAG paper: https://arxiv.org/abs/2404.16130 · HTML v2: https://arxiv.org/html/2404.16130v2
- GraphRAG docs: https://microsoft.github.io/graphrag/ · dataflow: https://microsoft.github.io/graphrag/index/default_dataflow/ · local: https://microsoft.github.io/graphrag/query/local_search/ · global: https://microsoft.github.io/graphrag/query/global_search/ · DRIFT: https://microsoft.github.io/graphrag/query/drift_search/ · repo: https://github.com/microsoft/graphrag
- LazyGraphRAG: https://www.microsoft.com/en-us/research/blog/lazygraphrag-setting-a-new-standard-for-quality-and-cost/
- LightRAG paper: https://arxiv.org/abs/2410.05779 · HTML v3: https://arxiv.org/html/2410.05779v3 · repo: https://github.com/HKUDS/LightRAG
- Anthropic: https://www.anthropic.com/news/contextual-retrieval · https://platform.claude.com/docs/en/build-with-claude/structured-outputs · https://platform.claude.com/docs/en/about-claude/pricing · https://platform.claude.com/docs/en/about-claude/models/overview · https://platform.claude.com/docs/en/build-with-claude/prompt-caching · https://platform.claude.com/docs/en/build-with-claude/batch-processing
- Convex: https://docs.convex.dev/production/state/limits · https://docs.convex.dev/functions/actions · https://docs.convex.dev/database/reading-data/indexes/
- Frends: https://docs.frends.com/reference/process-development/reference-values · https://docs.frends.com/reference/triggers/http-trigger · https://docs.frends.com/reference/triggers/api-trigger · https://docs.frends.com/reference/shapes/activity-shapes/call-subprocess · https://docs.frends.com/en/collections/4242926-building-processes-triggers
- Visualization: https://reactflow.dev/ · https://js.cytoscape.org/ · https://www.sigmajs.org/ · https://graphology.github.io/standard-library/ · npm registry `https://registry.npmjs.org/<package>/latest`
- Graph DBs: https://neo4j.com/pricing/ · https://neo4j.com/docs/graph-data-science/current/algorithms/leiden/ · https://memgraph.com/docs/getting-started
