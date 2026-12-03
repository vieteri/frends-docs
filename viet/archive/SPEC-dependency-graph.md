# SPEC: Dependency graph (knowledge graph, phase 1: deterministic)

## Product frame
- User & job: integration developers maintaining Frends processes, and customer stakeholders reading the archive. They need to know how integrations connect: what triggers a process, which systems (environment groups) and variables it uses, which subprocesses it calls, and who else depends on the same things.
- Problem: today's RAG finds text, not connections. "Which processes use this API env group?" or "who calls subprocess X?" means reading every document. Evidence: research `viet/research/knowledge-graph.md` §1–2; Phase 0 on the 18 production exports (2026-12-02) found 101 env references, 13 subprocess call targets shared across processes, and 3 processes archived twice under different document names.
- Outcome: every document shows its connections, built deterministically from the process export (no Claude, $0), with links to the other documents that share them. An overview page lists environment groups and shared subprocesses with the processes that depend on them (impact).
- Success signal: every production document with an export gets a non-empty connections panel after backfill; the one production process whose subprocess is archived links to it, and the subprocess shows it under "called by". Event: none (no analytics in this app); check by query after backfill.
- Non-goals (phase 1): Claude enrichment, graph-aware Ask, visual node-link graph, OpenAPI spec join, endpoint path parsing from URL expressions, SQL table extraction (no SQL tasks in the data), task type names (exports carry only GUIDs).

## Answers (question round, decided by lead; user said "do it")
- Q: Storage shape? → A: one `graphEdges` table, one row per (document, relation, target), star from the document's process node; nodes are derived. (JEV route_task picked this over nodes+edges with refCounts and over computing on the fly.)
- Q: Process identity? → A: `process:<uniqueIdentifier>` from the export. Two documents with the same id are the same process ("also documented as"); dependents lists dedupe by document and never list a twin as a dependent.
- Q: Subprocess resolution? → A: `CallActivity.selectedTypeId` and `GlobalErrorHandler.selectedTypeId` are the callee's `uniqueIdentifier`. Resolved to a document when one in the archive has that id; otherwise a stub labelled by the most common element name.
- Q: What is a "system"? → A: shown honestly as an **environment group** (`#env.Group`). Some groups are per-process config; the UI doesn't call them systems.
- Q: HTTP/SFTP targets? → A: the env group of the first `#env` ref in the URL/address expression; a literal `https://host` gives `host:<host>`; `#var`/`#result`/`#trigger` only → "dynamic target". Copy only method + target + the expression (truncated), never `options` or auth params.
- Q: When is the graph written? → A: in the `documents.upsert` mutation (no Claude, can't fail on budget); deleted in `documents.remove`; `internal.graph.rebuildAll` backfills existing documents and the import path.
- Q: Env refs? → A: same matcher as `extractEnvVariables` (`#env\.\w+\.\w+`) so the panel and the generated 2.4 table agree. Test elements (`type: "TestTask"`) are skipped.

## Contracts
- `extractGraph(raw: string): GraphExtract` (pure, `convex/lib/graphExtract.ts`) — types in `convex/lib/graphTypes.ts`.
- `graphEdges` table: `{ sourceId: Id<"documents">, processKey, processLabel, rel, toKey, toType, toLabel, group?, uses: {elementId, elementName, detail?}[] }`, indexes `by_source`, `by_to`, `by_process`.
- `graph.forDocument({ documentId })` → `DocumentConnections` (public query, sign-in).
- `graph.overview({})` → `GraphOverview` (public query, sign-in).
- `internal.graph.replaceForDocument({ documentId })`, `internal.graph.rebuildAll({})` (internal mutations).

## Acceptance scenarios
- S1: Given a synthetic export with a schedule trigger, an HTTP trigger, env refs, an HTTP task, an SFTP task, a CallActivity and a GlobalErrorHandler, when it is saved, then `graphEdges` holds TRIGGERED_BY, EXPOSES, USES_ENV, USES_ENV_GROUP, CALLS_HTTP, CALLS_SFTP, CALLS_SUBPROCESS and ERROR_HANDLER rows with the expected keys, and no Claude call is made for the graph.
- S2: Given S1, the env vars in the graph equal `extractEnvVariables` for the same input.
- S3: Given document A calls subprocess id X and document B's export has `uniqueIdentifier` X, when A's connections load, then the subprocess links to B; and B's connections list A under "called by".
- S4: Given two documents share an env group, each lists the other under that group's "also used by"; a document with the same process id is shown as "also documented as", not as a dependent.
- S5: Given a document is re-saved without the SFTP task, its CALLS_SFTP row is gone and other rows remain; given it is deleted, no row has its `sourceId`.
- S6: Given an export that is not JSON or has no elements, saving succeeds and the panel shows an explanatory empty state.
- S7: Given the overview, environment groups and shared subprocesses list their dependent processes; impact includes processes that call an affected subprocess (reverse calls, depth ≤ 3), marked as indirect.
- S8: Given the 18 production exports, the extractor throws on none, and after the prod backfill the archived subprocess call resolves both ways.

## Delivery
- Flag: none (additive tables and read-only UI; M, not risky).
- Rollback: revert the merge; `graphEdges` is unused by anything else and can be cleared.
- Slices: 1) types + extractor + table + write on save/delete + document panel + backfill (S1–S6, S8). 2) overview page with impact (S7).
