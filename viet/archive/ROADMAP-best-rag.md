# ROADMAP: best knowledge graph + RAG (started 2026-12-02)

User ask: "Make this solution the best knowledge graph / system / RAG as possible." Size L. No `wayfinder` skill is installed, so this file is the map. JEV route_task picked "measure first, then agentic Ask" (A) over pipeline-only (B) and whole-archive-in-context (C). Spec: `viet/archive/SPEC-best-rag.md`.

Two tracks run in parallel because they touch different files:
- **Ask track** (`convex/ask.ts`, retrieval, evals): make answers measurably better.
- **Graph track** (`convex/graph*.ts`, Connections UI): make the graph name real systems and show itself.

## Round 6 — contracts + measurement + graph systems + map (wave 1, parallel)
- T040 contracts on main: schema (evalCases, evalRuns, graphSystems), usage kinds `eval` and `graph`, eval calls exempt from the per-minute limit (still budget-capped), Usage labels.
- T041 Ask core extracted into one function used by Ask and eval; eval harness (gold set generated on the dev deployment only, never in the repo), deterministic scoring, baseline of today's pipeline (3 repeats for the noise band).
- T042 system names: Claude suggests the real system behind each environment group; a person confirms or renames; Connections and the document panel show confirmed names.
- T043 drawn map: React Flow + dagre view of a process and its neighbours (document panel) and of the whole archive (Connections "Map" tab).
- **Gate:** checks green, baseline numbers recorded in DECISIONS, browser pass on the new UI.

## Round 7 — better answers (wave 2)
- T044 candidate B "pipeline+": named-document lookup (a question naming a document reads that document first) + a graph-facts source block for relational questions; no extra Claude call.
- T045 candidate A "agentic Ask": Claude tool loop (search_archive, read_document, graph tools resolving free text to keys) returning `search_result` blocks so citations keep working; turn and size caps; behind `ASK_MODE`.
- T046 compare A vs B vs baseline on the same suite (3 runs each); ship the winner as the default, keep the others selectable; Ask UI shows the retrieval steps and graph sources.
- **Gate:** the winner beats baseline beyond the noise band on doc recall and relational accuracy without losing unanswerable-question honesty; cost per question stays under $0.01.

## Round 8 — graph everywhere
- T047 graph-aware generation: pick example documents by graph similarity (shared env groups / subprocesses / trigger kind) combined with full-text score; eval by checking chosen examples for the 18 known processes.
- T048 data direction: per process, which systems it reads from and writes to (deterministic from step order + HTTP methods + SFTP direction, Claude only to fill gaps, confirmable), shown as arrows on the map.
- **Gate:** checks green, browser pass, review_completion.

Parked (not in backlog): embeddings (no provider in budget), multi-turn chat memory, GraphRAG community reports (corpus far below the size they pay off).
