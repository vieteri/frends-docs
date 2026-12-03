# SPEC: best knowledge graph + RAG

## Product frame
- User & job: integration developers and customer stakeholders asking about the archive ("what does INT-x do", "which integrations touch system Y", "what breaks if Z changes") and browsing how integrations connect.
- Problem: answers come from one BM25 pass over 8 chunks. A question naming a document gets crowded out by other documents' same-named sections (seen in the AI call log, 2026-12-01). Relational questions can't use the graph at all. Environment groups are technical names, not systems. Nobody can tell whether a change makes answers better, because nothing is measured.
- Outcome: answers that find the right document and the right set of processes, cite them, and say "not in the archive" when it isn't; a graph that names real systems and can be seen as a map.
- Success signal: eval suite scores (doc recall, relational F1, unanswerable honesty) beat the recorded baseline beyond the noise band; every environment group has a suggested system name.
- Non-goals: embeddings, multi-turn chat, GraphRAG community summaries, changing the generation template.

## Answers (decided by lead; user: "make it the best", standing "you do all judgement calls")
- Strategy → measure first, then agentic Ask, with a cheaper pipeline+ as a competing candidate (JEV route_task A; advisor). Winner decided by the eval, not by taste.
- Gold set → generated on the dev deployment from the archive (Claude paraphrase questions that must not repeat the document name; known failure "names a document"; graph-derived relational questions whose truth comes from `graphEdges`; unanswerable questions). Stored in Convex `evalCases`, never in the repo, tests or external calls.
- Scoring → deterministic: expected document among cited sources (doc/named cases); expected process set vs documents cited or named in the answer (relational, F1); unanswerable passes when no source is cited and the answer says it isn't in the archive (bilingual phrase match).
- Eval must not write user `questions` rows; Ask and eval call one shared core.
- Rate limit → eval calls use usage kind `eval`: budget-capped, not per-minute limited. Graph suggestions use kind `graph`.
- System names → separate `graphSystems` table keyed by env group (survives document re-saves); `suggested` until a person confirms or renames.
- Map → `@xyflow/react` + `@dagrejs/dagre`, inside Connections (no new nav item) and in the document panel.

## Contracts
- `answerQuestion(ctx, { userId, question, mode, onText? })` → `{ keywords, sources, citations, answer }` (`convex/lib/answer.ts`); `ask.answer` and the eval both call it.
- `internal.evals.generateSuite({ suite })`, `internal.evals.run({ suite, mode, repeat })`, `evals.latest` (internal query) — results in `evalRuns`.
- `graphSystems.list` (query), `graphSystems.suggest` (action, kind `graph`), `graphSystems.confirm({ group, name })` (mutation), `graphSystems.reject({ group })`.
- `graph.map({ documentId? })` → `{ nodes: MapNode[], edges: MapEdge[], truncated }` (query).

## Acceptance scenarios
- E1: Given the dev archive, `generateSuite` creates ≥ 40 cases across doc / named / relational / unanswerable kinds, no doc-kind question contains its document's name.
- E2: Given a suite, `run` scores every case, stores one `evalRuns` row with per-case results and a summary, writes no `questions` rows, and is not blocked by the per-minute limit.
- E3: Ask in the UI behaves exactly as before after the core extraction (existing ask tests pass unchanged).
- G1: Given env groups in the graph, `suggest` stores one suggestion per group (name + short evidence) without overwriting confirmed names.
- G2: Given a confirmed name, Connections and the document panel show "System name (Group)"; re-saving a document keeps it.
- G3: Given a document, its panel shows a map of the process with its triggers, subprocesses, systems and callers; Connections has a Map tab for the whole archive; both work at 390px (pan/zoom, no page overflow) and in dark mode.
- A1 (round 7): the shipped Ask mode beats baseline on doc recall and relational F1 beyond the noise band and does not lose unanswerable honesty.

## Delivery
- Flag: `ASK_MODE` Convex env (`pipeline` default until round 7 picks a winner).
- Rollback: unset `ASK_MODE`; graph tables are additive.
- Slices: round 6 = T040–T043; round 7 = T044–T046; round 8 = T047–T048 (see ROADMAP).
